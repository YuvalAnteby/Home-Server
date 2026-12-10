# PLAN: שכרון, a self-hosted shift and salary tracker (Hebrew, RTL, mobile-first)

> Research was done on 2026-10-18. Every tax constant comes from the Tax Authority's withholding booklet ("מעודכן לאפריל 2026", it includes the March 2026 bracket widening) and from the Bituach Leumi rates page. No later change (May or September 2026) was found.

---

## 1. Architecture and file tree

- **Server** (`server.js`): uses only `node:http`, `node:sqlite` (`DatabaseSync`) and `node:crypto`. It does three things: auth, storing shifts/settings/month extras, and serving the static files in `public/`. **It never computes salary.**
- **Client**: plain ES modules with no build step. `public/calc.js` is a pure module (no DOM, no I/O). The browser imports it, `test/calc.test.js` imports it, and `server.js` imports it for `DEFAULT_SETTINGS` only.
- **SQLite file**: `DB_PATH`, default `./data/app.db`; in Docker it is `/data/app.db`, bind-mounted from `./data` on the PC.
- **Single user**: the password comes from env var `APP_PASSWORD`. Sessions are stored in SQLite so they survive restarts.
- **`node:sqlite`**: Node v22.20.0 runs `new DatabaseSync(':memory:')` with no flag. It only prints an `ExperimentalWarning`, hidden with `--disable-warning=ExperimentalWarning`. Needs Node 22.13+; `node:22-alpine` qualifies.
- **Zero npm dependencies.**

```
/package.json
/server.js
/public/index.html
/public/app.js
/public/calc.js
/public/style.css
/test/calc.test.js
/test/api.test.js
/Dockerfile
/docker-compose.yml
/.dockerignore
/.gitignore
/.env.example
/README.md
```

`package.json` (exact):
```json
{
  "name": "shift-salary",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22.13" },
  "scripts": {
    "start": "node --disable-warning=ExperimentalWarning server.js",
    "test": "node --disable-warning=ExperimentalWarning --test"
  }
}
```
`.gitignore` and `.dockerignore`: `data/`, `.env`, `node_modules/`. `.dockerignore` also lists `test/` and `.git`.
`.env.example`: one line, `APP_PASSWORD=change-me`.

---

## 2. Constants (tax year 2026, in force as of 2026-10-18)

| Constant | Value | Source |
|---|---|---|
| Monthly income-tax brackets | 10% up to 7,010 / 14% 7,011–10,060 / 20% 10,061–19,000 / 31% 19,001–25,100 / 35% 25,101–46,690 / 47% above 46,690 | Tax Authority booklet 2026 (April update), ch. B p.10: https://www.gov.il/BlobFolder/generalpage/income-tax-monthly-deductions-booklet/he/generalInformation_income-tax-monthly-deductions-booklet_monthly-deductions-booklet-2026.pdf |
| Surtax (מס יסף) | +3% on monthly income above 60,130 | same booklet p.11 |
| Credit point | 242 ₪/month | same booklet p.12 |
| Pension credit (סעיף 45א), simplified | 35% of employee deposit, deposit capped at 7% × min(base, 9,700) → max 679 deposit, max credit 237.65/month | booklet p.12; TheMarker / Harel caps 2026 |
| Keren hishtalmut (employee) | no tax benefit; deducted from net only | |
| Bituach Leumi (employee) | 1.04% up to 7,703; 7% from 7,703 to 51,910 | https://www.btl.gov.il/Insurance/Rates/Pages/לעובדים%20שכירים.aspx |
| Health tax (employee) | 3.23% up to 7,703; 5.17% from 7,703 to 51,910 | same |
| Above 51,910/month | no BL or health tax | same |
| Overtime | hours 1–2 beyond daily limit 125%, hour 3+ 150% | Hours of Work and Rest Law §16 |
| Shabbat / holiday | at least 150% | same law §17 |
| Shabbat overtime | additive 175% / 200% (UNVERIFIED; some rulings 187.5/225) | |
| Night shift | ≥2 h between 22:00–06:00 → day limit 7 h; no extra pay by law | kolzchut (via snippet), protocol.co.il |
| Day length | default `dayHours = 8.6` (5-day week); 8 for 6-day week (setting) | olam-haavoda |
| Monthly divisor | 182 (setting) | payroll convention |

