#!/usr/bin/env node
/**
 * Собирает статический мок Oracle CE (тенант ibtcjb, вакансия 44399) из снимков живой формы.
 *
 *   node greenhouse/oraclecloud/44399/scripts/build-mock.mjs <capture-dir>
 *
 * В <capture-dir> лежат снимки, снятые Playwright с живой вакансии:
 *   job.html        — страница вакансии
 *   email.html      — шаг /apply/email
 *   section-4.html  — форма apply flow (CE держит в DOM все 4 шага, виден один)
 *   api-bodies.json — { "<url>": { status, body } } ответы hcmRestApi, которые грузит форма
 *   ce-custom.css   — CSS тенанта (/hcmUI/CandExpStatic/css/ce-custom.css)
 *
 * Скрипты Oracle (Knockout/JET) в мок не попадают: поведение формы повторяет ce-mock/mock.js,
 * ответы API отдаёт service worker (oracle-ce-sw.js) из ce-mock/api/.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const captureDir = resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
  console.error('usage: build-mock.mjs <capture-dir>');
  process.exit(1);
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'ibtcjb.fa.ocs.oraclecloud.com';
/**
 * Режимы стенда — отдельные пути, а не query: стратегия дописывает `/apply/email` к URL вакансии,
 * и query сломал бы адрес. `oraclecloud/44399/<вариант>/ibtcjb…/job/44399`. Пустой ключ — как в снимке.
 */
const VARIANTS = {
  '': {},
  'ko-14': { ko_index: '14' },
  'ko-per-load': { ko_index: 'per_load' },
  'refuse-last-name': { refuse_field: 'lastName' },
};
const MOCK_DIR = join(ROOT, 'ce-mock');
const SECTIONS = [1, 2, 3, 4];

const read = (name) => readFileSync(join(captureDir, name), 'utf8');

/** Head: стили Oracle CDN + CSS тенанта + inline <style> из снимка. Скрипты выкидываем. */
function extractHead(html) {
  const head = html.slice(html.indexOf('<head>') + 6, html.indexOf('</head>'));
  const links = [...head.matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map((m) =>
    m[0].replace(/href="\/hcmUI\/CandExpStatic\/css\/ce-custom\.css[^"]*"/, 'href="__ROOT__/ce-mock/ce-custom.css"'),
  );
  const styles = [...head.matchAll(/<style[\s\S]*?<\/style>/g)].map((m) => m[0]);

  return [...new Set(links)].join('\n') + '\n' + styles.join('\n');
}

function extractBody(html) {
  const open = html.match(/<body[^>]*>/);
  const bodyAttrs = open[0].slice(5, -1);
  let body = html.slice(open.index + open[0].length, html.lastIndexOf('</body>'));

  body = body
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/g, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/g, '')
    // Состояние после моих кликов Next на живой форме — мок стартует с чистой формы.
    .replace(/data-section-invalid="true"/g, 'data-section-invalid="false"')
    .replace(/\binput-row--invalid\b/g, '')
    .replace(/<p class="input-row__validation"[\s\S]*?<\/p>/g, '');

  return { bodyAttrs, body };
}

function shellHtml({ title, head, bodyAttrs, route, depth, modes }) {
  const root = depth === 0 ? '.' : Array(depth).fill('..').join('/');
  return `<!DOCTYPE html>
<html lang="en" dir="ltr" class="oj-agent-os-mac oj-agent-browser-chrome">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=1, minimum-scale=1">
<title>${title}</title>
${head.replaceAll('__ROOT__', root)}
<link rel="stylesheet" href="${root}/ce-mock/mock.css">
</head>
<body ${bodyAttrs.replace(/data-route="[^"]*"/, `data-route="${route}"`)}>
<div id="ce-mock-root"></div>
<script src="${root}/ce-mock/mock.js" data-mock-root="${root}" data-route="${route}" data-modes='${JSON.stringify(modes)}'></script>
</body>
</html>
`;
}

function writeShell(dir, opts) {
  mkdirSync(dir, { recursive: true });
  const depth = relative(ROOT, dir).split('/').filter(Boolean).length;
  writeFileSync(join(dir, 'index.html'), shellHtml({ ...opts, depth }));
}

/** Ключ фикстуры: путь от /hcmRestApi или /hcmUI + query без #fragment, параметры по алфавиту. */
function apiKey(rawUrl) {
  const url = new URL(rawUrl.split('#')[0]);
  const params = url.search
    .slice(1)
    .split('&')
    .filter(Boolean)
    .sort();
  return `${url.pathname}${params.length ? '?' + params.join('&') : ''}`;
}

// --- clean generated output (scripts/, ce-mock/mock.js|css and oracle-ce-sw.js are hand-written) ---
for (const dir of [join(MOCK_DIR, 'api'), join(ROOT, HOST), ...Object.keys(VARIANTS).filter(Boolean).map((v) => join(ROOT, v))])
  rmSync(dir, { recursive: true, force: true });
mkdirSync(join(MOCK_DIR, 'api'), { recursive: true });

// --- page bodies ---
const pages = { job: read('job.html'), email: read('email.html'), form: read('section-4.html') };
const head = extractHead(pages.form);
const bodies = {};
for (const [name, html] of Object.entries(pages)) {
  const { bodyAttrs, body } = extractBody(html);
  bodies[name] = { bodyAttrs };
  writeFileSync(join(MOCK_DIR, `${name}.html`), body);
}
copyFileSync(join(captureDir, 'ce-custom.css'), join(MOCK_DIR, 'ce-custom.css'));

