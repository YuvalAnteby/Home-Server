import {
  calcMonth, splitShift, shiftPay, dayExtras, isReserve, DEFAULT_SETTINGS, BUCKETS, HOURLY_PCT,
} from './calc.js';

// Every value put into innerHTML goes through esc(). Pay math lives in calc.js only.

const app = document.getElementById('app');
const MONEY = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' });
const MONTH_TITLE = new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const WEEKDAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const BUCKET_NAMES = {
  regular: 'רגיל', ot125: 'נוספות', ot150: 'נוספות', shabbat150: 'שבת/חג',
  shabbat175: 'שבת נוספות', shabbat200: 'שבת נוספות',
};
const SHABBAT_BUCKETS = ['shabbat150', 'shabbat175', 'shabbat200'];
const INT_SETTINGS = ['shabbatStartHour', 'shabbatEndHour', 'breakMinutes'];
const DAY_MONEY = ['travel', 'additions', 'deductions'];
const FIELD_LABELS = {
  payType: 'סוג שכר', hourlyWage: 'שכר לשעה', monthlySalary: 'שכר חודשי',
  monthlyDivisor: 'מחלק שעות', creditPoints: 'נקודות זיכוי', pensionPct: 'פנסיה',
  hishtalmutEnabled: 'קרן השתלמות', hishtalmutPct: 'קרן השתלמות (%)',
  dayHours: 'אורך יום עבודה', nightDayHours: 'יום במשמרת לילה',
  shabbatStartHour: 'תחילת שבת', shabbatEndHour: 'סוף שבת', travelMonthly: 'נסיעות חודשיות',
  travelMode: 'חישוב נסיעות', travelPerDay: 'נסיעות ליום', additionsPerDay: 'תוספות ליום',
  deductionsPerDay: 'ניכויים ליום', reserveDayPay: 'תשלום ליום מילואים',
  date: 'תאריך', kind: 'סוג יום', start: 'שעת התחלה', end: 'שעת סיום', breakMinutes: 'הפסקה',
  holiday: 'חג', travel: 'נסיעות', additions: 'תוספות', deductions: 'ניכויים',
};
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Lucide icons (ISC license), inlined: the CSP allows no external hosts.
const ICONS = {
  next: '<path d="m15 18-6-6 6-6"/>',
  prev: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

let settings = null; // cached GET /api/settings, reloaded after a save

// ---------- helpers ----------

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
const pad = (n) => String(n).padStart(2, '0');
const fmtMoney = (n) => MONEY.format(n || 0);
const fmtHours = (minutes) => `${(minutes / 60).toFixed(2)} ש׳`;
const payText = (pay, s) => (s.payType === 'monthly' && pay === 0 ? 'בתוך השכר' : fmtMoney(pay));

// '' -> null; otherwise a Number (may be NaN, callers check)
function parseNum(raw) {
  const t = String(raw ?? '').trim();
  return t === '' ? null : Number(t);
}

function setMsg(el, text) {
  el.textContent = text;
  el.hidden = !text;
}

// Server codes like "invalid shift.breakMinutes" become Hebrew; other messages pass through.
function friendly(msg) {
  const m = /^invalid \w+\.(\w+)$/.exec(msg);
  return m ? `ערך לא תקין: ${FIELD_LABELS[m[1]] || m[1]}` : msg;
}

const currentYm = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const todayStr = () => `${currentYm()}-${pad(new Date().getDate())}`;

function addMonths(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

function addDays(date, delta) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function weekday(date) {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function bucketLabel(bucket, s) {
  if (s.payType === 'monthly' && bucket === 'shabbat150') return '50% תוספת שבת/חג';
  return `${HOURLY_PCT[bucket]}% ${BUCKET_NAMES[bucket]}`;
}

function row(label, value, sub = '', cls = '') {
  return `
    <div class="row ${esc(cls)}">
      <div class="row-label"><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
      <span class="row-value">${esc(value)}</span>
    </div>`;
}

// Collapsible section; `body` is already-escaped HTML.
function disclosure(title, body, { open = false, cls = '' } = {}) {
  return `
    <details class="disclosure ${esc(cls)}"${open ? ' open' : ''}>
      <summary><span>${esc(title)}</span>${icon('down')}</summary>
      <div class="disclosure-body">${body}</div>
    </details>`;
}

// `end` is already-escaped HTML placed at the end of the bar.
function topbar(title, back, end = '') {
  return `
    <header class="topbar">
      <a class="icon-btn" href="${esc(back)}" aria-label="חזרה">${icon('prev')}</a>
      <h1>${esc(title)}</h1>
      ${end}
    </header>`;
}

// Show/hide every [data-show="field=value"] element by the form's current value of field.
function syncShow(form) {
  form.querySelectorAll('[data-show]').forEach((el) => {
    const [k, v] = el.dataset.show.split('=');
    el.hidden = form.elements[k].value !== v;
  });
}

function moneyInput(name, value, placeholder = '') {
  return `<input class="num" type="number" name="${esc(name)}" min="0" step="0.01" inputmode="decimal"
    placeholder="${esc(placeholder)}" value="${esc(value ?? '')}">`;
}

// ---------- api ----------

async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (res.status === 401 && path !== '/api/login') {
    settings = null;
    renderLogin();
    const err = new Error('unauthorized');
    err.auth = true;
    throw err;
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function ensureSettings() {
  if (!settings) settings = await api('GET', '/api/settings');
  return settings;
}

// Disables the submit button while `fn` runs, so a slow save can't be sent twice.
async function busy(button, fn) {
  button.disabled = true;
  try { return await fn(); } finally { button.disabled = false; }
}

// ---------- router ----------

function go(hash) {
  location.hash = hash;
}

async function route() {
  const [a, b, c] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (a === 'month' && YM_RE.test(b)) return await view('month', () => monthView(b));
    if (a === 'shift' && b === 'new' && DATE_RE.test(c)) return await view('form', () => shiftView({ date: c }));
    if (a === 'shift' && /^\d+$/.test(b)) return await view('form', () => shiftView({ id: b }));
    if (a === 'settings') return await view('settings', settingsView);
    return go(`#/month/${currentYm()}`);
  } catch (err) {
    if (!err.auth) showError(err);
  }
}

async function view(name, render) {
  await render();
  app.dataset.view = name; // CSS picks the page width per view
  window.scrollTo(0, 0);
}

function showError(err) {
  app.dataset.view = 'form';
  app.innerHTML = `
    <section class="card stack">
      <p class="error">${esc(err.status === 404 ? 'לא נמצא' : 'אירעה שגיאה')}</p>
      <p class="muted">${esc(err.message)}</p>
      <a class="btn block" href="#/">חזרה</a>
    </section>`;
}

// ---------- login ----------

function renderLogin() {
  app.dataset.view = 'login';
  app.innerHTML = `
    <section class="card login">
      <h1 class="brand">שכרון</h1>
      <p class="muted">משמרות ושכר</p>
      <form id="login-form" class="stack" novalidate>
        <label>סיסמה
          <input type="password" name="password" autocomplete="current-password" required autofocus>
        </label>
        <p id="login-error" class="error" role="alert" hidden></p>
        <button class="btn primary block" type="submit">כניסה</button>
      </form>
    </section>`;
  const form = document.getElementById('login-form');
  const errEl = document.getElementById('login-error');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setMsg(errEl, '');
    try {
      await busy(form.querySelector('button'), () => api('POST', '/api/login', { password: form.elements.password.value }));
    } catch (err) {
      setMsg(errEl, err.status === 401 ? 'סיסמה שגויה' : friendly(err.message));
      return;
    }
    route();
  });
}

// ---------- month view ----------

function shiftItem(shift, s) {
  const day = `
    <span class="day">
      <span class="wd">${esc(weekday(shift.date))}</span>
      <span class="dm">${esc(`${shift.date.slice(8)}.${shift.date.slice(5, 7)}`)}</span>
    </span>`;
  if (isReserve(shift)) {
    return `
      <li>
        <a class="shift-link reserve" href="#/shift/${esc(shift.id)}">
          ${day}
          <span class="shift-main"><span class="times">יום מילואים</span></span>
          <span class="shift-pay">${esc(fmtMoney(s.reserveDayPay))}</span>
        </a>
      </li>`;
  }
  const split = splitShift(shift, s);
  const pay = shiftPay(shift, s);
  const badges = [];
  if (split.night) badges.push('לילה');
  if (shift.holiday) badges.push('חג');
  else if (SHABBAT_BUCKETS.some((b) => split.buckets[b] > 0)) badges.push('שבת');
  if (DAY_MONEY.some((k) => shift[k] !== null && shift[k] !== undefined)) badges.push('מותאם');
  return `
    <li>
      <a class="shift-link" href="#/shift/${esc(shift.id)}">
        ${day}
        <span class="shift-main">
          <span class="times" dir="ltr">${esc(`${shift.start}–${shift.end}`)}</span>
          <span class="meta">${esc(fmtHours(split.paidMinutes))}${badges.map((b) => ` <span class="badge">${esc(b)}</span>`).join('')}</span>
        </span>
        <span class="shift-pay">${esc(payText(pay, s))}</span>
      </a>
    </li>`;
}

function summaryHtml(r, s) {
  const grossRows = [];
  if (s.payType === 'monthly') grossRows.push(row('שכר בסיס', fmtMoney(r.baseSalary)));
  for (const b of BUCKETS) {
    if (!r.minutes[b]) continue;
    grossRows.push(row(bucketLabel(b, s), payText(r.pay[b], s), fmtHours(r.minutes[b])));
  }
  if (r.reserveDays) grossRows.push(row('מילואים', fmtMoney(r.reservePay), `${r.reserveDays} ימים × ${fmtMoney(s.reserveDayPay)}`));
  if (r.travel) grossRows.push(row('נסיעות', fmtMoney(r.travel), s.travelMode === 'daily' ? `לפי יום · ${r.workDays} ימים` : 'חודשי'));
  if (r.additions) grossRows.push(row('תוספות', fmtMoney(r.additions)));
  grossRows.push(row('ברוטו', fmtMoney(r.gross), '', 'total'));

  const dedRows = [
    row('מס הכנסה', fmtMoney(r.incomeTax), `זיכוי נקודות ${fmtMoney(r.creditPointsValue)} · זיכוי פנסיה ${fmtMoney(r.pensionCredit)}`),
    row('ביטוח לאומי', fmtMoney(r.nationalInsurance)),
    row('מס בריאות', fmtMoney(r.healthTax)),
    row('פנסיה (עובד)', fmtMoney(r.pension), `${s.pensionPct}%`),
  ];
  if (s.hishtalmutEnabled) dedRows.push(row('קרן השתלמות', fmtMoney(r.hishtalmut), `${s.hishtalmutPct}%`));
  if (r.deductions) dedRows.push(row('ניכויים נוספים', fmtMoney(r.deductions)));
  const totalDed = r.gross - r.net;
  dedRows.push(row('סה״כ ניכויים', fmtMoney(totalDed), '', 'total'));

  const facts = [`${r.workDays} משמרות`, fmtHours(r.totalPaidMinutes)];
  if (r.reserveDays) facts.push(`${r.reserveDays} ימי מילואים`);
  return `
    <div class="totals">
      <div class="stat"><span>ברוטו</span><strong>${esc(fmtMoney(r.gross))}</strong></div>
      <div class="stat net"><span>נטו משוער</span><strong>${esc(fmtMoney(r.net))}</strong></div>
    </div>
    <p class="facts">${esc(facts.join(' · '))}</p>
    ${disclosure('פירוט ברוטו', `<div class="rows">${grossRows.join('')}</div>`)}
    ${disclosure('מסים וניכויים', `<div class="rows">${dedRows.join('')}</div>`)}`;
}

function extrasForm(ex, s) {
  const val = (v) => (v ? String(v) : '');
  return `
    <form id="extras-form" class="stack" novalidate>
      ${s.travelMode === 'monthly' ? `
      <label>נסיעות לחודש (₪)
        ${moneyInput('travel', ex.travel, s.travelMonthly)}
        <small>ריק = ברירת המחדל מההגדרות (${esc(fmtMoney(s.travelMonthly))})</small>
      </label>` : ''}
      <label>תוספת חד־פעמית (₪)
        ${moneyInput('additions', val(ex.additions))}
      </label>
      <label>ניכוי חד־פעמי (₪)
        ${moneyInput('deductions', val(ex.deductions))}
      </label>
      <small>מתווסף לתוספות והניכויים של ימי העבודה.</small>
      <p id="extras-error" class="error" role="alert" hidden></p>
      <button class="btn primary block" type="submit">שמור</button>
    </form>`;
}

async function monthView(ym) {
  const [data] = await Promise.all([api('GET', `/api/month/${ym}`), ensureSettings()]);
  const s = settings;
  const ex = data.extras;
  const r = calcMonth(data.shifts, s, ex);
  const [y, m] = ym.split('-').map(Number);
  const title = MONTH_TITLE.format(new Date(Date.UTC(y, m - 1, 1)));
  const newDay = ym === currentYm() ? todayStr() : `${ym}-01`;
  const hasExtras = (s.travelMode === 'monthly' && ex.travel !== null) || ex.additions || ex.deductions;

  app.innerHTML = `
    <header class="topbar">
      <span class="app-name">שכרון</span>
      <a class="icon-btn" href="#/settings" aria-label="הגדרות">${icon('settings')}</a>
    </header>
    <nav class="month-nav" aria-label="בחירת חודש">
      <a class="icon-btn" href="#/month/${esc(addMonths(ym, -1))}" aria-label="חודש קודם">${icon('prev')}</a>
      <h1>${esc(title)}</h1>
      <a class="icon-btn" href="#/month/${esc(addMonths(ym, 1))}" aria-label="חודש הבא">${icon('next')}</a>
    </nav>
    <div class="month-layout">
      <aside class="month-side">
        <section class="card" aria-labelledby="sum-title">
          <h2 id="sum-title">סיכום החודש</h2>
          ${summaryHtml(r, s)}
        </section>
        <section class="card compact">
          ${disclosure('התאמות לחודש', extrasForm(ex, s), { open: !!hasExtras })}
        </section>
      </aside>
      <section class="month-main" aria-labelledby="list-title">
        <h2 id="list-title">ימי עבודה</h2>
        ${data.shifts.length
          ? `<ul class="shifts">${data.shifts.map((sh) => shiftItem(sh, s)).join('')}</ul>`
          : '<p class="card muted">אין משמרות בחודש הזה. אפשר להוסיף בכפתור „הוספה”.</p>'}
      </section>
    </div>
    <a class="fab" href="#/shift/new/${esc(newDay)}">${icon('plus')}<span>הוספה</span></a>`;

  const extrasEl = document.getElementById('extras-form');
  const errEl = document.getElementById('extras-error');
  extrasEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    setMsg(errEl, '');
    const f = extrasEl.elements;
    // null = use the monthly default; in daily-travel mode keep what is stored
    const travel = f.travel ? parseNum(f.travel.value) : ex.travel;
    const additions = parseNum(f.additions.value) ?? 0;
    const deductions = parseNum(f.deductions.value) ?? 0;
    try {
      if ((travel !== null && !Number.isFinite(travel)) || !Number.isFinite(additions) || !Number.isFinite(deductions)) {
        throw new Error('נא להזין סכומים תקינים');
      }
      await busy(extrasEl.querySelector('button'), () => api('PUT', `/api/month/${ym}/extras`, { travel, additions, deductions }));
      route();
    } catch (err) {
      if (!err.auth) setMsg(errEl, friendly(err.message));
    }
  });
}