**Rules:** overtime counted **per shift** (shift belongs to its start date); **daily only** (no weekly 42 h rule); holidays are a **manual per-shift flag** charged at Shabbat rates.

---

## 3. `public/calc.js` API (exact)

```js
export const TAX = {
  brackets: [ // [upTo (inclusive, monthly ₪), rate]; last includes 3% surtax
    [7010, 0.10], [10060, 0.14], [19000, 0.20], [25100, 0.31],
    [46690, 0.35], [60130, 0.47], [Infinity, 0.50],
  ],
  creditPointValue: 242,
  pensionCreditRate: 0.35,
  pensionCreditMaxPct: 0.07,
  pensionCreditIncomeCap: 9700,
  blThreshold: 7703, blCeiling: 51910,
  blLow: 0.0104, blHigh: 0.07,
  healthLow: 0.0323, healthHigh: 0.0517,
};

export const DEFAULT_SETTINGS = {
  payType: 'hourly',        // 'hourly' | 'monthly'
  hourlyWage: 40,
  monthlySalary: 10000,
  monthlyDivisor: 182,
  creditPoints: 2.25,
  pensionPct: 6,
  hishtalmutEnabled: false,
  hishtalmutPct: 2.5,
  dayHours: 8.6,
  nightDayHours: 7,
  shabbatStartHour: 16,     // Friday, local wall-clock hour 0..23
  shabbatEndHour: 20,       // Saturday, local wall-clock hour 0..23
  travelMonthly: 0,
};

export const BUCKETS = ['regular','ot125','ot150','shabbat150','shabbat175','shabbat200'];
export const HOURLY_PCT        = { regular:100, ot125:125, ot150:150, shabbat150:150, shabbat175:175, shabbat200:200 };
export const MONTHLY_EXTRA_PCT = { regular:0,   ot125:125, ot150:150, shabbat150:50,  shabbat175:175, shabbat200:200 };
// Monthly pay: regular hours are covered by the salary; a Shabbat regular hour pays only the +50% premium.
// Overtime hours are outside the salary, so they pay the full percentage.

export function round2(x)            // Math.round(Number((x*100).toPrecision(15)))/100
export function hourlyRate(settings) // hourly: settings.hourlyWage; monthly: monthlySalary/monthlyDivisor (UNROUNDED)
export function splitShift(shift, settings)
export function shiftPay(shift, settings)
export function incomeTaxBeforeCredits(taxable)
export function grossToNet({ gross, pensionBase, settings, deductions = 0 })
export function calcMonth(shifts, settings, extras)
```

**Shift object** (same as API): `{ id?, date:'YYYY-MM-DD', start:'HH:MM', end:'HH:MM', breakMinutes:int, holiday:bool }`. Missing `breakMinutes` = 0, missing `holiday` = false.

### `splitShift(shift, settings)` → `{ totalMinutes, paidMinutes, night, buckets: {regular, ot125, ot150, shabbat150, shabbat175, shabbat200} }` (integer minutes)

Wall-clock only, no timezone math. Integer minutes relative to 00:00 of `shift.date`.
1. `st = hh*60+mm` of start, `en` same for end. If `en <= st`, add 1440. `totalMinutes = en - st`.
2. `wd0 = new Date(Date.UTC(y, m-1, d)).getUTCDay()` (0 Sun … 5 Fri, 6 Sat).
3. Night: count minutes `t` in `[st, en)` where `md = t % 1440` and `md >= 1320 || md < 360`. `night = count >= 120`. Break ignored here.
4. `T = Math.round((night ? settings.nightDayHours : settings.dayHours) * 60)`.
5. Break = the **first** `breakMinutes` of the shift. Iterate `t` from `st + breakMinutes` to `en - 1`, paid counter `k` from 0:
   - `w = (wd0 + Math.floor(t/1440)) % 7`, `md = t % 1440`
   - `shab = shift.holiday || (w===5 && md >= shabbatStartHour*60) || (w===6 && md < shabbatEndHour*60)`
   - `tier = k < T ? 0 : k < T+120 ? 1 : 2`
   - bucket = `shab ? ['shabbat150','shabbat175','shabbat200'][tier] : ['regular','ot125','ot150'][tier]`; increment; `k++`
