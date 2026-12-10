import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_SETTINGS } from './public/calc.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MAX_BODY = 10000;
const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0, holiday INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS shifts_date ON shifts(date);
CREATE TABLE IF NOT EXISTS month_extras (month TEXT PRIMARY KEY, travel REAL, additions REAL NOT NULL DEFAULT 0, deductions REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
`;

const sha256 = (s) => createHash('sha256').update(s).digest();
const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

const SETTING_CHECKS = {
  payType: (v) => v === 'hourly' || v === 'monthly',
  hourlyWage: (v) => isNum(v, 0, 10000),
  monthlySalary: (v) => isNum(v, 0, 1000000),
  monthlyDivisor: (v) => isNum(v, 1, 400),
  creditPoints: (v) => isNum(v, 0, 20),
  pensionPct: (v) => isNum(v, 0, 20),
  hishtalmutEnabled: (v) => typeof v === 'boolean',
  hishtalmutPct: (v) => isNum(v, 0, 20),
  dayHours: (v) => isNum(v, 1, 24),
  nightDayHours: (v) => isNum(v, 1, 24),
  shabbatStartHour: (v) => isInt(v, 0, 23),
  shabbatEndHour: (v) => isInt(v, 0, 23),
  travelMode: (v) => v === 'monthly' || v === 'daily',
  travelMonthly: (v) => isNum(v, 0, 100000),
  travelPerDay: (v) => isNum(v, 0, 10000),
  additionsPerDay: (v) => isNum(v, 0, 100000),
  deductionsPerDay: (v) => isNum(v, 0, 100000),
  breakMinutes: (v) => isInt(v, 0, 1440),
  reserveDayPay: (v) => isNum(v, 0, 100000),
};
const SHIFT_COLUMNS = [ // added after the first release; createApp adds any that are missing
  ['kind', "TEXT NOT NULL DEFAULT 'shift'"], ['travel', 'REAL'], ['additions', 'REAL'], ['deductions', 'REAL'],
];
const DAY_MONEY = ['travel', 'additions', 'deductions'];

// Validators return [error, cleanObject]; error is null on success.
function validSettings(body) {
  const clean = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!SETTING_CHECKS[key](body[key])) return [`invalid settings.${key}`, null];
    clean[key] = body[key];
  }
  return [null, clean];
}

function validShift(b) {
  if (!isDate(b.date)) return ['invalid shift.date', null];
  const kind = b.kind ?? 'shift';
  if (kind !== 'shift' && kind !== 'reserve') return ['invalid shift.kind', null];
  if (kind === 'reserve') {
    return [null, { date: b.date, kind, start: '', end: '', breakMinutes: 0, holiday: false, travel: null, additions: null, deductions: null }];
  }
  if (!isTime(b.start)) return ['invalid shift.start', null];
  if (!isTime(b.end) || b.end === b.start) return ['invalid shift.end', null];
  const dur = (toMin(b.end) - toMin(b.start) + 1440) % 1440;
  const breakMinutes = b.breakMinutes ?? 0;
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes >= dur) return ['invalid shift.breakMinutes', null];
  const holiday = b.holiday ?? false;
  if (typeof holiday !== 'boolean') return ['invalid shift.holiday', null];
  const money = {}; // null = use the settings default
  for (const k of DAY_MONEY) {
    money[k] = b[k] ?? null;
    if (money[k] !== null && !isNum(money[k], 0, 1000000)) return [`invalid shift.${k}`, null];
  }
  return [null, { date: b.date, kind, start: b.start, end: b.end, breakMinutes, holiday, ...money }];
}

function validExtras(b) {
  if (!(b.travel === null || isNum(b.travel, 0, 1000000))) return ['invalid extras.travel', null];
  for (const k of ['additions', 'deductions']) {
    if (!isNum(b[k], 0, 1000000)) return [`invalid extras.${k}`, null];
  }
  return [null, { travel: b.travel, additions: b.additions, deductions: b.deductions }];
}

const toShift = (r) => ({
  id: r.id, date: r.date, kind: r.kind, start: r.start_time, end: r.end_time, breakMinutes: r.break_minutes, holiday: !!r.holiday,
  travel: r.travel, additions: r.additions, deductions: r.deductions,
});
const shiftParams = (s) => [s.date, s.kind, s.start, s.end, s.breakMinutes, s.holiday ? 1 : 0, s.travel, s.additions, s.deductions];

function send(res, status, obj) {
  if (obj === undefined) { res.writeHead(status).end(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(obj));
}

// Reads the whole request so the client never sees a reset, even when we reply 413.
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
    req.on('end', () => resolve({ tooBig: size > MAX_BODY, text: Buffer.concat(chunks).toString('utf8') }));
    req.on('error', () => resolve({ tooBig: false, text: '' }));
  });
}

// Returns the parsed object, or sends the error and returns null.
function jsonBody(req, res, raw) {
  const fail = (status, error) => { send(res, status, { error }); return null; };
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return fail(415, 'unsupported media type');
  if (raw.tooBig) return fail(413, 'payload too large');
  let body;
  try { body = JSON.parse(raw.text); } catch { body = null; }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'invalid json');
  return body;
}

export function createApp({ dbPath, password }) {
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  const have = db.prepare('PRAGMA table_info(shifts)').all().map((c) => c.name);
  for (const [name, def] of SHIFT_COLUMNS) if (!have.includes(name)) db.exec(`ALTER TABLE shifts ADD COLUMN ${name} ${def}`);
  const passHash = sha256(password);

  function api(req, res, raw, p) {
    const { method } = req;

    if (p === '/api/login' && method === 'POST') {
      const body = jsonBody(req, res, raw);
      if (!body) return;
      const given = typeof body.password === 'string' ? sha256(body.password) : null;
      if (!given || !timingSafeEqual(given, passHash)) {
        setTimeout(() => send(res, 401, { error: 'wrong password' }), 500);
        return;
      }
      const token = randomBytes(32).toString('hex');
      db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
      db.prepare('INSERT INTO sessions (token, expires) VALUES (?, ?)').run(token, Date.now() + SESSION_MS);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
      send(res, 204);
      return;
    }

    const sid = (req.headers.cookie ?? '').match(/(?:^|;\s*)sid=([0-9a-f]+)/)?.[1];
    const authed = sid && db.prepare('SELECT 1 FROM sessions WHERE token = ? AND expires > ?').get(sid, Date.now());
    if (!authed) return send(res, 401, { error: 'unauthorized' });

    if (p === '/api/logout' && method === 'POST') {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(sid);
      res.setHeader('Set-Cookie', 'sid=; Max-Age=0; Path=/');
      return send(res, 204);
    }

    if (p === '/api/settings' && method === 'GET') {
      const row = db.prepare('SELECT json FROM settings WHERE id = 1').get();
      return send(res, 200, { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.json) : {}) });
    }
    if (p === '/api/settings' && method === 'PUT') {
      const body = jsonBody(req, res, raw);
      if (!body) return;
      const [err, clean] = validSettings(body);
      if (err) return send(res, 400, { error: err });
      db.prepare('INSERT INTO settings (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json')
        .run(JSON.stringify(clean));
      return send(res, 200, clean);
    }

    const month = p.match(/^\/api\/month\/([^/]+)(\/extras)?$/);
    if (month) {
      const ym = month[1];
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return send(res, 400, { error: 'invalid month' });
      if (!month[2] && method === 'GET') {
        const shifts = db.prepare('SELECT * FROM shifts WHERE date LIKE ? ORDER BY date, start_time').all(`${ym}-%`);
        const ex = db.prepare('SELECT travel, additions, deductions FROM month_extras WHERE month = ?').get(ym);
        return send(res, 200, {
          shifts: shifts.map(toShift),
          extras: { month: ym, travel: ex?.travel ?? null, additions: ex?.additions ?? 0, deductions: ex?.deductions ?? 0 },
        });
      }
      if (month[2] && method === 'PUT') {
        const body = jsonBody(req, res, raw);
        if (!body) return;
        const [err, ex] = validExtras(body);
        if (err) return send(res, 400, { error: err });
        db.prepare(`INSERT INTO month_extras (month, travel, additions, deductions) VALUES (?, ?, ?, ?)
          ON CONFLICT(month) DO UPDATE SET travel = excluded.travel, additions = excluded.additions, deductions = excluded.deductions`)
          .run(ym, ex.travel, ex.additions, ex.deductions);
        return send(res, 200, { month: ym, ...ex });
      }
    }

    if (p === '/api/shifts' && method === 'POST') {
      const body = jsonBody(req, res, raw);
      if (!body) return;
      const [err, s] = validShift(body);
      if (err) return send(res, 400, { error: err });
      const info = db.prepare(`INSERT INTO shifts (date, kind, start_time, end_time, break_minutes, holiday, travel, additions, deductions)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...shiftParams(s));
      return send(res, 201, { id: Number(info.lastInsertRowid), ...s });
    }

    const one = p.match(/^\/api\/shifts\/(\d+)$/);
    if (one) {
      const id = Number(one[1]);
      if (method === 'GET') {
        const row = db.prepare('SELECT * FROM shifts WHERE id = ?').get(id);
        return row ? send(res, 200, toShift(row)) : send(res, 404, { error: 'not found' });
      }
      if (method === 'PUT') {
        const body = jsonBody(req, res, raw);
        if (!body) return;
        const [err, s] = validShift(body);
        if (err) return send(res, 400, { error: err });
        const info = db.prepare(`UPDATE shifts SET date = ?, kind = ?, start_time = ?, end_time = ?, break_minutes = ?, holiday = ?,
          travel = ?, additions = ?, deductions = ? WHERE id = ?`).run(...shiftParams(s), id);
        return info.changes ? send(res, 200, { id, ...s }) : send(res, 404, { error: 'not found' });
      }
      if (method === 'DELETE') {
        const info = db.prepare('DELETE FROM shifts WHERE id = ?').run(id);
        return info.changes ? send(res, 204) : send(res, 404, { error: 'not found' });
      }
    }

    send(res, 404, { error: 'not found' });
  }

  function serveStatic(res, p) {
    let rel;
    try { rel = decodeURIComponent(p); } catch { return send(res, 404, { error: 'not found' }); }
    if (rel === '/') rel = '/index.html';
    const file = path.resolve(PUBLIC_DIR, '.' + rel);
    const type = TYPES[path.extname(file)];
    if (!file.startsWith(PUBLIC_DIR + path.sep) || !type) return send(res, 404, { error: 'not found' });
    let data;
    try { data = fs.readFileSync(file); } catch { return send(res, 404, { error: 'not found' }); }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(data);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'");
    try {
      const raw = await readBody(req);
      const p = req.url.split('?')[0];
      if (p.startsWith('/api/')) api(req, res, raw, p);
      else if (req.method === 'GET') serveStatic(res, p);
      else send(res, 404, { error: 'not found' });
    } catch (err) {
      console.error(err);
      if (!res.headersSent) send(res, 500, { error: 'server error' });
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const password = process.env.APP_PASSWORD;
  if (!password) {
    console.error('APP_PASSWORD is not set');
    process.exit(1);
  }
  const dbPath = process.env.DB_PATH || './data/app.db';
  const port = Number(process.env.PORT || 3000);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  createApp({ dbPath, password }).listen(port, () => console.log(`listening on http://localhost:${port}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
}