// ---------- shift form ----------

function readShift(f) {
  const date = f.date.value;
  if (!DATE_RE.test(date)) throw new Error('נא לבחור תאריך');
  if (f.kind.value === 'reserve') return { date, kind: 'reserve' };
  const start = f.start.value;
  const end = f.end.value;
  const breakMinutes = parseNum(f.breakMinutes.value) ?? 0;
  if (!TIME_RE.test(start) || !TIME_RE.test(end)) throw new Error('נא להזין שעת התחלה ושעת סיום');
  if (start === end) throw new Error('שעת ההתחלה והסיום זהות');
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0) throw new Error('ההפסקה חייבת להיות מספר שלם של דקות');
  const money = {};
  for (const k of DAY_MONEY) {
    money[k] = parseNum(f[k].value); // null = settings default
    if (money[k] !== null && !(Number.isFinite(money[k]) && money[k] >= 0)) throw new Error(`ערך לא תקין: ${FIELD_LABELS[k]}`);
  }
  // shortcut: holiday is a manual flag, no Jewish-holiday calendar; upgrade if one is needed
  return { date, kind: 'shift', start, end, breakMinutes, holiday: f.holiday.checked, ...money };
}

async function shiftView({ id, date }) {
  const s = await ensureSettings();
  const shift = id ? await api('GET', `/api/shifts/${id}`) : null;
  const ym = (shift ? shift.date : date).slice(0, 7);
  const daily = s.travelMode === 'daily';
  const hasOverride = shift && DAY_MONEY.some((k) => shift[k] !== null);

  const dayFields = `
    <div class="stack">
      <label ${daily ? '' : 'hidden'}>נסיעות (₪)
        ${moneyInput('travel', shift?.travel, s.travelPerDay)}
      </label>
      <label>תוספות (₪)
        ${moneyInput('additions', shift?.additions, s.additionsPerDay)}
      </label>
      <label>ניכויים (₪)
        ${moneyInput('deductions', shift?.deductions, s.deductionsPerDay)}
      </label>
      <small>ריק = ברירת המחדל מההגדרות.</small>
    </div>`;

  app.innerHTML = `
    ${topbar(shift ? 'עריכת יום' : 'הוספת יום', `#/month/${ym}`)}
    <form id="shift-form" class="card stack" novalidate>
      <div class="segmented" role="radiogroup" aria-label="סוג יום">
        <label><input type="radio" name="kind" value="shift"> משמרת</label>
        <label><input type="radio" name="kind" value="reserve"> מילואים</label>
      </div>
      <label>תאריך
        <input type="date" name="date" required>
      </label>
      <div class="stack" data-show="kind=shift">
        <div class="grid2">
          <label>התחלה
            <input type="time" name="start" required>
          </label>
          <label>סיום
            <input type="time" name="end" required>
          </label>
        </div>
        <label>הפסקה (דקות)
          <input class="num" type="number" name="breakMinutes" min="0" step="1" inputmode="numeric">
        </label>
        <label class="check"><input type="checkbox" name="holiday"> חג (תעריף שבת)</label>
        ${disclosure('נסיעות, תוספות וניכויים ליום', dayFields, { open: hasOverride, cls: 'boxed' })}
      </div>
      <output id="preview" class="preview" aria-live="polite"></output>
      <p id="shift-error" class="error" role="alert" hidden></p>
      <p id="shift-saved" class="ok" role="status" hidden></p>
      ${shift ? '' : '<label class="check"><input type="checkbox" name="addMore"> שמור והוסף עוד</label>'}
      <div class="actions">
        <a class="btn" href="#/month/${esc(ym)}">ביטול</a>
        <button class="btn primary" type="submit">שמור</button>

      </div>
      ${shift ? `<button id="delete-shift" class="btn danger block" type="button">${icon('trash')}<span>מחק</span></button>` : ''}
    </form>`;

  const form = document.getElementById('shift-form');
  const f = form.elements;
  const errEl = document.getElementById('shift-error');
  f.kind.value = shift?.kind ?? 'shift';
  f.date.value = shift ? shift.date : date;
  if (shift && !isReserve(shift)) {
    f.start.value = shift.start;
    f.end.value = shift.end;
    f.breakMinutes.value = shift.breakMinutes;
    f.holiday.checked = shift.holiday;
  } else {
    f.breakMinutes.value = s.breakMinutes;
  }

  const updatePreview = () => {
    syncShow(form);
    const box = document.getElementById('preview');
    const hint = (text, cls = 'muted') => {
      box.className = 'preview hint';
      box.innerHTML = `${icon('info')}<span class="${cls}">${esc(text)}</span>`;
    };
    let sh;
    try {
      sh = readShift(f);
    } catch (err) {
      return hint(err.message);
    }
    box.className = 'preview';
    if (isReserve(sh)) {
      box.innerHTML = `
        <div class="preview-top">
          <span>יום מילואים</span>
          <span class="big">${esc(fmtMoney(s.reserveDayPay))}</span>
        </div>`;
      return;
    }
    const sp = splitShift(sh, s);
    if (sh.breakMinutes >= sp.totalMinutes) return hint('ההפסקה ארוכה מהמשמרת', 'error');
    const de = dayExtras(sh, s);
    const badges = [sp.night && 'לילה', sh.end <= sh.start && 'חוצה חצות'].filter(Boolean);
    const rows = BUCKETS.filter((b) => sp.buckets[b] > 0).map((b) => row(bucketLabel(b, s), fmtHours(sp.buckets[b])));
    if (de.travel) rows.push(row('נסיעות', fmtMoney(de.travel)));
    if (de.additions) rows.push(row('תוספות', fmtMoney(de.additions)));
    if (de.deductions) rows.push(row('ניכויים', `−${fmtMoney(de.deductions)}`));
    box.innerHTML = `
      <div class="preview-top">
        <span class="big">${esc(fmtHours(sp.paidMinutes))}</span>
        <span class="big">${esc(payText(shiftPay(sh, s), s))}</span>
      </div>
      ${badges.length ? `<div class="meta">${badges.map((b) => `<span class="badge">${esc(b)}</span>`).join('')}</div>` : ''}
      <div class="rows">${rows.join('')}</div>`;
  };
  const savedEl = document.getElementById('shift-saved');
  form.addEventListener('input', updatePreview);
  form.addEventListener('change', updatePreview);
  updatePreview();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setMsg(errEl, '');
    setMsg(savedEl, '');
    try {
      const body = readShift(f);
      await busy(form.querySelector('[type=submit]'), () => (shift
        ? api('PUT', `/api/shifts/${shift.id}`, body)
        : api('POST', '/api/shifts', body)));
      if (!f.addMore?.checked) return go(`#/month/${body.date.slice(0, 7)}`);
      // Stay on the form with the same kind and times, moved to the next day.
      f.date.value = addDays(body.date, 1);
      const back = `#/month/${f.date.value.slice(0, 7)}`;
      document.querySelectorAll('a[href^="#/month/"]').forEach((a) => a.setAttribute('href', back));
      updatePreview();
      setMsg(savedEl, `נשמר: ${isReserve(body) ? 'יום מילואים' : 'משמרת'} ${body.date.slice(8)}.${body.date.slice(5, 7)}`);
    } catch (err) {
      if (!err.auth) setMsg(errEl, friendly(err.message));
    }
  });

  document.getElementById('delete-shift')?.addEventListener('click', async () => {
    if (!confirm('למחוק את היום הזה?')) return;
    try {
      await api('DELETE', `/api/shifts/${shift.id}`);
      go(`#/month/${ym}`);
    } catch (err) {
      if (!err.auth) setMsg(errEl, friendly(err.message));
    }
  });
}