6. `paidMinutes = k`.

### `shiftPay(shift, settings)` → number
`pct = payType==='monthly' ? MONTHLY_EXTRA_PCT : HOURLY_PCT`, `rate = hourlyRate(settings)`.
`round2(Σ_b minutes_b * rate * pct[b] / 6000)`.

### `incomeTaxBeforeCredits(taxable)` → `round2(Σ over brackets of (min(taxable, upTo) - prevUpTo) * rate)` for brackets where `taxable > prevUpTo`.

### `grossToNet({ gross, pensionBase, settings, deductions=0 })` — each field round2'ed, in this order:
```
taxBeforeCredits  = incomeTaxBeforeCredits(gross)
creditPointsValue = round2(settings.creditPoints * 242)
pension           = round2(pensionBase * settings.pensionPct / 100)
pensionCredit     = round2(0.35 * min(pension, 0.07 * min(pensionBase, 9700)))
incomeTax         = round2(max(0, taxBeforeCredits - creditPointsValue - pensionCredit))
c = min(gross, 51910); lo = min(c, 7703); hi = c - lo
nationalInsurance = round2(lo*0.0104 + hi*0.07)
healthTax         = round2(lo*0.0323 + hi*0.0517)
hishtalmut        = settings.hishtalmutEnabled ? round2(pensionBase * settings.hishtalmutPct / 100) : 0
deductions        = round2(deductions)
net = round2(gross - incomeTax - nationalInsurance - healthTax - pension - hishtalmut - deductions)
```
Returns `{ gross, taxBeforeCredits, creditPointsValue, pensionCredit, incomeTax, nationalInsurance, healthTax, pension, hishtalmut, deductions, net }`.

### `calcMonth(shifts, settings, extras)`
- `extras` may be `undefined`. `travel = extras?.travel ?? settings.travelMonthly` (explicit 0 stays 0). `additions = extras?.additions ?? 0`, `deductions = extras?.deductions ?? 0`.
- `minutes`: sum of each bucket across shifts. `totalPaidMinutes`: sum of `paidMinutes`.
- `pay[b] = round2(minutes[b] * rate * pct[b] / 6000)` (rounded on month totals per bucket).
- `baseSalary = monthly ? settings.monthlySalary : 0`; `workPay = round2(baseSalary + Σ pay)`; `gross = round2(workPay + travel + additions)`.
- `pensionBase = monthly ? settings.monthlySalary : round2(totalPaidMinutes * settings.hourlyWage / 60)`.
- Returns `{ hourlyRate: round2(rate), minutes, pay, totalPaidMinutes, baseSalary, workPay, travel, additions, ...grossToNet({gross, pensionBase, settings, deductions}), pensionBase }`.

---

## 4. REST API and SQLite

`server.js` exports `createApp({ dbPath, password }) → http.Server` (does not listen, does not read env). Opens `new DatabaseSync(dbPath)`, runs schema, `server.on('close', () => db.close())`.

Main block only when `import.meta.url === pathToFileURL(process.argv[1]).href`: read `PORT` (3000), `DB_PATH` (`./data/app.db`), `APP_PASSWORD` (missing → log error, `process.exit(1)`); `mkdirSync(dirname(DB_PATH), {recursive:true})`; listen; `SIGTERM`/`SIGINT` → `process.exit(0)`.

**Schema:**
```sql
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0, holiday INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS shifts_date ON shifts(date);
CREATE TABLE IF NOT EXISTS month_extras (month TEXT PRIMARY KEY, travel REAL, additions REAL NOT NULL DEFAULT 0, deductions REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
```
Bind `holiday ? 1 : 0`. Row → `{id, date, start: start_time, end: end_time, breakMinutes: break_minutes, holiday: !!holiday}`. Wrap `lastInsertRowid` in `Number()`.

