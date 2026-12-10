import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server.js';
import { DEFAULT_SETTINGS } from '../public/calc.js';

const D = DEFAULT_SETTINGS;
const SHIFT = { date: '2026-10-19', start: '08:00', end: '18:00' };

describe('REST API', () => {
  let dir, server, base, port;
  let sid = '';
  let idA;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shift-'));
    server = createApp({ dbPath: path.join(dir, 'test.db'), password: 'test-pass' });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
    base = 'http://127.0.0.1:' + port;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function req(method, p, { body, raw, cookie, contentType = 'application/json' } = {}) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    let payload;
    if (raw !== undefined) payload = raw;
    else if (body !== undefined) payload = JSON.stringify(body);
    if (payload !== undefined) headers['Content-Type'] = contentType;
    const res = await fetch(base + p, { method, headers, body: payload });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, headers: res.headers, json, text };
  }

  // fetch() normalizes "/%2e%2e/" before sending, so the traversal case uses the raw node:http client.
  function rawGetStatus(p) {
    return new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      r.on('error', reject);
      r.end();
    });
  }

  test('1. GET /api/settings without cookie -> 401', async () => {
    const r = await req('GET', '/api/settings');
    assert.equal(r.status, 401);
    assert.deepEqual(r.json, { error: 'unauthorized' });
  });

  test('2. POST /api/login wrong password -> 401', async () => {
    const r = await req('POST', '/api/login', { body: { password: 'wrong' } });
    assert.equal(r.status, 401);
  });

  test('3. POST /api/login correct password -> 204 with session cookie', async () => {
    const r = await req('POST', '/api/login', { body: { password: 'test-pass' } });
    assert.equal(r.status, 204);
    const setCookie = r.headers.getSetCookie()[0];
    assert.match(setCookie, /sid=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Path=\//);
    sid = setCookie.split(';')[0];
  });

  test('4. GET /api/settings -> 200 defaults', async () => {
    const r = await req('GET', '/api/settings', { cookie: sid });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, D);
  });

  test('5. PUT /api/settings -> 200 and persisted', async () => {
    const saved = { ...D, payType: 'monthly', creditPoints: 2.75 };
    const r = await req('PUT', '/api/settings', { body: saved, cookie: sid });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, saved);
    const g = await req('GET', '/api/settings', { cookie: sid });
    assert.deepEqual(g.json, saved);
  });

  test('6. PUT /api/settings invalid values -> 400', async () => {
    const { pensionPct, ...noPensionPct } = D;
    const bad = [
      [{ ...D, creditPoints: '2' }, 'creditPoints'],
      [{ ...D, payType: 'weekly' }, 'payType'],
      [noPensionPct, 'pensionPct'],
      [{ ...D, shabbatStartHour: 16.5 }, 'shabbatStartHour'],
      [{ ...D, hishtalmutEnabled: 'yes' }, 'hishtalmutEnabled'],
    ];
    for (const [body, key] of bad) {
      const r = await req('PUT', '/api/settings', { body, cookie: sid });
      assert.equal(r.status, 400, key);
      assert.equal(r.json.error, 'invalid settings.' + key);
    }
  });

  test('7. POST /api/shifts -> 201 with id', async () => {
    const r = await req('POST', '/api/shifts', { body: SHIFT, cookie: sid });
    assert.equal(r.status, 201);
    assert.equal(Number.isInteger(r.json.id), true);
    idA = r.json.id;
    assert.deepEqual(r.json, {
      id: idA, date: '2026-10-19', kind: 'shift', start: '08:00', end: '18:00', breakMinutes: 0, holiday: false, travel: null, additions: null, deductions: null,
    });
  });

  test('8. POST /api/shifts 2026-11-01 holiday -> 201', async () => {
    const r = await req('POST', '/api/shifts', {
      body: { date: '2026-11-01', start: '09:00', end: '17:00', breakMinutes: 30, holiday: true },
      cookie: sid,
    });
    assert.equal(r.status, 201);
  });

  test('9. GET /api/month/2026-10 -> 1 shift, default extras', async () => {
    const r = await req('GET', '/api/month/2026-10', { cookie: sid });
    assert.equal(r.status, 200);
    assert.equal(r.json.shifts.length, 1);
    assert.deepEqual(r.json.extras, { month: '2026-10', travel: null, additions: 0, deductions: 0 });
  });

  test('10. GET /api/shifts/:id -> 200 same shift', async () => {
    const r = await req('GET', `/api/shifts/${idA}`, { cookie: sid });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, {
      id: idA, date: '2026-10-19', kind: 'shift', start: '08:00', end: '18:00', breakMinutes: 0, holiday: false, travel: null, additions: null, deductions: null,
    });
  });

  test('11. PUT /api/shifts/:id -> 200 updated and visible in month', async () => {
    const r = await req('PUT', `/api/shifts/${idA}`, {
      body: { date: '2026-10-20', start: '20:00', end: '06:00', breakMinutes: 15, travel: 22.5 },
      cookie: sid,
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, {
      id: idA, date: '2026-10-20', kind: 'shift', start: '20:00', end: '06:00', breakMinutes: 15, holiday: false, travel: 22.5, additions: null, deductions: null,
    });
    const m = await req('GET', '/api/month/2026-10', { cookie: sid });
    assert.equal(m.json.shifts.length, 1);
    assert.equal(m.json.shifts[0].date, '2026-10-20');
  });

  test('11b. POST reserve day -> 201, times ignored', async () => {
    const r = await req('POST', '/api/shifts', { body: { date: '2026-10-05', kind: 'reserve', start: 'junk' }, cookie: sid });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json, {
      id: r.json.id, date: '2026-10-05', kind: 'reserve', start: '', end: '', breakMinutes: 0, holiday: false, travel: null, additions: null, deductions: null,
    });
    const del = await req('DELETE', `/api/shifts/${r.json.id}`, { cookie: sid });
    assert.equal(del.status, 204);
  });

  test('12. PUT and GET unknown shift id 999999 -> 404', async () => {
    const put = await req('PUT', '/api/shifts/999999', { body: SHIFT, cookie: sid });
    assert.equal(put.status, 404);
    const get = await req('GET', '/api/shifts/999999', { cookie: sid });
    assert.equal(get.status, 404);
  });

  test('13. POST /api/shifts invalid shift -> 400', async () => {
    const bad = [
      [{ date: '2026-02-30' }, /^invalid shift\.date$/],
      [{ date: '26-10-01' }, /^invalid shift\.date$/],
      [{ start: '24:00' }, /^invalid shift\.start$/],
      [{ end: 'ab' }, /^invalid shift\.end$/],
      [{ end: '08:00' }, /^invalid shift\.(start|end)$/],
      [{ breakMinutes: -1 }, /^invalid shift\.breakMinutes$/],
      [{ breakMinutes: 1.5 }, /^invalid shift\.breakMinutes$/],
      [{ breakMinutes: 600 }, /^invalid shift\.breakMinutes$/],
      [{ holiday: 'yes' }, /^invalid shift\.holiday$/],
      [{ kind: 'vacation' }, /^invalid shift\.kind$/],
      [{ travel: -5 }, /^invalid shift\.travel$/],
      [{ deductions: '3' }, /^invalid shift\.deductions$/],
    ];
    for (const [override, errorPattern] of bad) {
      const r = await req('POST', '/api/shifts', { body: { ...SHIFT, ...override }, cookie: sid });
      assert.equal(r.status, 400, JSON.stringify(override));
      assert.match(r.json.error, errorPattern);
    }
  });

  test('14. POST /api/shifts: wrong content type 415, bad JSON 400, body over 10,000 bytes 413', async () => {
    const wrongType = await req('POST', '/api/shifts', { body: SHIFT, contentType: 'text/plain', cookie: sid });
    assert.equal(wrongType.status, 415);

    const badJson = await req('POST', '/api/shifts', { raw: '{bad json', cookie: sid });
    assert.equal(badJson.status, 400);

    const tooLarge = JSON.stringify({ date: '2026-10-19', start: '08:00', end: '18:00', pad: 'x'.repeat(11000) });
    const big = await req('POST', '/api/shifts', { raw: tooLarge, cookie: sid });
    assert.equal(big.status, 413);
  });

  test('15. PUT /api/month/:ym/extras -> 200 and validated', async () => {
    let r = await req('PUT', '/api/month/2026-10/extras', {
      body: { travel: 312.5, additions: 0, deductions: 100 }, cookie: sid,
    });
    assert.equal(r.status, 200);
    r = await req('GET', '/api/month/2026-10', { cookie: sid });
    assert.deepEqual(r.json.extras, { month: '2026-10', travel: 312.5, additions: 0, deductions: 100 });

    r = await req('PUT', '/api/month/2026-10/extras', {
      body: { travel: null, additions: 0, deductions: 0 }, cookie: sid,
    });
    assert.equal(r.status, 200);

    r = await req('PUT', '/api/month/2026-10/extras', {
      body: { travel: -1, additions: 0, deductions: 0 }, cookie: sid,
    });
    assert.equal(r.status, 400);

    r = await req('GET', '/api/month/2026-13', { cookie: sid });
    assert.equal(r.status, 400);
  });

  test('16. DELETE /api/shifts/:id -> 204, then 404', async () => {
    let r = await req('DELETE', `/api/shifts/${idA}`, { cookie: sid });
    assert.equal(r.status, 204);
    r = await req('DELETE', `/api/shifts/${idA}`, { cookie: sid });
    assert.equal(r.status, 404);
  });

  test('17. GET /api/nope with cookie -> 404', async () => {
    const r = await req('GET', '/api/nope', { cookie: sid });
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { error: 'not found' });
  });

  test('18. static files (no cookie)', async () => {
    const root = await req('GET', '/');
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type'), /text\/html/);

    const js = await req('GET', '/calc.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);

    assert.equal(await rawGetStatus('/%2e%2e/server.js'), 404);

    const missing = await req('GET', '/missing.css');
    assert.equal(missing.status, 404);
  });

  test('19. POST /api/logout -> 204, old cookie then 401', async () => {
    let r = await req('POST', '/api/logout', { body: {}, cookie: sid });
    assert.equal(r.status, 204);
    r = await req('GET', '/api/settings', { cookie: sid });
    assert.equal(r.status, 401);
  });
});
