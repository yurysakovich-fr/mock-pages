/**
 * Service worker мока Oracle CE: отвечает на REST-запросы формы вместо Oracle.
 *
 * Перехватывает любой запрос, в пути которого есть /hcmRestApi/ или /ircRestAuthApi/, с любого хоста:
 * стратегия собирает их как https://<host страницы>/hcmRestApi/…, сама форма — относительными путями.
 * GET — снятые с живой вакансии ответы (ce-mock/api/index.json → файл); запрос без точной фикстуры
 * получает фикстуру того же ресурса с максимальным совпадением параметров. Автокомплиты (LOV с
 * поисковой строкой) фильтруются по ней. POST/PATCH черновика и сабмита — 201/200 с эхом тела.
 */
var API_PATH_RE = /\/(?:hcmUI\/CandidateExperience\/)?(?:hcmRestApi|ircRestAuthApi)\//;
var ADF_JSON = 'application/vnd.oracle.adf.resourcecollection+json';
var indexPromise = null;

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

function scopeUrl(path) {
  return new URL(path, self.registration.scope).toString();
}

function loadIndex() {
  if (!indexPromise) {
    indexPromise = fetch(scopeUrl('ce-mock/api/index.json')).then(function (r) {
      return r.json();
    });
  }
  return indexPromise;
}

/** /hcmRestApi/… или /hcmUI/CandidateExperience/ircRestAuthApi/… без префикса мока и хоста. */
function apiPath(url) {
  var m = API_PATH_RE.exec(url.pathname);
  return url.pathname.slice(m.index);
}

function queryParams(url) {
  return url.search
    .slice(1)
    .split('&')
    .filter(Boolean)
    .map(function (p) {
      return decodeURIComponent(p);
    });
}

function keyOf(path, params) {
  var sorted = params.slice().sort();
  return path + (sorted.length ? '?' + sorted.join('&') : '');
}

function json(status, body, extraHeaders) {
  var headers = {
    'content-type': ADF_JSON,
    'access-control-allow-origin': '*',
    'x-mock-pages': 'oraclecloud',
  };
  for (var k in extraHeaders || {}) headers[k] = extraHeaders[k];
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: status, headers: headers });
}

/** Строка поиска автокомплита: finder …;SearchTerm=…/Name=…, или q=… */
function searchTermOf(params) {
  for (var i = 0; i < params.length; i++) {
    var p = params[i];
    var m = /(?:SearchTerm|searchTerm|Name|Keyword|Term|SearchString)=([^,;&]+)/.exec(p);
    if (m) return m[1].replace(/^"|"$/g, '').replace(/%/g, '').trim();
    if (p.indexOf('q=') === 0) {
      var q = /(?:Name|Meaning|GeographyName|TerritoryShortName)\s+LIKE\s+'%?([^'%]+)/i.exec(p);
      if (q) return q[1];
    }
  }
  return '';
}

function filterItems(text, term) {
  if (!term) return text;
  var data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return text;
  }
  if (!data || !Array.isArray(data.items)) return text;
  var needle = term.toLowerCase();
  data.items = data.items.filter(function (item) {
    return Object.keys(item).some(function (k) {
      return typeof item[k] === 'string' && item[k].toLowerCase().indexOf(needle) !== -1;
    });
  });
  data.count = data.items.length;
  data.hasMore = false;
  return JSON.stringify(data);
}

function bestFixture(index, path, params) {
  var exact = index[keyOf(path, params)];
  if (exact) return exact;
  var best = null;
  var bestScore = -1;
  Object.keys(index).forEach(function (key) {
    var q = key.indexOf('?');
    var kPath = q === -1 ? key : key.slice(0, q);
    if (kPath !== path) return;
    var kParams = q === -1 ? [] : key.slice(q + 1).split('&');
    var score = kParams.filter(function (p) {
      return params.indexOf(p) !== -1;
    }).length;
    // finder (тип запроса) важнее остальных параметров
    var finder = params.filter(function (p) {
      return p.indexOf('finder=') === 0;
    })[0];
    if (finder && kParams.some(function (p) {
      return p.split(';')[0] === finder.split(';')[0];
    })) score += 10;
    if (score > bestScore) {
      bestScore = score;
      best = index[key];
    }
  });
  return best;
}

function handleGet(url) {
  var path = apiPath(url);
  var params = queryParams(url);
  return loadIndex().then(function (index) {
    var file = bestFixture(index, path, params);
    if (!file) return json(200, { items: [], count: 0, hasMore: false, limit: 25, offset: 0 });
    return fetch(scopeUrl('ce-mock/api/' + file))
      .then(function (r) {
        return r.text();
      })
      .then(function (text) {
        var term = /\/lov\//.test(path) ? searchTermOf(params) : '';
        return json(200, filterItems(text, term));
      });
  });
}

var draftId = 300000375277726;

function handleWrite(req, url) {
  var path = apiPath(url);
  return req.text().then(function (text) {
    var body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch (e) {
      body = {};
    }
    if (/recruitingCEJobApplicationDrafts/.test(path)) {
      body.Id = body.Id || draftId;
      return json(req.method === 'POST' ? 201 : 200, body);
    }
    if (/recruitingCEVerificationTokens/.test(path)) {
      body.AccessCode = 'MOCK-0000-ACCESS-CODE';
      body.CandidateNumber = body.CandidateNumber || null;
      return json(201, body);
    }
    if (/recruitingCEJobApplications/.test(path)) {
      body.SubmissionId = 300000999000001;
      body.ConfirmedFlag = true;
      return json(201, body);
    }
    return json(req.method === 'POST' ? 201 : 200, body);
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  var url = new URL(req.url);
  if (!API_PATH_RE.test(url.pathname)) return;
  if (req.method === 'GET' || req.method === 'HEAD') {
    event.respondWith(handleGet(url));
  } else if (req.method === 'OPTIONS') {
    event.respondWith(new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } }));
  } else {
    event.respondWith(handleWrite(req, url));
  }
});