**Common rules:**
- JSON responses; errors `{ "error": "<message>" }`; 204 has no body.
- POST/PUT need `Content-Type` starting `application/json` else **415**.
- Body limit 10,000 bytes (**413**). Invalid JSON / not a plain object → **400**.
- All `/api/*` except `POST /api/login` need a valid `sid` cookie (session row with `expires > Date.now()`), else **401** `{error:"unauthorized"}`.
- Unknown path/method → **404** `{error:"not found"}`. Exceptions → **500** `{error:"server error"}` + `console.error`.
- Every response: `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'self'`. **No inline `<script>`, no `style=` attributes, no `on*=` attributes anywhere.**

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| POST | /api/login | `{password}` | **204**; session token `randomBytes(32).toString('hex')`, expires now+90 days; delete expired sessions; cookie `sid=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=7776000` (+ `; Secure` if `x-forwarded-proto === 'https'`) | wrong → wait 500 ms, **401**. Compare `timingSafeEqual(sha256(input), sha256(password))`; non-string = wrong |
| POST | /api/logout | `{}` | **204**; delete session; `sid=; Max-Age=0; Path=/` | 401 |
| GET | /api/settings | | **200** `{...DEFAULT_SETTINGS, ...JSON.parse(row.json)}` | 401 |
| PUT | /api/settings | full settings | **200** saved clean object (known keys only), upsert id=1 | 400 `{error:"invalid settings.<key>"}` |
| GET | /api/month/:ym | | **200** `{ shifts:[...], extras:{month, travel, additions, deductions} }` (`WHERE date LIKE ym+'-%' ORDER BY date, start_time`; no row → `{month, travel:null, additions:0, deductions:0}`) | 400 bad ym |
| PUT | /api/month/:ym/extras | `{travel:number\|null, additions, deductions}` | **200** saved extras (upsert) | 400 |
| GET | /api/shifts/:id | | **200** shift | 404 |
| POST | /api/shifts | shift | **201** shift with id | 400 |
| PUT | /api/shifts/:id | shift | **200** updated | 400, 404 |
| DELETE | /api/shifts/:id | | **204** | 404 |

**Validation:**
- `ym`: `/^\d{4}-(0[1-9]|1[0-2])$/`
- Shift: `date` matches `/^\d{4}-\d{2}-\d{2}$/` and round-trips through `Date.UTC` (rejects 2026-02-30); `start`,`end` match `/^([01]\d|2[0-3]):[0-5]\d$/` and `start !== end`; `breakMinutes` optional (0), `Number.isInteger`, `0 <= b < duration`; `holiday` optional (false), `typeof boolean`. Extra keys ignored. Errors `"invalid shift.<key>"`.
- Settings: all DEFAULT_SETTINGS keys required; numbers `typeof number` and finite. `payType` hourly|monthly; `hourlyWage` 0..10000; `monthlySalary` 0..1000000; `monthlyDivisor` 1..400; `creditPoints` 0..20; `pensionPct` 0..20; `hishtalmutEnabled` boolean; `hishtalmutPct` 0..20; `dayHours` 1..24; `nightDayHours` 1..24; `shabbatStartHour`,`shabbatEndHour` integers 0..23; `travelMonthly` 0..100000.
- Extras: `travel` null or number 0..1000000; `additions`,`deductions` numbers 0..1000000.

**Static files**: GET only from `public/`. `/` → `index.html`. Decode path, `path.resolve(publicDir, '.' + pathname)`, 404 unless it starts with `publicDir + path.sep`. Types: `.html` `text/html; charset=utf-8`, `.js` `text/javascript; charset=utf-8`, `.css` `text/css; charset=utf-8`, `.svg` `image/svg+xml`. `Cache-Control: no-cache`.

---

## 5. Frontend