// --- route shells, one set per variant ---
for (const [variant, modes] of Object.entries(VARIANTS)) {
  const SITE_DIR = join(ROOT, variant, HOST, 'hcmUI/CandidateExperience/en/sites/careers');
  const JOB_DIR = join(SITE_DIR, 'job/44399');
  const common = { head, modes };
  writeShell(JOB_DIR, { ...common, title: 'Secretary I - Cherokee Federal Careers', bodyAttrs: bodies.job.bodyAttrs, route: 'job-details' });
  writeShell(join(JOB_DIR, 'apply/email'), {
    ...common,
    title: 'Apply - Cherokee Federal Careers',
    bodyAttrs: bodies.email.bodyAttrs,
    route: 'job-details.email-verification',
  });
  for (const n of SECTIONS) {
    writeShell(join(JOB_DIR, `apply/section/${n}`), {
      ...common,
      title: 'Secretary I - Cherokee Federal Careers',
      bodyAttrs: bodies.form.bodyAttrs,
      route: 'apply-flow',
    });
  }
  writeShell(join(JOB_DIR, 'apply'), { ...common, title: 'Secretary I - Cherokee Federal Careers', bodyAttrs: bodies.job.bodyAttrs, route: 'apply-root' });
  writeShell(join(SITE_DIR, '404'), { ...common, title: 'Page not found. - Cherokee Federal Careers', bodyAttrs: bodies.job.bodyAttrs, route: 'not-found' });
  writeShell(join(SITE_DIR, 'my-profile'), {
    ...common,
    title: 'My Profile - Cherokee Federal Careers',
    bodyAttrs: bodies.job.bodyAttrs,
    route: 'candidate-self-service',
  });
}

// --- API fixtures ---
const bodiesByUrl = JSON.parse(read('api-bodies.json'));
const index = {};
for (const [url, { status, body }] of Object.entries(bodiesByUrl)) {
  if (status !== 200 || !body) continue;
  const key = apiKey(url);
  // Вопрос про допуск на стенде необязательный (см. relaxNotUnderTest в ce-mock/mock.js).
  if (/recruitingCEQuestions/.test(url)) {
    const data = JSON.parse(body);
    for (const q of data.items ?? []) if (String(q.AttributeName) === '300000340433786') q.RequiredFlag = false;
    writeFileSync(join(MOCK_DIR, 'api', createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json'), JSON.stringify(data));
    index[key] = createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json';
    continue;
  }
  const file = createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json';
  // Почта из живого прохода в фикстуры не попадает.
  writeFileSync(join(MOCK_DIR, 'api', file), body.replace(/[a-z0-9._-]+@euploading\.com/gi, 'candidate@example.com'));
  index[key] = file;
}
writeFileSync(join(MOCK_DIR, 'api/index.json'), JSON.stringify(index, null, 2));

// --- адрес: пул географии по finder (ZIP/City/County/State) и ответы геокодера Address Line 1 ---
// SW фильтрует пул сам: Value — префикс GeoElementN, GeoElementK — точное совпадение (как сервер Oracle).
const addressBodies = JSON.parse(read('address-bodies.json'));
const geoPool = {};
const geocoder = [];
for (const [url, { status, body }] of Object.entries(addressBodies)) {
  if (status !== 200 || !body) continue;
  const data = JSON.parse(body);
  if (url.includes('elocation')) {
    for (const a of data.addresses || []) if (!geocoder.some((g) => g.fullAddress === a.fullAddress)) geocoder.push(a);
    continue;
  }
  const finder = /finder=(findByElement\d)/.exec(url)[1];
  const pool = (geoPool[finder] ||= new Map());
  for (const it of data.items || []) pool.set(it.GeographyId, it);
}
writeFileSync(
  join(MOCK_DIR, 'api/geo-pool.json'),
  JSON.stringify(Object.fromEntries(Object.entries(geoPool).map(([k, m]) => [k, [...m.values()]]))),
);
writeFileSync(join(MOCK_DIR, 'api/geocoder.json'), JSON.stringify({ addresses: geocoder }));

// --- справочники, которые CE грузит при открытии формы (в том же порядке) ---
const preload = [];
for (const line of read('requests.txt').split('\n')) {
  const m = /\[GET\] https:\/\/[^/]+(\/(?:hcmUI\/CandidateExperience\/)?(?:hcmRestApi|ircRestAuthApi)\/\S+)/.exec(line);
  if (!m || /Drafts|Candidates|VerificationTokens|AddressFormats/.test(m[1])) continue;
  if (!/recruitingCE(?:Questions|RegulatoryConfigs|SecuredRegulatoryConfigs|Dictionaries)/.test(m[1])) continue;
  const u = decodeURIComponent(m[1]).replace(/"/g, '%22');
  if (!preload.includes(u)) preload.push(u);
}
writeFileSync(join(MOCK_DIR, 'api/preload.json'), JSON.stringify(preload, null, 2));

console.log(`mock built: ${Object.keys(index).length} API fixtures, variants: ${Object.keys(VARIANTS).map((v) => v || '(base)').join(', ')}`);