// ---------- settings ----------

function readSettings(f) {
  const out = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const def = DEFAULT_SETTINGS[key];
    if (typeof def === 'boolean') {
      out[key] = f[key].checked;
    } else if (typeof def === 'string') {
      out[key] = f[key].value;
    } else {
      const n = parseNum(f[key].value);
      if (n === null || !Number.isFinite(n) || (INT_SETTINGS.includes(key) && !Number.isInteger(n))) {
        throw new Error(`ערך לא תקין: ${FIELD_LABELS[key]}`);
      }
      out[key] = n;
    }
  }
  return out;
}

function numField(label, name, { step = '0.01', min = 0, max, int = false, hint = '', show = '' } = {}) {
  return `
    <label${show ? ` data-show="${esc(show)}"` : ''}>${esc(label)}
      <input class="num" type="number" name="${esc(name)}" min="${esc(min)}"${max !== undefined ? ` max="${esc(max)}"` : ''}
        step="${esc(int ? 1 : step)}" inputmode="${int ? 'numeric' : 'decimal'}">
      ${hint ? `<small>${esc(hint)}</small>` : ''}
    </label>`;
}

async function settingsView() {
  const s = await ensureSettings();
  app.innerHTML = `
    ${topbar('הגדרות', `#/month/${currentYm()}`,
      `<button id="logout" class="btn quiet" type="button">${icon('logout')}<span>יציאה</span></button>`)}
    <form id="settings-form" class="settings" novalidate>
      <div class="card"><fieldset>
        <legend>שכר</legend>
        <div class="segmented" role="radiogroup" aria-label="סוג שכר">
          <label><input type="radio" name="payType" value="hourly"> שעתי</label>
          <label><input type="radio" name="payType" value="monthly"> חודשי</label>
        </div>
        ${numField('שכר לשעה (₪)', 'hourlyWage', { show: 'payType=hourly' })}
        ${numField('שכר חודשי (₪)', 'monthlySalary', { step: 1, show: 'payType=monthly' })}
        ${numField('מחלק שעות חודשי', 'monthlyDivisor', { min: 1, int: true, hint: 'ברירת מחדל 182', show: 'payType=monthly' })}
        ${numField('תשלום ליום מילואים (₪)', 'reserveDayPay', { hint: 'מתווסף לברוטו על כל יום מילואים. בשכר חודשי שהמעסיק ממשיך לשלם, הזן 0.' })}
      </fieldset></div>
      <div class="card"><fieldset>
        <legend>ברירות מחדל ליום עבודה</legend>
        ${numField('הפסקה (דקות)', 'breakMinutes', { int: true, max: 1440, hint: 'ממולא אוטומטית במשמרת חדשה' })}
        <div class="field">
          <span class="field-label" id="travel-mode-label">חישוב נסיעות</span>
          <div class="segmented" role="radiogroup" aria-labelledby="travel-mode-label">
            <label><input type="radio" name="travelMode" value="monthly"> חודשי</label>
            <label><input type="radio" name="travelMode" value="daily"> לפי יום</label>
          </div>
        </div>
        ${numField('נסיעות לחודש (₪)', 'travelMonthly', { show: 'travelMode=monthly' })}
        ${numField('נסיעות ליום (₪)', 'travelPerDay', { show: 'travelMode=daily' })}
        ${numField('תוספות ליום (₪)', 'additionsPerDay')}
        ${numField('ניכויים ליום (₪)', 'deductionsPerDay')}
      </fieldset></div>
      <div class="card"><fieldset>
        <legend>שעות נוספות ושבת</legend>
        ${numField('אורך יום עבודה (שעות)', 'dayHours', { min: 1, max: 24, step: 0.1, hint: '8.6 בשבוע 5 ימים, 8 בשבוע 6 ימים' })}
        ${numField('יום במשמרת לילה (שעות)', 'nightDayHours', { min: 1, max: 24, step: 0.1 })}
        <div class="grid2">
          ${numField('תחילת שבת (שעה בשישי)', 'shabbatStartHour', { max: 23, int: true })}
          ${numField('סוף שבת (שעה בשבת)', 'shabbatEndHour', { max: 23, int: true })}
        </div>
      </fieldset></div>
      <div class="card"><fieldset>
        <legend>מסים, פנסיה וקרן השתלמות</legend>
        ${numField('נקודות זיכוי', 'creditPoints', { max: 20, step: 0.25 })}
        ${numField('פנסיה עובד (%)', 'pensionPct', { max: 20, step: 0.1 })}
        <label class="check"><input type="checkbox" name="hishtalmutEnabled"> קרן השתלמות (עובד)</label>
        ${numField('קרן השתלמות (%)', 'hishtalmutPct', { max: 20, step: 0.1 })}
      </fieldset></div>
      <div class="save-bar">
        <p id="settings-error" class="error" role="alert" hidden></p>
        <p id="settings-saved" class="ok" role="status" hidden>נשמר</p>
        <button class="btn primary block" type="submit">שמור הגדרות</button>
      </div>
    </form>`;

  const form = document.getElementById('settings-form');
  const f = form.elements;
  const errEl = document.getElementById('settings-error');
  const savedEl = document.getElementById('settings-saved');

  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (typeof s[key] === 'boolean') f[key].checked = s[key];
    else f[key].value = s[key];
  }
  // Hidden fields keep their values and are still read by readSettings().
  const sync = () => {
    syncShow(form);
    f.hishtalmutPct.disabled = !f.hishtalmutEnabled.checked;
  };
  sync();
  form.addEventListener('change', sync);
  form.addEventListener('input', () => { savedEl.hidden = true; });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setMsg(errEl, '');
    savedEl.hidden = true;
    try {
      const body = readSettings(f);
      settings = await busy(form.querySelector('[type=submit]'), () => api('PUT', '/api/settings', body));
      savedEl.hidden = false;
    } catch (err) {
      if (!err.auth) setMsg(errEl, friendly(err.message));
    }
  });

  document.getElementById('logout').addEventListener('click', async () => {
    try {
      await api('POST', '/api/logout', {});
    } catch {
      // session already gone; show the login view anyway
    }
    settings = null;
    renderLogin();
  });
}

// ---------- start ----------

window.addEventListener('hashchange', route);
route();