- **`index.html`**: `<html lang="he" dir="rtl">`; `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`; `<meta name="apple-mobile-web-app-capable" content="yes">`; `<link rel="stylesheet" href="/style.css">`; `<main id="app"></main>`; `<script type="module" src="/app.js"></script>`.
- **`app.js`**: one file, hash router, renders via `#app.innerHTML`, listeners via `addEventListener`, interpolated values pass through `esc()`. Imports `calcMonth, splitShift, shiftPay, DEFAULT_SETTINGS, BUCKETS, HOURLY_PCT` from `./calc.js`.
  - `api(method, path, body)`: JSON, `Content-Type: application/json` on POST/PUT. 401 → `renderLogin()` and throw. Other non-OK → throw Error with `error`.
  - Settings loaded once after login, reloaded after save.
  - Routes: `#/` → `#/month/<current YYYY-MM>`; `#/month/YYYY-MM`; `#/shift/new/YYYY-MM-DD`; `#/shift/<id>`; `#/settings`.
- **Login**: password input (`autocomplete=current-password`), button "כניסה", error "סיסמה שגויה", success re-runs router.
- **Month view**:
  - Header: `‹` prev month (right side, RTL), title via `Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric'})`, `›`, gear link to settings.
  - Shift rows: weekday `['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ש׳'][getUTCDay]` + `DD.MM`; `start–end`; `(paidMinutes/60).toFixed(2)` + "ש׳"; `shiftPay` as money; badges "לילה" (night), "שבת/חג" (any shabbat bucket > 0), "חג" (holiday). Tap → edit. Floating "+ משמרת" → `#/shift/new/<today if current month else YYYY-MM-01>`.
  - Summary card: per non-zero bucket: label, hours, pay. Labels: regular "100% רגיל", ot125 "125% נוספות", ot150 "150% נוספות", shabbat150 "150% שבת/חג", shabbat175 "175% שבת נוספות", shabbat200 "200% שבת נוספות". Then "שכר בסיס" (monthly only), "נסיעות", "תוספות", **"ברוטו"**, "מס הכנסה" (sub-line "זיכוי נקודות", "זיכוי פנסיה"), "ביטוח לאומי", "מס בריאות", "פנסיה (עובד)", "קרן השתלמות" (if enabled), "ניכויים נוספים", **"נטו"** large.
  - Extras form: travel (placeholder = settings default; empty sends `null`), additions, deductions, "שמור" → PUT extras, re-render.
- **Shift form**: "תאריך" (date), "התחלה"/"סיום" (time), "הפסקה (דקות)" (number, min 0, step 1), checkbox "חג (תעריף שבת)". Live preview on `input`: paid hours, night badge, "חוצה חצות" when end ≤ start, bucket breakdown, `shiftPay`. Buttons "שמור" (POST/PUT then `#/month/<ym>`), "מחק" (edit only, `confirm('למחוק את המשמרת?')`), "ביטול". Server errors inline.
- **Settings**: radios "שעתי"/"חודשי" toggling "שכר לשעה" vs "שכר חודשי" + "מחלק שעות (182)" (hidden fields keep values and are sent). Fields: "נקודות זיכוי" (step 0.25), "פנסיה עובד %", "קרן השתלמות" checkbox + "%", "אורך יום עבודה (שעות) — 8.6 בשבוע 5 ימים, 8 בשבוע 6 ימים", "יום במשמרת לילה (שעות)", "תחילת שבת (שעה בשישי)", "סוף שבת (שעה בשבת)", "נסיעות חודשיות (ברירת מחדל)". Send Numbers. Show "נשמר".
- **`style.css`**: CSS variables + `prefers-color-scheme: dark`; font `system-ui, -apple-system, "Segoe UI", Arial, sans-serif`; body `max-width: 480px; margin: 0 auto`; inputs `font-size: 16px`; buttons/rows ≥ 44px; `input[type=time], input[type=number], input[type=date], .num { direction: ltr; text-align: right; }`; FAB `position: fixed; bottom: calc(16px + env(safe-area-inset-bottom)); inset-inline-start: 16px`; logical properties only.

---

## 6. Docker and README

**Dockerfile:**
```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/app.db
VOLUME /data
EXPOSE 3000
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
```

**docker-compose.yml:**
```yaml
services:
  app:
    build: .
    ports: ["3000:3000"]
    environment:
      APP_PASSWORD: ${APP_PASSWORD:?set APP_PASSWORD in .env}
    volumes: ["./data:/data"]
    restart: unless-stopped
```

