# mock-pages

Статический мок формы заявки ACLU (снимок HTML + `aclu-hydrate-selects.js`). Репозиторий: [yurysakovich-fr/mock-pages](https://github.com/yurysakovich-fr/mock-pages).

## Локально

```bash
npm install   # при необходимости
npm run dev
```

Откройте [индекс моков](http://localhost:8765/) или сразу [страницу вакансии](http://localhost:8765/8520829002/job-boards.greenhouse.io/aclu/jobs/8520829002.html).

## GitHub Pages

1. Репозиторий уже на GitHub, ветка `main` с этим кодом.
2. **Обязательно до деплоя:** откройте [Settings → Pages](https://github.com/yurysakovich-fr/mock-pages/settings/pages) репозитория **mock-pages**.
3. В блоке **Build and deployment** поле **Source** переключите на **GitHub Actions** (не «Deploy from a branch»). Сохраните, если GitHub покажет подтверждение.
4. Если при первом запуске Actions появится запрос на окружение **github-pages** — подтвердите во вкладке **Actions** (иногда «Waiting for approval»).
5. После включения Pages заново запустите деплой: вкладка **Actions** → workflow **Deploy GitHub Pages** → **Run workflow** (у workflow включён ручной запуск), либо пустой коммит / повторный push в `main`.

### Ошибка `Creating Pages deployment failed` / `HttpError: Not Found` (404)

Так отвечает API GitHub, если **Pages ещё не включён** или источник не **GitHub Actions**. Выполните шаги 2–3 выше, затем снова запустите workflow. Пока в настройках стоит «None» или ветка вместо Actions, шаг `deploy-pages` будет падать с 404.

У репозитория в организации дополнительно проверьте политики организации: не отключены ли **GitHub Pages** для репозиториев.

После успешного деплоя сайт будет по адресу:

   `https://yurysakovich-fr.github.io/mock-pages/`

   Стартовая страница: `https://yurysakovich-fr.github.io/mock-pages/` → `greenhouse/index.html`. Вакансия:  
   `https://yurysakovich-fr.github.io/mock-pages/8520829002/job-boards.greenhouse.io/aclu/jobs/8520829002.html`

## Скрипты

- `npm run fetch:aclu-fields` — обновить `aclu-form-fields.json` с Greenhouse.
- `npm run fetch:aclu-cdn-assets` — при необходимости подтянуть CDN-ассеты.

## Режимы для автотестов

- **Проверка телефона как у Greenhouse.** Номер проверяется под выбранную страну библиотекой intl-tel-input 25.10.0 из бандла Greenhouse (`job-boards.cdn.greenhouse.io/assets/vendor-kUahuKZC.js`). Ошибки под полем: `Phone number is invalid`, `Phone number is too short`, `Phone number is too long`, `Phone is required.`
- **Задержка страницы успеха.** `?success_delay_ms=60000` у страницы вакансии: после успешного Submit страница успеха откроется только через 60 секунд.
- **POST сабмита как у Greenhouse.** После успешного Submit форма шлёт `POST https://boards.greenhouse.io/aclu/jobs/8520829002` с JSON `{ job_application, "g-recaptcha-enterprise-token", fingerprint }`, как функция сабмита в `entry.client` Greenhouse. Отвечает service worker мока (`gh-submit-sw.js`): `200`, `{}`. До настоящего Greenhouse запрос не доходит: пока service worker не управляет страницей, POST не отправляется.

## Oracle CE: ibtcjb / 44399 (Secretary I, Cherokee Federal)

Стенд под JS-3453: у Opt-In в `radioGroup` устаревший `name` из прошлой сессии.

Начало: `oraclecloud/44399/ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44399/apply/email/`
(на Pages — с префиксом `https://yurysakovich-fr.github.io/mock-pages/`). Путь после префикса повторяет
настоящий URL Oracle: вакансия → `/apply/email` → `/apply/section/1..4` → `sites/careers/my-profile`.

- **Разметка** — снимки живой формы (`ce-mock/job.html`, `email.html`, `form.html`) без скриптов Oracle.
  CE держит все 4 шага в одном DOM; виден один `.apply-flow-section`. Поведение повторяет `ce-mock/mock.js`:
  Next/Back и номера шагов (`pushState`), radio по клику на label, pills, cx-select с listbox,
  валидация на Submit (`.input-row--invalid` + `<p class="input-row__validation" id="…-error">`,
  `data-section-invalid`, тост ошибки), успех — `POST recruitingCEJobApplications` и переход на `my-profile`.
  Как у CE, Next пускает дальше и с пустыми полями, отказывает только Submit.
- **API** — service worker `oracle-ce-sw.js` отвечает на `/hcmRestApi/…` и `/ircRestAuthApi/…` с любого хоста
  ответами, снятыми с живой вакансии (`ce-mock/api/`, 44 шт.): apply flow, вопросы, regulatory, словари.
  Комбобоксы берут опции из тех же ресурсов, что CE: вопросы — `recruitingCEQuestions`, Gender/Veteran —
  `recruitingCERegulatoryConfigs`, Title / Country / код телефона — LOV `nameTitles` / `countries` / `phoneCountryCodes`.
  Автокомплиты адреса (Address Line 1, ZIP, City, State, County) в живом проходе не открывались — их ответов нет,
  мок отдаёт введённый текст одной опцией.

Режимы (query у любой страницы; запоминаются в `sessionStorage` вкладки):

- `?ko_index=14` — счётчик Knockout сдвинут: Opt-In рендерится как `name="300000031821653-14"` (в снимке `-13`),
  и вместе с ним все id / name / for / aria-* со счётчиком (`title-23` → `title-24`, `fullName-4-error` → `fullName-5-error`, …).
  Опция по старому селектору `//input[@name="300000031821653-13"][@value="300000236574556"]` не находится,
  группа по новому `-14` — находится. Без параметра — как в снимке.
- `?ko_index=per_load` — счётчик растёт на каждой загрузке формы: 13, 14, 15, …
- `?success_delay_ms=60000` — задержка перехода на `my-profile` после сабмита.
- `?refuse_field=lastName` — Submit всегда отклоняет это поле, даже заполненное («The value for the Last Name field isn't valid.»):
  заявка уходит в Action Required, не в успех.
- `?mock_reset=1` — сбросить запомненные режимы.

Для воркера режимы — пути, а не query: стратегия дописывает `/apply/email` к URL вакансии и потеряла бы query.
`oraclecloud/44399/<вариант>/ibtcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/careers/job/44399`:

| Вариант | Что включает |
| --- | --- |
| (без варианта) | как в снимке, Opt-In `-13` |
| `ko-14` | `ko_index=14` |
| `ko-per-load` | `ko_index=per_load` |
| `refuse-last-name` | `refuse_field=lastName` |

Пересобрать из новых снимков: `node greenhouse/oraclecloud/44399/scripts/build-mock.mjs <capture-dir>`
(что лежит в `<capture-dir>` — в шапке скрипта).

Ограничение: URL мока не на `*.fa.*.oraclecloud.com`, поэтому `parseOracleCloudUrl` стратегии его не разбирает
и browser-less ветки (apply flow по API, browser-less submit) не включаются — работает UI-путь.

**Oracle-стенд — отличия от Oracle, сделанные намеренно:** вопрос «Do you currently have an active
Security Clearance?» (`300000340433786`) необязательный: у тестовой персоны нет ответа, и прогон
останавливался бы на нём до отправки. Номера разделов (`section-N`, `presection-N`) при сдвиге
счётчика не меняются, как и у Oracle.
