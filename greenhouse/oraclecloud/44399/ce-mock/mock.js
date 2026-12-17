/**
 * Runtime мока Oracle CE (ibtcjb / вакансия 44399, сайт careers / CX_2).
 *
 * Разметка — снимок живой формы (ce-mock/*.html), без Knockout/JET. Этот скрипт повторяет то,
 * на что опирается стратегия:
 *   - маршруты: страница вакансии → /apply/email → /apply/section/1..4 → sites/careers/my-profile;
 *   - шаги формы: один DOM, виден один .apply-flow-section, Next/Back меняют URL через pushState;
 *     Next пускает дальше и с ошибками (data-section-invalid), блокирует только Submit — как CE;
 *   - контролы: нативные radio/checkbox (клик по label), pills (button[role=radio]),
 *     cx-select (input[role=combobox] + listbox, опции из того же REST, что у CE, через service worker);
 *   - валидация на Submit: .input-row--invalid + <p class="input-row__validation" id="…-error">;
 *   - успех: POST recruitingCEJobApplications → переход на sites/careers/my-profile.
 *
 * Режимы (query у любой страницы мока; запоминаются в sessionStorage на всю вкладку):
 *   ?ko_index=14        — счётчик Knockout сдвинут: Opt-In рендерится как name="300000031821653-14"
 *                         (в снимке -13), и вместе с ним все остальные id/name/for/aria-* с этим счётчиком
 *   ?ko_index=per_load  — счётчик растёт на каждой загрузке формы: 13, 14, 15, …
 *   ?success_delay_ms=N — задержка перехода на my-profile после сабмита
 *   ?refuse_field=lastName — Submit всегда отклоняет это поле (name контрола) — заявка уходит в Action Required
 *   ?mock_reset=1       — сбросить запомненные режимы и счётчик загрузок
 *
 * Те же режимы задаёт путь варианта (oraclecloud/44399/<вариант>/…, см. scripts/build-mock.mjs):
 * для воркера, который дописывает /apply/email к URL и теряет query.
 */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var MOCK_ROOT = new URL(SCRIPT.getAttribute('data-mock-root') + '/', location.href);
  var ROUTE = SCRIPT.getAttribute('data-route');
  var BASE_KO_INDEX = 13; // Opt-In в снимке: name="300000031821653-13"
  var OPT_IN_ATTRIBUTE = '300000031821653';
  var STORE = 'ceMock.';
  var REST = '/hcmRestApi/resources/latest/';
  var REQUISITION = '44399';
  var SITE_NUMBER = 'CX_2';
  var FLOW_VERSION_ID = 300000030281034;
  var CANDIDATE_NUMBER = '300000999000777';
  var QUESTIONS_PATH = 'recruitingCEQuestions?finder=RowFinder;RequisitionNumber=%22' + REQUISITION + '%22&expand=answers&limit=500';

  function log() {
    var args = Array.prototype.slice.call(arguments);
    args.unshift('[oracle-ce-mock]');
    console.log.apply(console, args);
  }

  // ---------- modes ----------
  function readModes() {
    var q = new URLSearchParams(location.search);
    var fromPath = {};
    try {
      fromPath = JSON.parse(SCRIPT.getAttribute('data-modes') || '{}');
    } catch (e) {
      fromPath = {};
    }
    // Сменился вариант (путь) — режимы прошлого варианта в этой вкладке не наследуются.
    var variantKey = SCRIPT.getAttribute('data-modes') || '{}';
    if (sessionStorage.getItem(STORE + 'variant') !== variantKey) {
      q.set('mock_reset', '1');
    }
    Object.keys(fromPath).forEach(function (k) {
      if (!q.has(k)) q.set(k, fromPath[k]);
    });
    if (q.get('mock_reset')) {
      Object.keys(sessionStorage)
        .filter(function (k) {
          return k.indexOf(STORE) === 0;
        })
        .forEach(function (k) {
          sessionStorage.removeItem(k);
        });
    }
    sessionStorage.setItem(STORE + 'variant', variantKey);
    ['ko_index', 'name_index', 'success_delay_ms', 'refuse_field'].forEach(function (k) {
      if (q.has(k)) sessionStorage.setItem(STORE + k, q.get(k));
    });
    return {
      koIndex: sessionStorage.getItem(STORE + 'ko_index') || sessionStorage.getItem(STORE + 'name_index'),
      successDelayMs: Number(sessionStorage.getItem(STORE + 'success_delay_ms') || 0),
      refuseField: sessionStorage.getItem(STORE + 'refuse_field'),
    };
  }

  var modes = readModes();

  // ---------- paths ----------
  var jobBase = location.pathname.replace(/\/(?:apply\/.*)?$/, '').replace(/(\/job\/[^/]+).*$/, '$1');
  var siteBase = jobBase.replace(/\/job\/[^/]+$/, '');

  function sectionUrl(n) {
    return jobBase + '/apply/section/' + n;
  }

  function currentSection() {
    var m = /\/apply\/section\/(\d+)/.exec(location.pathname);
    return m ? Number(m[1]) : 1;
  }

  // ---------- service worker ----------
  function ensureServiceWorker() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(false);
    var swUrl = new URL('oracle-ce-sw.js', MOCK_ROOT);
    return navigator.serviceWorker
      .register(swUrl, { scope: MOCK_ROOT.pathname })
      .then(function () {
        if (navigator.serviceWorker.controller) return true;
        // Первая загрузка: страница ещё не под SW — REST-запросы прошли бы мимо него. Перезагружаемся один раз.
        if (sessionStorage.getItem(STORE + 'sw_reloaded')) return false;
        sessionStorage.setItem(STORE + 'sw_reloaded', '1');
        return new Promise(function () {
          navigator.serviceWorker.addEventListener('controllerchange', function () {
            location.reload();
          });
          setTimeout(function () {
            location.reload();
          }, 1500);
        });
      })
      .catch(function (e) {
        console.warn('[oracle-ce-mock] service worker не зарегистрирован', e);
        return false;
      });
  }

  var ACCESS_CODE = 'MOCK-0000-ACCESS-CODE';

  function restHeaders() {
    return {
      'ora-irc-language': 'en',
      'ora-irc-access-code': sessionStorage.getItem(STORE + 'access_code') || ACCESS_CODE,
      'content-type': 'application/vnd.oracle.adf.resourceitem+json;charset=utf-8',
    };
  }

  function restUrl(path) {
    return path.indexOf('/') === 0 || /^https?:/.test(path) ? path : REST + path;
  }

  function api(path) {
    return fetch(restUrl(path), { headers: restHeaders() }).then(function (r) {
      return r.json().catch(function () {
        return {};
      });
    });
  }

  /** POST/PATCH; ответ с полем __status (HTTP-код), чтобы отличить отказ сервера. */
  function apiWrite(method, path, body) {
    return fetch(restUrl(path), { method: method, headers: restHeaders(), body: JSON.stringify(body) }).then(function (r) {
      return r
        .json()
        .catch(function () {
          return {};
        })
        .then(function (json) {
          json = json || {};
          json.__status = r.status;
          return json;
        });
    });
  }

  /** Справочники и метаданные, которые CE грузит при открытии формы — в том же порядке (снято с живой формы). */
  function preloadLikeCe() {
    return fetch(new URL('ce-mock/api/preload.json', MOCK_ROOT))
      .then(function (r) {
        return r.json();
      })
      .then(function (urls) {
        return Promise.all(
          urls.map(function (u) {
            var p = api(u);
            lovCache[u.indexOf(REST) === 0 ? u.slice(REST.length) : u] = p;
            return p;
          }),
        );
      })
      .catch(function (e) {
        console.warn('[oracle-ce-mock] preload failed', e);
      });
  }

  // ---------- render ----------
  function render(page) {
    return fetch(new URL('ce-mock/' + page + '.html', MOCK_ROOT))
      .then(function (r) {
        return r.text();
      })
      .then(function (html) {
        var holder = document.getElementById('ce-mock-root');
        holder.outerHTML = html;
        document.body.classList.add('app-loaded');
        document.body.classList.remove('app-loading');
      });
  }

  // ---------- Knockout counter shift ----------
  var KO_ATTRS = ['id', 'name', 'for', 'aria-labelledby', 'aria-describedby', 'aria-controls'];
  var NOT_KO_PREFIX = /^(?:(?:pre)?section-\d+$|(?:label-)?dq-option-)/;

  function resolveKoDelta() {
    if (!modes.koIndex) return 0;
    if (modes.koIndex === 'per_load') {
      var loads = Number(sessionStorage.getItem(STORE + 'form_loads') || 0) + 1;
      sessionStorage.setItem(STORE + 'form_loads', String(loads));
      return loads - 1;
    }
    var n = Number(modes.koIndex);
    return Number.isFinite(n) ? n - BASE_KO_INDEX : 0;
  }

  /** `fullName-4-error` → `fullName-5-error`; счётчик — 1–3 цифры между дефисами, lookupCode (15 цифр) не трогаем. */
  function shiftToken(token, delta) {
    if (NOT_KO_PREFIX.test(token)) return token;
    // `300000031821653-13-300000236574556`: счётчик стоит и после цифр (AttributeName), поэтому
    // ищем `-N` (1–3 цифры), за которым конец токена или следующий дефис.
    return token.replace(/-(\d{1,3})(?=$|-)/, function (_, n) {
      return '-' + (Number(n) + delta);
    });
  }

  function shiftKoCounter(delta) {
    if (!delta) return;
    var touched = 0;
    document.querySelectorAll('.apply-flow *').forEach(function (el) {
      KO_ATTRS.forEach(function (attr) {
        var v = el.getAttribute(attr);
        if (!v) return;
        var next = v
          .split(/\s+/)
          .map(function (t) {
            return shiftToken(t, delta);
          })
          .join(' ');
        if (next !== v) {
          el.setAttribute(attr, next);
          touched++;
        }
      });
    });
    log('Knockout counter shifted by', delta, '— attributes changed:', touched);
  }

  // ---------- вопросы вне сценария ----------
  // Отличие от Oracle: вопрос про допуск (Security Clearance) на стенде необязательный — у тестовой
  // персоны нет ответа, и обязательный вопрос останавливал бы прогон до отправки (классификатор
  // отдаёт его пользователю). Ответ из API тоже RequiredFlag=false (scripts/build-mock.mjs).
  var NOT_REQUIRED_QUESTIONS = ['300000340433786'];

  function relaxNotUnderTest() {
    NOT_REQUIRED_QUESTIONS.forEach(function (attr) {
      var block = document.querySelector('.apply-flow [data-qa="' + attr + '"]');
      var row = block && block.closest('.input-row');
      var label = row && row.querySelector('.input-row__label--required');
      if (label) label.classList.remove('input-row__label--required');
      if (row) row.removeAttribute('aria-required');
    });
  }

  // ---------- sections ----------
  function sections() {
    return Array.prototype.slice.call(document.querySelectorAll('.apply-flow-section[data-section-number]'));
  }

  function lastSection() {
    return sections().reduce(function (max, s) {
      return Math.max(max, Number(s.getAttribute('data-section-number')) || 0);
    }, 1);
  }

  function sectionsNumbered(n) {
    return sections().filter(function (s) {
      return Number(s.getAttribute('data-section-number')) === n;
    });
  }

  var SECTION_TITLES = { 1: 'Personal Info', 2: 'Education and Experience', 3: 'Job Application Questions', 4: 'More About You' };

  function ensurePaginationButtons() {
    var buttons = document.querySelector('.apply-flow-pagination__buttons');
    if (!buttons) return;
    if (!buttons.querySelector('[data-qa="applyFlowPaginationNextButton"]')) {
      var next = document.createElement('button');
      next.type = 'button';
      next.className = 'button apply-flow-pagination__button theme-color-1 focused-tooltip';
      next.setAttribute('data-qa', 'applyFlowPaginationNextButton');
      next.title = 'Next';
      next.setAttribute('aria-label', 'Next');
      next.innerHTML =
        '<span class="button__label apply-flow-pagination__button-label">Next</span><span class="button__arrow button__arrow--right"></span>';
      buttons.appendChild(next);
    }
  }

  function showSection(n) {
    var all = sections();
    var last = lastSection();
    all.forEach(function (s) {
      s.style.display = Number(s.getAttribute('data-section-number')) === n ? '' : 'none';
    });
    document.querySelectorAll('a.apply-flow-navigation-pages__link').forEach(function (a, i) {
      a.classList.toggle('apply-flow-navigation-pages__link--current', i + 1 === n);
    });
    var back = document.querySelector('.apply-flow-pagination__buttons > button:first-child');
    if (back) {
      back.classList.toggle('apply-flow-pagination__button--disabled', n === 1);
      back.disabled = n === 1;
    }
    // Как у Oracle (Knockout `if`): на последнем разделе кнопки Next в DOM нет, только Back и Submit.
    var next = document.querySelector('[data-qa="applyFlowPaginationNextButton"]');
    var submit = document.querySelector('.apply-flow-pagination__submit-button');
    if (n === last && next) next.remove();
    if (n < last) ensurePaginationButtons();
    if (submit) submit.style.display = n === last ? '' : 'none';
    document.title = (SECTION_TITLES[n] || 'Apply') + ' - Secretary I - Cherokee Federal Careers';
    window.scrollTo(0, 0);
  }

  function goToSection(n) {
    history.pushState({ section: n }, '', sectionUrl(n));
    showSection(n);
  }

  // ---------- controls ----------
  function syncRadioButtons(group) {
    group.querySelectorAll('input[type="radio"]').forEach(function (input) {
      var label = document.querySelector('label[for="' + CSS.escape(input.id) + '"]');
      var btn = label && label.querySelector('.apply-flow-input-radio__button');
      if (!btn) return;
      btn.classList.toggle('apply-flow-input-radio__button--checked', input.checked);
      btn.classList.toggle('apply-flow-input-radio__button--unchecked', !input.checked);
    });
  }

  function wireNativeInputs() {
    document.addEventListener('change', function (e) {
      var t = e.target;
      if (t.matches('input[type="radio"]')) {
        var group = t.closest('.input-row--radiogroup');
        if (group) {
          syncRadioButtons(group);
          clearRowError(group);
        }
        log('radio checked', t.name, '=', t.value);
      }
      if (t.matches('input[type="checkbox"]')) {
        var label = document.querySelector('label[for="' + CSS.escape(t.id) + '"]');
        var box = label && label.querySelector('.apply-flow-input-checkbox__button');
        if (box) box.classList.toggle('apply-flow-input-checkbox__button--checked', t.checked);
      }
    });
    document.addEventListener('input', function (e) {
      var row = e.target.closest && e.target.closest('.input-row');
      if (row && e.target.value) clearRowError(row);
    });
  }

  function wirePills() {
    document.addEventListener('click', function (e) {
      var pill = e.target.closest && e.target.closest('.cx-select-pills-container button[role="radio"]');
      if (!pill || pill.getAttribute('aria-disabled') === 'true') return;
      var list = pill.closest('.cx-select-pills-container');
      list.querySelectorAll('button[role="radio"]').forEach(function (b) {
        var on = b === pill;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.setAttribute('tabindex', on ? '0' : '-1');
        b.classList.toggle('cx-select-pill-section--selected', on);
      });
      clearRowError(list.closest('.input-row') || list);
      log('pill selected', list.getAttribute('aria-label'), '=', pill.textContent.trim());
      scheduleDraftSave();
    });
  }

  // ---------- cx-select (combobox + listbox) ----------
  // Разметка listbox — как у CE: div[role=listbox].cx-select__list#<input id>-listbox,
  // опции div[role=option].cx-select__list-item#<input id>-listitem-N.
  // Запросы — как у CE (сняты с живой формы):
  //   страна, Title, код телефона, вопросы, regulatory — справочники загружены при открытии формы,
  //     фильтр по набору локальный, запросов нет;
  //   ZIP / City / County / State — recruitingCECandidateAddressFormats?finder=findByElement5|4|3|2;
  //     открытие — без Value (с GeoElement* уже выбранных родителей), набор — Value="<текст>";
  //   выбор ZIP — каскад: CITY (findByElement4 c GeoElement3/2), COUNTY (findByElement3), STATE (findByElement2);
  //   Address Line 1 — внешний геокодер Oracle elocation.oracle.com/…/gcsearch?q=…;
  //   выбор страны — recruitingCEAddressFormats/<код>?expand=addressFormatDetails.
  var GEO = {
    postalCode: { n: 5, type: 'POSTAL_CODE' },
    city: { n: 4, type: 'CITY' },
    region1: { n: 3, type: 'COUNTY' },
    region2: { n: 2, type: 'STATE' },
  };
  var GEOCODER = 'https://elocation.oracle.com/AppIDGC000001/geocoder/resources/gcsearch';
  var geoPicked = {}; // n → { value, item } выбранного элемента адреса
  var countryCode = 'US';
  var lovCache = {};

  function cachedLov(path) {
    lovCache[path] = lovCache[path] || api(path);
    return lovCache[path];
  }

  function questionOptions(attributeName) {
    return cachedLov(QUESTIONS_PATH).then(function (data) {
      var q = (data.items || []).filter(function (it) {
        return String(it.AttributeName) === attributeName;
      })[0];
      return q
        ? (q.answers || []).map(function (a) {
            return { label: a.Meaning, value: String(a.LookupCode) };
          })
        : [];
    });
  }

  function regulatoryOptions(dataQa) {
    // US-STANDARD-ORA_GENDER-STANDARD → AttributeCode ORA_GENDER
    var code = /ORA_[A-Z_]+?(?=-STANDARD$)/.exec(dataQa);
    if (!code) return Promise.resolve([]);
    var block = /VETERAN/.test(code[0]) ? 'ORA_VETERAN' : /DISABILITY/.test(code[0]) ? 'ORA_DISABILITY' : 'ORA_DIVERSITY';
    return cachedLov(
      (block === 'ORA_DISABILITY'
        ? '/hcmUI/CandidateExperience/ircRestAuthApi/recruitingCESecuredRegulatoryConfigs'
        : 'recruitingCERegulatoryConfigs') +
        '?finder=findAttrByRequistionNumber;RequisitionNumber=%22' +
        REQUISITION +
        '%22,AFBlockCode=' +
        block +
        '&onlyData=true',
    ).then(function (data) {
      var attr = (data.items || []).filter(function (it) {
        return it.AttributeCode === code[0];
      })[0];
      // Oracle: Options = "{CODE=Label||CODE=Label}" (не JSON).
      var raw = String((attr && attr.Options) || '').replace(/^\{|\}$/g, '');
      return raw
        .split('||')
        .filter(Boolean)
        .map(function (pair) {
          var i = pair.indexOf('=');
          return { label: pair.slice(i + 1).trim(), value: pair.slice(0, i).trim() };
        });
    });
  }

  function lovOptions(path, labelOf, valueOf) {
    return cachedLov(path).then(function (data) {
      return (data.items || []).map(function (it) {
        return { label: labelOf(it), value: String(valueOf(it)), item: it };
      });
    });
  }

  function geoFinderUrl(geo, value) {
    var parts = [];
    if (value) parts.push('Value=%22' + encodeURIComponent(value) + '%22');
    // Родители, уже выбранные в каскаде (как CE: GeoElement3="…",GeoElement2="…")
    for (var k = geo.n - 1; k >= 2; k--) {
      if (geoPicked[k]) parts.push('GeoElement' + k + '=%22' + encodeURIComponent(geoPicked[k].value) + '%22');
    }
    parts.push('CountryCode=' + countryCode, 'GeographyType=' + geo.type);
    return 'recruitingCECandidateAddressFormats?finder=findByElement' + geo.n + ';' + parts.join(',') + '&limit=500&onlyData=true';
  }

  /** Подпись опции адреса как у CE: ZIP «78205, San Antonio, Bexar, TX», City «San Antonio, Bexar, TX», County «Bexar, TX». */
  function geoLabel(n, it) {
    var parts = [it['GeoElement' + n]];
    for (var k = n - 1; k >= 2; k--) if (it['GeoElement' + k]) parts.push(it['GeoElement' + k]);
    return parts.join(', ');
  }

  function geoOptions(name, term) {
    var geo = GEO[name];
    return api(geoFinderUrl(geo, term)).then(function (data) {
      return (data.items || []).map(function (it) {
        return { label: geoLabel(geo.n, it), value: it['GeoElement' + geo.n], item: it, geoN: geo.n };
      });
    });
  }

  function geocoderOptions(term) {
    if (!term) return Promise.resolve([]);
    var url = GEOCODER + '?q=' + encodeURIComponent(term) + '&limit=200&country_filter=' + countryCode + '&hnrank=true';
    return fetch(url)
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        return (data.addresses || []).map(function (a) {
          var line = [a.houseNumber, a.street].filter(Boolean).join(' ');
          return { label: [line, a.settlement, a.region].filter(Boolean).join(', '), value: line, address: a };
        });
      });
  }

  /** Опции и признак «фильтр локальный» (справочник загружен целиком) для комбобокса. */
  function sourceFor(input) {
    var container = input.closest('[data-qa]');
    var dataQa = (container && container.getAttribute('data-qa')) || input.name || '';
    if (/^\d{9,}$/.test(dataQa)) return { local: true, load: questionOptions.bind(null, dataQa) };
    if (/^US-STANDARD-/.test(dataQa)) return { local: true, load: regulatoryOptions.bind(null, dataQa) };
    if (input.name === 'title')
      return {
        local: true,
        load: lovOptions.bind(null, 'recruitingCEDictionaries/1/lov/nameTitles?onlyData=true&limit=500', pick('Meaning'), pick('LookupCode')),
      };
    if (input.name === 'country')
      return {
        local: true,
        load: lovOptions.bind(
          null,
          'recruitingCEDictionaries/1/lov/countries?orderBy=TerritoryShortName&onlyData=true&limit=500',
          pick('TerritoryShortName'),
          pick('TerritoryCode'),
        ),
      };
    if (/country-codes/.test(input.id))
      return {
        local: true,
        load: lovOptions.bind(
          null,
          'recruitingCEDictionaries/1/lov/phoneCountryCodes?onlyData=true&limit=500',
          function (it) {
            return (it.TerritoryShortName || it.CountryName || it.Name || it.TerritoryCode) + ' (+' + (it.PhoneCountryCode || it.CountryCode || it.Code) + ')';
          },
          function (it) {
            return it.TerritoryCode || it.PhoneCountryCode || it.Code;
          },
        ),
      };
    if (GEO[input.name]) return { local: false, load: geoOptions.bind(null, input.name) };
    if (input.name === 'addressLine1') return { local: false, load: geocoderOptions };
    return { local: true, load: function () {
      return Promise.resolve([]);
    } };
  }

  function pick(key) {
    return function (it) {
      return it[key];
    };
  }

  var openList = null;

  function listboxIdOf(input) {
    return input.getAttribute('aria-controls') || input.id + '-listbox';
  }

  function closeListbox() {
    if (!openList) return;
    openList.input.setAttribute('aria-expanded', 'false');
    openList.input.removeAttribute('aria-activedescendant');
    var toggle = document.getElementById(openList.input.id + '-toggle-button');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    openList.el.remove();
    openList = null;
  }

  function highlight(label, term) {
    var i = term ? label.toLowerCase().indexOf(term.toLowerCase()) : -1;
    var esc = function (s) {
      return s.replace(/[&<>"]/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
      });
    };
    if (i < 0) return '<span>' + esc(label) + '</span>';
    return (
      (i > 0 ? '<span>' + esc(label.slice(0, i)) + '</span>' : '') +
      '<span class="highlight">' +
      esc(label.slice(i, i + term.length)) +
      '</span><span>' +
      esc(label.slice(i + term.length)) +
      '</span>'
    );
  }

  function renderOptions(input, options, term) {
    var ul = openList.el;
    var listId = ul.id;
    ul.setAttribute('aria-busy', 'false');
    ul.innerHTML = '';
    if (!options.length) {
      ul.innerHTML = '<div class="cx-select__list-item cx-select__list-item--no-results">No results found</div>';
      return;
    }
    options.slice(0, 500).forEach(function (o, i) {
      var li = document.createElement('div');
      li.tabIndex = -1;
      li.setAttribute('role', 'option');
      li.id = input.id + '-listitem-' + i;
      li.setAttribute('aria-selected', 'false');
      li.className = 'cx-select__list-item ';
      li.innerHTML =
        '<div class="cx-select__list-item-container"><span class="cx-select__list-item--content">' + highlight(o.label, term) + '</span></div>';
      li.addEventListener('mousedown', function (e) {
        e.preventDefault();
      });
      li.addEventListener('click', function () {
        selectOption(input, o);
      });
      ul.appendChild(li);
    });
    ul.setAttribute('data-list-id', listId);
  }

  function openListbox(input, fromTyping) {
    var token = {};
    if (openList && openList.input !== input) closeListbox();
    if (!openList) {
      var ul = document.createElement('div');
      ul.id = listboxIdOf(input);
      ul.setAttribute('role', 'listbox');
      ul.setAttribute('aria-label', input.getAttribute('aria-label') || input.name);
      ul.setAttribute('aria-busy', 'true');
      ul.tabIndex = -1;
      ul.className = 'cx-select__list';
      (input.closest('.cx-select-container') || input.parentElement).appendChild(ul);
      openList = { input: input, el: ul };
      input.setAttribute('aria-expanded', 'true');
      var toggle = document.getElementById(input.id + '-toggle-button');
      if (toggle) toggle.setAttribute('aria-expanded', 'true');
    }
    openList.token = token;
    var source = sourceFor(input);
    var typed = fromTyping ? input.value.trim() : '';
    // Сервер фильтрует сам (адрес) — шлём набранный текст; справочник — грузим целиком и фильтруем тут.
    source.load(source.local ? undefined : typed).then(function (options) {
      if (!openList || openList.token !== token) return;
      var shown = source.local && typed
        ? options.filter(function (o) {
            return o.label.toLowerCase().indexOf(typed.toLowerCase()) !== -1;
          })
        : options;
      renderOptions(input, shown, typed);
    });
  }

  function setComboValue(name, value) {
    var el = document.querySelector('.apply-flow input[name="' + name + '"]');
    if (!el) return;
    el.value = value;
    el.setAttribute('data-mock-value', value);
    clearRowError(el.closest('.input-row'));
  }

  /** Выбор ZIP/City — CE дозаполняет родителей и шлёт по запросу на каждый уровень (как на живой форме). */
  function cascadeFrom(n, item) {
    geoPicked[n] = { value: item['GeoElement' + n], item: item };
    var chain = [];
    for (var k = n - 1; k >= 2; k--) {
      if (item['GeoElement' + k]) geoPicked[k] = { value: item['GeoElement' + k], item: item };
    }
    Object.keys(GEO).forEach(function (name) {
      var geo = GEO[name];
      if (geo.n < n && item['GeoElement' + geo.n]) {
        setComboValue(name, item['GeoElement' + geo.n]);
        chain.push(api(geoFinderUrl(geo, item['GeoElement' + geo.n])));
      }
    });
    // Ребёнок, не согласованный с новым родителем, сбрасывается.
    Object.keys(GEO).forEach(function (name) {
      var geo = GEO[name];
      if (geo.n > n && geoPicked[geo.n] && geoPicked[geo.n].item['GeoElement' + n] !== item['GeoElement' + n]) {
        delete geoPicked[geo.n];
        setComboValue(name, '');
      }
    });
    return Promise.all(chain);
  }

  function selectOption(input, option) {
    input.value = option.geoN ? option.value : option.label;
    input.setAttribute('data-mock-value', option.value);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    clearRowError(input.closest('.input-row'));
    closeListbox();
    log('cx-select', input.name || input.id, '=', input.value);
    if (option.geoN) {
      // Как на живой форме: выбор ZIP перезапрашивает город, округ и штат с GeoElement-фильтрами.
      var item = option.item;
      if (option.geoN === 5) {
        cascadeFrom(5, item);
      } else {
        cascadeFrom(option.geoN, item);
      }
    }
    if (input.name === 'country' && option.value) {
      countryCode = option.value;
      api('recruitingCEAddressFormats/' + countryCode + '?expand=addressFormatDetails&onlyData=true');
    }
    if (input.name === 'addressLine1' && option.address) {
      var a = option.address;
      if (a.postalCode && a.postalCode.trim()) setComboValue('postalCode', a.postalCode.trim());
    }
    scheduleDraftSave();
  }

  function wireComboboxes() {
    document.addEventListener('click', function (e) {
      var toggle = e.target.closest && e.target.closest('.cx-select-container .icon-dropdown-arrow');
      if (toggle) {
        var input = toggle.closest('.cx-select-container').querySelector('input[role="combobox"]');
        if (openList && openList.input === input) closeListbox();
        else {
          input.focus();
          openListbox(input, false);
        }
        return;
      }
      var combo = e.target.closest && e.target.closest('.cx-select-container input[role="combobox"]');
      if (combo) {
        if (!openList || openList.input !== combo) openListbox(combo, false);
        return;
      }
      if (!(e.target.closest && e.target.closest('.cx-select__list'))) closeListbox();
    });
    var timer = null;
    document.addEventListener('input', function (e) {
      if (!e.target.matches('.cx-select-container input[role="combobox"]')) return;
      var input = e.target;
      input.removeAttribute('data-mock-value');
      var geo = GEO[input.name];
      if (geo) delete geoPicked[geo.n];
      clearTimeout(timer);
      timer = setTimeout(function () {
        openListbox(input, true);
      }, 300);
    });
    document.addEventListener('keydown', function (e) {
      if (!openList || e.target !== openList.input) return;
      var items = Array.prototype.slice.call(openList.el.querySelectorAll('[role="option"]'));
      var idx = items.findIndex(function (li) {
        return li.getAttribute('aria-selected') === 'true';
      });
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        idx = e.key === 'ArrowDown' ? Math.min(items.length - 1, idx + 1) : Math.max(0, idx - 1);
        items.forEach(function (li, i) {
          li.setAttribute('aria-selected', i === idx ? 'true' : 'false');
          li.classList.toggle('cx-select__list-item--focused', i === idx);
        });
        if (items[idx]) e.target.setAttribute('aria-activedescendant', items[idx].id);
      } else if (e.key === 'Enter' && items[idx]) {
        e.preventDefault();
        items[idx].click();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        closeListbox();
      }
    });
  }

  // ---------- draft (как CE: POST при открытии формы, PATCH при изменениях) ----------
  var draftId = null;
  var draftTimer = null;

  function collectAnswers() {
    var answers = {};
    document.querySelectorAll('.apply-flow input, .apply-flow textarea').forEach(function (el) {
      if (!el.name || el.type === 'file' || el.type === 'hidden') return;
      if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) return;
      if (el.value) answers[el.name] = el.getAttribute('data-mock-value') || el.value;
    });
    document.querySelectorAll('.apply-flow .cx-select-pills-container').forEach(function (list) {
      var on = list.querySelector('button[aria-checked="true"]');
      var qa = list.closest('[data-qa]');
      if (on && qa) answers[qa.getAttribute('data-qa')] = on.textContent.trim();
    });
    return answers;
  }

  function createDraft() {
    return apiWrite('POST', 'recruitingCEJobApplicationDrafts', {
      RequisitionNumber: REQUISITION,
      SiteNumber: SITE_NUMBER,
      Content: '{}',
    }).then(function (res) {
      draftId = (res && (res.Id || res.APPDraftId)) || null;
    });
  }

  function scheduleDraftSave() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      if (!draftId) return;
      apiWrite('PATCH', 'recruitingCEJobApplicationDrafts/' + draftId, { Content: JSON.stringify(collectAnswers()) });
    }, 1000);
  }

  // ---------- validation ----------
  function isRequiredRow(row) {
    return !!row.querySelector('.input-row__label--required, .input-row__label-required');
  }

  function rowLabel(row) {
    var span = row.querySelector('[id^="labelText-"]');
    return span ? span.textContent.trim() : '';
  }

  function rowHasValue(row) {
    if (row.matches('.input-row--radiogroup') || row.querySelector('input[type="radio"]')) {
      return !!row.querySelector('input[type="radio"]:checked');
    }
    if (row.querySelector('.cx-select-pills-container')) {
      return !!row.querySelector('.cx-select-pills-container button[aria-checked="true"]');
    }
    if (row.querySelector('input[type="checkbox"]')) {
      return !!row.querySelector('input[type="checkbox"]:checked');
    }
    var controls = row.querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea, select');
    if (!controls.length) return true;
    return Array.prototype.some.call(controls, function (c) {
      return c.value && c.value.trim();
    });
  }

  /** id ошибки как у CE: aria-describedby контрола или `<база id>-error`. */
  function errorIdFor(row) {
    var described = row.querySelector('[aria-describedby$="-error"]');
    if (described) return described.getAttribute('aria-describedby').split(/\s+/).pop();
    var labelled = row.getAttribute('aria-labelledby');
    if (labelled) return labelled.replace(/-label$/, '') + '-error';
    var control = row.querySelector('input[id], textarea[id]');
    return (control ? control.id : 'field') + '-error';
  }

  function messageFor(row) {
    if (isRefusedRow(row) && rowHasValue(row)) return 'The value for the ' + (rowLabel(row) || 'field') + ' field isn\'t valid.';
    if (row.matches('.input-row--radiogroup') || row.querySelector('.cx-select-pills-container')) return 'This info is required.';
    var label = rowLabel(row);
    return label ? 'The ' + label + ' field is required.' : 'This info is required.';
  }

  function setRowError(row) {
    row.classList.add('input-row--invalid');
    var id = errorIdFor(row);
    var p = row.querySelector('.input-row__validation');
    if (!p) {
      p = document.createElement('p');
      p.className = 'input-row__validation';
      p.setAttribute('role', 'alert');
      (row.querySelector('.input-row__control-container') || row).appendChild(p);
    }
    p.id = id;
    p.textContent = messageFor(row);
  }

  function clearRowError(row) {
    if (!row || !row.classList) return;
    row.classList.remove('input-row--invalid');
    var p = row.querySelector('.input-row__validation');
    if (p) p.remove();
  }

  function rowsOf(section) {
    return Array.prototype.slice.call(section.querySelectorAll('.input-row')).filter(function (row) {
      return !row.closest('.input-row--invisible, .disabled-block') && !row.parentElement.closest('.input-row');
    });
  }

  function isRefusedRow(row) {
    return !!modes.refuseField && !!row.querySelector('[name="' + modes.refuseField + '"]');
  }

  function validateSection(section) {
    var invalid = rowsOf(section).filter(function (row) {
      return (isRequiredRow(row) && !rowHasValue(row)) || (isRefusedRow(row) && rowHasValue(row));
    });
    rowsOf(section).forEach(clearRowError);
    invalid.forEach(setRowError);
    section.setAttribute('data-section-invalid', invalid.length ? 'true' : 'false');
    return invalid;
  }

  function showErrorToast(text) {
    var host = document.querySelector('.notifications');
    if (!host) return;
    host.classList.add('notifications--active');
    host.innerHTML =
      '<div class="notifications__item cx-notifications__item--error"><span class="notifications__item-message">' +
      text +
      '</span></div>';
    setTimeout(function () {
      host.classList.remove('notifications--active');
      host.innerHTML = '';
    }, 8000);
  }

  // ---------- submit (как CE: JobApplications Action CREATE → CONFIRM → my-profile) ----------
  function questionnaireResponses() {
    return cachedLov(QUESTIONS_PATH).then(function (data) {
      var items = data.items || [];
      var questions = items.map(function (q) {
        var attr = String(q.AttributeName);
        var radio = document.querySelector('.apply-flow input[type="radio"][name^="' + attr + '-"]:checked');
        var qa = document.querySelector('.apply-flow [data-qa="' + attr + '"]');
        var pill = qa && qa.querySelector('button[aria-checked="true"]');
        var combo = qa && qa.querySelector('input[role="combobox"]');
        var text = qa && qa.querySelector('input[type="text"]:not([role="combobox"]), textarea');
        var answer = function (label) {
          var a = (q.answers || []).filter(function (x) {
            return x.Meaning === label;
          })[0];
          return a ? [a.LookupCode] : [];
        };
        if (q.UIDisplayType === 'TextBox' || q.UIDisplayType === 'TextArea') {
          return { questionId: attr, responseType: 'text', responseText: text ? text.value : '' };
        }
        var ids = radio ? [Number(radio.value)] : pill ? answer(pill.textContent.trim()) : combo && combo.value ? answer(combo.value) : [];
        return { questionId: attr, responseType: 'list', responseIds: ids };
      });
      var first = items[0] || {};
      return [
        {
          QuestionnaireId: first.QuestionnaireId,
          QstnrVersionNumber: first.QstnrVersionNumber,
          Type: 'ORA_IRC_JOB_SPECIFIC',
          QuestionResponses: JSON.stringify(questions),
        },
      ];
    });
  }

  function submit() {
    var invalid = [];
    sections().forEach(function (s) {
      invalid = invalid.concat(validateSection(s));
    });
    if (invalid.length) {
      log(
        'submit refused, invalid:',
        invalid.map(function (r) {
          return rowLabel(r).slice(0, 60) || errorIdFor(r);
        }),
      );
      showErrorToast('Some required information is missing or invalid. Review your application and fix the errors.');
      return;
    }
    var fullName = document.querySelector('.apply-flow input[name="fullName"]');
    questionnaireResponses()
      .then(function (questionnaire) {
        return apiWrite('POST', 'recruitingCEJobApplications', {
          CandidateNumber: CANDIDATE_NUMBER,
          SiteNumber: SITE_NUMBER,
          RequisitionNumber: REQUISITION,
          Action: 'CREATE',
          Name: fullName ? fullName.value : '',
          PreferredLanguage: 'US',
          FlowVersionId: FLOW_VERSION_ID,
          APPDraftId: draftId,
          preferredLocations: [],
          questionnaireResponses: questionnaire,
        });
      })
      .then(function (created) {
        if (created && created.__status >= 400) {
          log('submit CREATE refused', created);
          showErrorToast(created.title || created.detail || 'Your application could not be submitted.');
          return null;
        }
        return apiWrite('POST', 'recruitingCEJobApplications', {
          CandidateNumber: CANDIDATE_NUMBER,
          RequisitionNumber: REQUISITION,
          Action: 'CONFIRM',
        });
      })
      .then(function (confirmed) {
        if (!confirmed) return;
        log('submit CONFIRM', confirmed.ConfirmedFlag, confirmed.Status);
        setTimeout(function () {
          location.assign(siteBase + '/my-profile?mock_submitted=1');
        }, modes.successDelayMs);
      });
  }

  // ---------- routes ----------
  function bootJobDetails() {
    return render('job').then(function () {
      document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[href*="/apply"], button');
        if (!a || !/apply/i.test(a.textContent || '')) return;
        e.preventDefault();
        location.assign(jobBase + '/apply/email');
      });
    });
  }

  function bootEmail() {
    return render('email').then(function () {
      document.addEventListener(
        'click',
        function (e) {
          var btn = e.target.closest && e.target.closest('button');
          if (!btn) return;
          var text = (btn.textContent || '').trim();
          if (/^(?:accept|decline)$/i.test(text)) {
            var banner = btn.closest('[class*="cookie"]');
            if (banner) banner.remove();
            return;
          }
          if (!/^next$/i.test(btn.getAttribute('title') || text)) return;
          e.preventDefault();
          var email = document.querySelector('input[name="primary-email"]');
          if (!email || !/.+@.+\..+/.test(email.value)) {
            var row = email && email.closest('.input-row');
            if (row) setRowError(row);
            return;
          }
          sessionStorage.setItem(STORE + 'email', email.value);
          apiWrite('POST', 'recruitingCESourceTrackings', { RequisitionNumber: REQUISITION, SiteNumber: SITE_NUMBER })
            .then(function () {
              return apiWrite('POST', 'recruitingCEVerificationTokens', {
                Email: email.value,
                RequisitionNumber: REQUISITION,
                SiteNumber: SITE_NUMBER,
              });
            })
            .then(function (token) {
              if (token && token.AccessCode) sessionStorage.setItem(STORE + 'access_code', token.AccessCode);
              location.assign(sectionUrl(1));
            });
        },
        true,
      );
    });
  }

  function bootApplyFlow() {
    // Как CE: раздел анкеты без начатой сессии (не пройден шаг email) → страница вакансии.
    if (!sessionStorage.getItem(STORE + 'access_code')) {
      location.replace(jobBase);
      return Promise.resolve();
    }
    return render('form').then(function () {
      shiftKoCounter(resolveKoDelta());
      relaxNotUnderTest();
      var optIn = document.querySelector('input[type="radio"][name^="' + OPT_IN_ATTRIBUTE + '-"]');
      log('Opt-In radio name on this load:', optIn && optIn.name);
      var email = sessionStorage.getItem(STORE + 'email');
      var emailInput = document.querySelector('.apply-flow input[type="email"]');
      if (email && emailInput && !emailInput.value) emailInput.value = email;
      ensurePaginationButtons();
      document.querySelectorAll('.apply-flow-input-radio-control').forEach(function (i) {
        i.checked = false;
      });
      document.querySelectorAll('.input-row--radiogroup').forEach(syncRadioButtons);
      wireNativeInputs();
      wirePills();
      wireComboboxes();
      preloadLikeCe().then(createDraft);
      document.addEventListener('change', scheduleDraftSave);
      document.addEventListener('click', function (e) {
        var btn = e.target.closest && e.target.closest('button, a.apply-flow-navigation-pages__link');
        if (!btn) return;
        var n = currentSection();
        var last = lastSection();
        if (btn.matches('[data-qa="applyFlowPaginationNextButton"]')) {
          e.preventDefault();
          sectionsNumbered(n).forEach(validateSection);
          if (n < last) goToSection(n + 1);
        } else if (btn.matches('.apply-flow-pagination__submit-button')) {
          e.preventDefault();
          submit();
        } else if (btn.matches('a.apply-flow-navigation-pages__link')) {
          e.preventDefault();
          var target = Number((btn.textContent || '').trim());
          if (target) goToSection(target);
        } else if (btn.matches('.apply-flow-pagination__buttons > button:first-child') && n > 1) {
          e.preventDefault();
          goToSection(n - 1);
        }
      });
      window.addEventListener('popstate', function () {
        showSection(currentSection());
      });
      showSection(currentSection());
    });
  }

  function bootMyProfile() {
    document.getElementById('ce-mock-root').outerHTML =
      '<div class="candidate-self-service" style="max-width:40rem;margin:4rem auto;font-family:sans-serif">' +
      '<div class="notifications notifications--active"><div class="notifications__item cx-notifications__item--success">' +
      '<span class="notifications__item-message">Thank you for your job application.</span></div></div>' +
      '<h1>My Profile</h1><p>Your application for Secretary I was submitted.</p></div>';
    document.body.classList.add('app-loaded');
    return Promise.resolve();
  }

  // Как CE: …/job/<id>/apply без шага → sites/careers/404.
  function bootApplyRoot() {
    location.replace(siteBase + '/404');
    return Promise.resolve();
  }

  function bootNotFound() {
    document.getElementById('ce-mock-root').outerHTML =
      '<div class="not-found" style="max-width:40rem;margin:4rem auto;font-family:sans-serif">' +
      '<h1>Page not found.</h1><p>The page was moved or is no longer available. Select another page.</p>' +
      '<a class="button" href="' + siteBase + '">BACK</a></div>';
    document.body.classList.add('app-loaded');
    return Promise.resolve();
  }

  var routes = {
    'apply-root': bootApplyRoot,
    'not-found': bootNotFound,
    'job-details': bootJobDetails,
    'job-details.email-verification': bootEmail,
    'apply-flow': bootApplyFlow,
    'candidate-self-service': bootMyProfile,
  };

  ensureServiceWorker().then(function () {
    (routes[ROUTE] || bootJobDetails)().then(function () {
      log('route', ROUTE, 'ready', modes);
    });
  });
})();