**README.md**: (1) local run — PowerShell `$env:APP_PASSWORD='secret'; npm start`, bash `APP_PASSWORD=secret npm start`, open http://localhost:3000; (2) `npm test`; (3) Docker — copy `.env.example` → `.env`, set password, `docker compose up -d --build`; data in host folder `./data` mounted at `/data`; migrate existing volumes and back up the stopped app as described in README.md; (4) phone — LAN `http://<pc-ip>:3000`; internet only over HTTPS via reverse proxy or `tailscale serve --bg 3000` (cookie gets `Secure` when proxy sends `X-Forwarded-Proto: https`); (5) yearly update — edit `TAX` in `public/calc.js` and expected numbers in `test/calc.test.js`; (6) rules and simplifications from §2 and §9.

---

## 7. Test spec

`node:test` + `node:assert/strict`, exact `assert.equal` / `assert.deepEqual`.

Fixture: `const S = { ...DEFAULT_SETTINGS, hourlyWage: 50 }` (dayHours 8.6 → T 516; nightDayHours 7 → T 420; Shabbat Fri 16:00–Sat 20:00).
Calendar: 2026-10-19 Mon, 10-20 Tue, 10-21 Wed, 10-23 Fri, 10-24 Sat.

### 7.1 `test/calc.test.js`

**round2:** `round2(1.005) === 1.01`, `round2(2.675) === 2.68`, `round2(240.9012) === 240.9`, `round2(0) === 0`.

**incomeTaxBeforeCredits:**

| input | expected |
|---|---|
| 0 | 0 |
| 7010 | 701 |
| 10060 | 1128 |
| 19000 | 2916 |
| 25100 | 4807 |
| 46690 | 12363.5 |
| 60130 | 18680.3 |
| 70000 | 23615.3 |

**splitShift** — full `deepEqual` of `{totalMinutes, paidMinutes, night, buckets:{regular,ot125,ot150,shabbat150,shabbat175,shabbat200}}` (unlisted buckets 0). Pay = `shiftPay(shift, S)`.

| # | shift | total / paid / night | buckets | shiftPay |
|---|---|---|---|---|
| A | 2026-10-19 08:00–18:00 | 600/600/false | regular 516, ot125 84 | 517.5 |
| A2 | 2026-10-19 07:00–19:00 | 720/720/false | regular 516, ot125 120, ot150 84 | 660 |
| B | 2026-10-20 20:00–06:00 | 600/600/true | regular 420, ot125 120, ot150 60 | 550 |
| B2 | 2026-10-20 16:00–00:30 | 510/510/true | regular 420, ot125 90 | 443.75 |
| B3 | 2026-10-20 15:00–23:30 | 510/510/false | regular 510 | 425 |
| B4 | 2026-10-20 16:00–00:00 | 480/480/true | regular 420, ot125 60 | 412.5 |
| B5 | 2026-10-20 16:00–23:59 | 479/479/false | regular 479 | 399.17 |
| C | 2026-10-23 14:00–23:00 (Fri) | 540/540/false | regular 120, shabbat150 396, shabbat175 24 | 630 |
| C2 | 2026-10-24 18:00–22:00 (Sat) | 240/240/false | shabbat150 120, regular 120 | 250 |
| C3 | 2026-10-23 22:00–08:00 (Fri night) | 600/600/true | shabbat150 420, shabbat175 120, shabbat200 60 | 800 |
| D | 2026-10-21 08:00–17:00 holiday:true | 540/540/false | shabbat150 516, shabbat175 24 | 680 |
| E | 2026-10-19 08:00–18:00 breakMinutes 30 | 600/570/false | regular 516, ot125 54 | 486.25 |
| E2 | 2026-10-23 14:00–23:00 breakMinutes 60 | 540/480/false | regular 60, shabbat150 420 | 575 |

Setting sensitivity: A with `{...S, dayHours: 8}` → regular 480, ot125 120. C with `{...S, shabbatStartHour: 18}` → regular 240, shabbat150 276, shabbat175 24.

