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

  function api(path) {
    return fetch(path.indexOf('/') === 0 ? path : REST + path, {
      headers: { 'ora-irc-language': 'en', 'content-type': 'application/vnd.oracle.adf.resourceitem+json;charset=utf-8' },
    }).then(function (r) {
      return r.json();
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
  var NOT_KO_PREFIX = /^(?:label-)?dq-option-/;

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
    var next = document.querySelector('[data-qa="applyFlowPaginationNextButton"]');
    var submit = document.querySelector('.apply-flow-pagination__submit-button');
    if (next) next.style.display = n < last ? '' : 'none';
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
    });
  }

  // ---------- cx-select (combobox + listbox) ----------
  var questionsPromise = null;
  var regulatoryPromise = {};

  function questionOptions(attributeName) {
    questionsPromise =
      questionsPromise ||
      api('recruitingCEQuestions?finder=RowFinder;RequisitionNumber=%22' + REQUISITION + '%22&expand=answers&limit=500');
    return questionsPromise.then(function (data) {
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
    regulatoryPromise[block] =
      regulatoryPromise[block] ||
      api(
        'recruitingCERegulatoryConfigs?finder=findAttrByRequistionNumber;RequisitionNumber=%22' +
          REQUISITION +
          '%22,AFBlockCode=' +
          block +
          '&onlyData=true',
      );
    return regulatoryPromise[block].then(function (data) {
      var attr = (data.items || []).filter(function (it) {
        return it.AttributeCode === code[0];
      })[0];
      var options = (attr && attr.Options) || [];
      if (typeof options === 'string') {
        try {
          options = JSON.parse(options);
        } catch (e) {
          options = [];
        }
      }
      return options.map(function (o) {
        return { label: o.Meaning || o.meaning || o.Label || String(o), value: String(o.LookupCode || o.lookupCode || o.Meaning) };
      });
    });
  }

  function lovOptions(path, labelKey, valueKey) {
    return api(path).then(function (data) {
      return (data.items || []).map(function (it) {
        return { label: it[labelKey], value: String(it[valueKey]) };
      });
    });
  }

  /** Опции комбобокса — из тех же ресурсов, что дергает CE (через service worker мока). */
  function optionsFor(input) {
    var container = input.closest('[data-qa]');
    var dataQa = (container && container.getAttribute('data-qa')) || input.name || '';
    var term = input.value.trim();
    if (/^\d{9,}$/.test(dataQa)) return questionOptions(dataQa);
    if (/^US-STANDARD-/.test(dataQa)) return regulatoryOptions(dataQa);
    if (input.name === 'title') return lovOptions('recruitingCEDictionaries/1/lov/nameTitles?onlyData=true&limit=500', 'Meaning', 'LookupCode');
    if (input.name === 'country')
      return lovOptions(
        'recruitingCEDictionaries/1/lov/countries?orderBy=TerritoryShortName&onlyData=true&limit=500',
        'TerritoryShortName',
        'TerritoryCode',
      );
    if (/country-codes/.test(input.id))
      return api('recruitingCEDictionaries/1/lov/phoneCountryCodes?onlyData=true&limit=500').then(function (data) {
        return (data.items || []).map(function (it) {
          var name = it.TerritoryShortName || it.CountryName || it.Name || it.TerritoryCode;
          var code = it.PhoneCountryCode || it.CountryCode || it.Code;
          return { label: name + ' (+' + code + ')', value: String(it.TerritoryCode || code) };
        });
      });
    // Адрес (addressLine1 / postalCode / city / region*) — в снятом проходе эти автокомплиты не открывались,
    // ответов Oracle для них нет: отдаём введённый текст одной опцией (запрос всё равно уходит в REST).
    return api('recruitingCEGeographies?finder=findByWord;SearchTerm=' + encodeURIComponent(term) + ',Field=' + input.name).then(
      function (data) {
        var items = (data.items || []).map(function (it) {
          return { label: it.GeographyName || it.Name, value: String(it.GeographyId || it.GeographyName) };
        });
        return items.length || !term ? items : [{ label: term, value: term }];
      },
    );
  }

  var openList = null;

  function closeListbox() {
    if (!openList) return;
    openList.input.setAttribute('aria-expanded', 'false');
    var toggle = document.getElementById(openList.input.id + '-toggle-button');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    openList.el.remove();
    openList = null;
  }

  function selectOption(input, option) {
    input.value = option.label;
    input.setAttribute('data-mock-value', option.value);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    clearRowError(input.closest('.input-row'));
    closeListbox();
    log('cx-select', input.name, '=', option.label);
  }

  function openListbox(input) {
    var listId = input.getAttribute('aria-controls') || input.id + '-listbox';
    var token = {};
    openList && closeListbox();
    openList = { input: input, el: document.createElement('ul'), token: token };
    var ul = openList.el;
    ul.id = listId;
    ul.setAttribute('role', 'listbox');
    ul.className = 'cx-select-list ce-mock-listbox';
    ul.innerHTML = '<li class="cx-select-list__loading" aria-busy="true">Loading…</li>';
    var host = input.closest('.cx-select-container') || input.parentElement;
    host.appendChild(ul);
    input.setAttribute('aria-expanded', 'true');
    var toggle = document.getElementById(input.id + '-toggle-button');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');

    optionsFor(input).then(function (options) {
      if (!openList || openList.token !== token) return;
      var term = input.getAttribute('data-mock-value') ? '' : input.value.trim().toLowerCase();
      var shown = options.filter(function (o) {
        return !term || o.label.toLowerCase().indexOf(term) !== -1;
      });
      ul.innerHTML = '';
      if (!shown.length) {
        ul.innerHTML = '<li class="cx-select-list__no-results">No results found</li>';
        return;
      }
      shown.slice(0, 200).forEach(function (o, i) {
        var li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.id = listId + '-option-' + i;
        li.className = 'cx-select-list-item';
        li.setAttribute('aria-selected', 'false');
        li.textContent = o.label;
        li.addEventListener('mousedown', function (e) {
          e.preventDefault();
          selectOption(input, o);
        });
        ul.appendChild(li);
      });
    });
  }

  function wireComboboxes() {
    document.addEventListener('click', function (e) {
      var toggle = e.target.closest && e.target.closest('.cx-select-container .icon-dropdown-arrow');
      if (toggle) {
        var input = toggle.closest('.cx-select-container').querySelector('input[role="combobox"]');
        if (openList && openList.input === input) closeListbox();
        else {
          input.focus();
          openListbox(input);
        }
        return;
      }
      var combo = e.target.closest && e.target.closest('.cx-select-container input[role="combobox"]');
      if (combo) {
        openListbox(combo);
        return;
      }
      if (!(e.target.closest && e.target.closest('.ce-mock-listbox'))) closeListbox();
    });
    var timer = null;
    document.addEventListener('input', function (e) {
      if (!e.target.matches('.cx-select-container input[role="combobox"]')) return;
      e.target.removeAttribute('data-mock-value');
      clearTimeout(timer);
      var input = e.target;
      timer = setTimeout(function () {
        openListbox(input);
      }, 250);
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
        });
        if (items[idx]) e.target.setAttribute('aria-activedescendant', items[idx].id);
      } else if (e.key === 'Enter' && items[idx]) {
        e.preventDefault();
        items[idx].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      } else if (e.key === 'Escape') {
        closeListbox();
      }
    });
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

  // ---------- submit ----------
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
    var optIn = document.querySelector('input[type="radio"][name^="' + OPT_IN_ATTRIBUTE + '-"]:checked');
    var payload = {
      RequisitionNumber: REQUISITION,
      SiteNumber: 'CX_2',
      Answers: optIn ? [{ AttributeName: OPT_IN_ATTRIBUTE, LookupCode: optIn.value }] : [],
    };
    fetch(REST + 'recruitingCEJobApplications', {
      method: 'POST',
      headers: { 'content-type': 'application/vnd.oracle.adf.resourceitem+json;charset=utf-8' },
      body: JSON.stringify(payload),
    }).then(function (r) {
      log('submit POST status', r.status);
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
          fetch(REST + 'recruitingCEVerificationTokens', {
            method: 'POST',
            headers: { 'content-type': 'application/vnd.oracle.adf.resourceitem+json;charset=utf-8' },
            body: JSON.stringify({ Email: email.value, RequisitionNumber: REQUISITION }),
          }).then(function () {
            location.assign(sectionUrl(1));
          });
        },
        true,
      );
    });
  }

  function bootApplyFlow() {
    return render('form').then(function () {
      shiftKoCounter(resolveKoDelta());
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

  var routes = {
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
