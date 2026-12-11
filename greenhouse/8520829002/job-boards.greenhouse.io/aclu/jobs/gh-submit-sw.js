/**
 * Service worker мока: отвечает на POST сабмита заявки вместо Greenhouse.
 *
 * Настоящая форма (entry.client, функция Oo) шлёт
 *   fetch("https://boards.greenhouse.io/<board>/jobs/<id>", { method: "POST", JSON })
 * и при response.ok переходит на confirmationPath. Здесь тот же запрос перехватывается
 * и получает 200 — до boards.greenhouse.io он не доходит.
 */
var SUBMIT_HOST_RE = /^(?:job-)?boards(?:\.[a-z]{2})?\.greenhouse\.io$/i;
var SUBMIT_PATH_RE = /^\/(?:embed\/)?[a-z0-9_-]+\/jobs\/[a-z0-9_-]+\/?$/i;

self.addEventListener("install", function () {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "POST") return;
  var url = new URL(req.url);
  if (!SUBMIT_HOST_RE.test(url.hostname) || !SUBMIT_PATH_RE.test(url.pathname)) return;

  event.respondWith(
    new Response(JSON.stringify({}), {
      status: 200,
      statusText: "OK",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "access-control-allow-origin": "*",
        "x-mock-pages": "greenhouse-submit",
      },
    })
  );
});