**grossToNet** (`settings = DEFAULT_SETTINGS`, `pensionBase = gross`, no deductions):

| gross | taxBefore | creditPts | pension | pensionCredit | incomeTax | NI | health | net |
|---|---|---|---|---|---|---|---|---|
| 5000 | 500 | 544.5 | 300 | 105 | 0 | 52 | 161.5 | 4486.5 |
| 10000 | 1119.6 | 544.5 | 600 | 210 | 365.1 | 240.9 | 367.56 | 8426.44 |
| 15000 | 2116 | 544.5 | 900 | 237.65 | 1333.85 | 590.9 | 626.06 | 11549.19 |
| 25000 | 4776 | 544.5 | 1500 | 237.65 | 3993.85 | 1290.9 | 1143.06 | 17072.19 |
| 60000 | 18619.2 | 544.5 | 3600 | 237.65 | 17837.05 | 3174.6 | 2534.31 | 32854.04 |
| 70000 | 23615.3 | 544.5 | 4200 | 237.65 | 22833.15 | 3174.6 | 2534.31 | 37257.94 |

`hishtalmut = 0`, `deductions = 0` in every row. Extra: gross 10000 with `{...DEFAULT_SETTINGS, creditPoints: 0}` → incomeTax 909.6, net 7881.94.

**calcMonth hourly** — shifts [A, B, C], settings S, extras undefined; `deepEqual` whole object:
```
hourlyRate 50, minutes {regular:1056, ot125:204, ot150:60, shabbat150:396, shabbat175:24, shabbat200:0},
pay {regular:880, ot125:212.5, ot150:75, shabbat150:495, shabbat175:35, shabbat200:0},
totalPaidMinutes 1740, baseSalary 0, workPay 1697.5, travel 0, additions 0, gross 1697.5,
pensionBase 1450, taxBeforeCredits 169.75, creditPointsValue 544.5,
pension 87, pensionCredit 30.45, incomeTax 0,
nationalInsurance 17.65, healthTax 54.83, hishtalmut 0, deductions 0, net 1538.02
```

**calcMonth monthly** — shifts [A, C], settings `{...S, payType:'monthly', monthlySalary:9100, monthlyDivisor:182, hishtalmutEnabled:true, hishtalmutPct:2.5}`, extras `{travel:312.5, additions:0, deductions:100}`:
```
hourlyRate 50, minutes {regular:636, ot125:84, ot150:0, shabbat150:396, shabbat175:24, shabbat200:0},
pay {regular:0, ot125:87.5, ot150:0, shabbat150:165, shabbat175:35, shabbat200:0},
totalPaidMinutes 1140, baseSalary 9100, workPay 9387.5, travel 312.5, additions 0, gross 9700,
pensionBase 9100, taxBeforeCredits 1077.6, creditPointsValue 544.5,
pension 546, pensionCredit 191.1, incomeTax 342,
nationalInsurance 219.9, healthTax 352.05, hishtalmut 227.5, deductions 100, net 7912.55
```
Also `shiftPay(C, monthlySettings) === 200`.

**Travel default:** `calcMonth([], {...S, travelMonthly: 200}, undefined).travel === 200`; extras `{travel: 0, additions: 0, deductions: 0}` → 0; `{travel: null, additions:0, deductions:0}` → 200.

### 7.2 `test/api.test.js`

Setup (`before`): `dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shift-'))`; `server = createApp({ dbPath: path.join(dir, 'test.db'), password: 'test-pass' })`; `await new Promise(r => server.listen(0, '127.0.0.1', r))`; `base = 'http://127.0.0.1:' + server.address().port`.
Teardown (`after`): `server.closeAllConnections(); await new Promise(r => server.close(r)); fs.rmSync(dir, {recursive:true, force:true})`.
Helper `req(method, path, {body, cookie, contentType='application/json'})` with `fetch`; JSON string body when given; `Cookie` header from `cookie`.
Cookie: `res.headers.getSetCookie()[0].split(';')[0]`.

Cases in order, sharing the cookie:
1. `GET /api/settings` no cookie → 401, string `error`.
2. `POST /api/login {password:'wrong'}` → 401.
3. `POST /api/login {password:'test-pass'}` → 204; set-cookie contains `sid=`, `HttpOnly`, `SameSite=Lax`, `Path=/`.
4. `GET /api/settings` → 200, deepEqual `DEFAULT_SETTINGS`.
5. `PUT /api/settings {...D, payType:'monthly', creditPoints:2.75}` → 200 same object; later GET same.
6. `PUT /api/settings` → 400 for: `{...D, creditPoints:'2'}`; `{...D, payType:'weekly'}`; D without `pensionPct`; `{...D, shabbatStartHour: 16.5}`; `{...D, hishtalmutEnabled: 'yes'}`.
7. `POST /api/shifts {date:'2026-10-19', start:'08:00', end:'18:00'}` → 201, body `{id:<integer>, date:'2026-10-19', start:'08:00', end:'18:00', breakMinutes:0, holiday:false}`.
8. `POST /api/shifts {date:'2026-11-01', start:'09:00', end:'17:00', breakMinutes:30, holiday:true}` → 201.
9. `GET /api/month/2026-10` → 200, `shifts.length === 1`, extras deepEqual `{month:'2026-10', travel:null, additions:0, deductions:0}`.
10. `GET /api/shifts/<id from 7>` → 200 same object.
11. `PUT /api/shifts/<id> {date:'2026-10-20', start:'20:00', end:'06:00', breakMinutes:15}` → 200 updated; month GET shows `2026-10-20`.
12. `PUT /api/shifts/999999` valid body → 404; `GET /api/shifts/999999` → 404.
13. `POST /api/shifts` → 400 for: date `'2026-02-30'`; date `'26-10-01'`; start `'24:00'`; end `'ab'`; start=end=`'08:00'`; breakMinutes `-1`; `1.5`; `600` on 08:00–18:00; holiday `'yes'`.
14. `POST /api/shifts` with `contentType:'text/plain'` → 415; body `'{bad json'` with JSON type → 400; body > 10,000 bytes → 413.
15. `PUT /api/month/2026-10/extras {travel:312.5, additions:0, deductions:100}` → 200, month GET shows it; `{travel:null, additions:0, deductions:0}` → 200; `{travel:-1, ...}` → 400; `GET /api/month/2026-13` → 400.
16. `DELETE /api/shifts/<id>` → 204, again → 404.
17. `GET /api/nope` with cookie → 404.
18. Static (no cookie): `GET /` → 200 `text/html`; `GET /calc.js` → 200 contains `javascript`; `GET /%2e%2e/server.js` → 404; `GET /missing.css` → 404.
19. `POST /api/logout {}` → 204; then `GET /api/settings` with old cookie → 401.

---

## 8. Implementation tasks (in order)

1. **Scaffold**: `package.json`, `.gitignore`, `.dockerignore`, `.env.example` per §1.
2. **Tests (tester agent)**: `test/calc.test.js`, `test/api.test.js` from §7, importing `../public/calc.js` and `../server.js`.
3. **`public/calc.js`**: §3 exactly. No imports, no DOM. Done: `node --test test/calc.test.js` passes.
4. **`server.js`**: §4. Validators `validShift(body)`, `validSettings(body)` return `[error, cleanObject]`. Imports `DEFAULT_SETTINGS` from `./public/calc.js`. Done: `npm test` passes on Windows.
5. **Frontend**: `public/index.html`, `public/app.js`, `public/style.css` per §5.
6. **Docker + README** per §6.

---

## 9. Shortcuts — leave as code comments (`shortcut: <limit>, <when to upgrade>`)

- Overtime per shift, not per calendar day; no weekly-42 h overtime.
- Holidays are a manual flag; no Jewish-holiday calendar.
- Wall-clock minutes: a shift spanning a DST change is off by 1 hour.
- Break taken from the start of the shift.
- Shabbat overtime additive (175/200%), not multiplicative (187.5/225%).
- Tax is monthly withholding only: no annual reconciliation, תיאום מס, section-47, locality benefits.
- Pension credit simplified: 35% × min(deposit, 7% × min(base, 9,700)).
