import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

const TEST_SECRET = 'hardening-test-jwt-secret';
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

async function createRawRequester(app) {
  return async function rawReq(urlPath, { method = 'GET', headers = {}, rawBody } = {}) {
    const socket = new Duplex({
      read() {},
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    socket.remoteAddress = '127.0.0.1';

    const incoming = new http.IncomingMessage(socket);
    incoming.method = method;
    incoming.url = urlPath;
    incoming.headers = {
      host: 'localhost',
      ...headers,
      ...(rawBody !== undefined
        ? { 'content-length': String(Buffer.byteLength(rawBody)) }
        : {}),
    };
    if (rawBody !== undefined) incoming.push(rawBody);
    incoming.push(null);

    const res = new http.ServerResponse(incoming);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    const finished = new Promise((resolve) => {
      res.write = (chunk, encoding, cb) => {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        return origWrite(chunk, encoding, cb);
      };
      res.end = (chunk, encoding, cb) => {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        const ret = origEnd(chunk, encoding, cb);
        resolve();
        return ret;
      };
    });

    app.handle(incoming, res, (err) => {
      if (err) {
        res.statusCode = err.status || 500;
        res.end(JSON.stringify({ error: err.message }));
      }
    });

    await finished;
    const text = Buffer.concat(chunks).toString('utf8');
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    return { status: res.statusCode, headers: res.getHeaders(), json };
  };
}

test('SQLite creates all performance indexes on hot foreign-key and query columns', () => {
  const db = initDb(':memory:');
  try {
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
      .all()
      .map((r) => r.name);

    for (const expected of [
      'idx_registrations_ticket_code',
      'idx_events_college_starts',
      'idx_events_starts_at',
      'idx_registrations_event_status',
      'idx_registrations_user_id',
      'idx_users_college_id',
    ]) {
      assert.ok(indexes.includes(expected), `missing index ${expected}`);
    }
  } finally {
    db.close();
  }
});

test('initDb creates missing parent directories for nested DB_FILE paths', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eventify-db-dir-'));
  const nestedDbPath = path.join(tmpRoot, 'nested', 'dir', 'test.db');
  let db = null;
  try {
    db = initDb(nestedDbPath);
    assert.ok(fs.existsSync(nestedDbPath), 'expected nested SQLite file to be created');
  } finally {
    db?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Malformed JSON returns 400 safely, oversized JSON returns 413, and free capacity enforces atomic seat limit', async () => {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    geminiApiKey: '',
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
    nowFn: () => Date.parse('2026-12-10T10:00:00.000Z'),
  });
  const rawReq = await createRawRequester(app);

  const req = (p, { method = 'GET', token, body } = {}) =>
    rawReq(p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      rawBody: body !== undefined ? JSON.stringify(body) : undefined,
    });

  try {
    // Malformed JSON -> generic 400
    const badJson = await rawReq('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      rawBody: '{"email": ',
    });
    assert.equal(badJson.status, 400);
    assert.deepEqual(badJson.json, { error: 'Invalid JSON request body' });

    // > 3mb JSON payload -> 413
    const huge = await rawReq('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      rawBody: JSON.stringify({ pad: 'x'.repeat(3_200_000) }),
    });
    assert.equal(huge.status, 413);

    // Free capacity race guard: capacity 1, two approved registrations, second pay gets 409
    const org = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org Cap',
        email: 'org@cap.local',
        password: 'password123',
        college: { name: 'Cap College', city: 'CityC' },
      },
    });
    const ev = await req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'One Seat Free Event',
        venue: 'Room 1',
        starts_at: '2026-12-15T10:00:00Z',
        ends_at: '2026-12-15T12:00:00Z',
        price: 0,
        capacity: 1,
      },
    });
    const s1 = await req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Stu 1', email: 's1@cap.local', password: 'password123' },
    });
    const s2 = await req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Stu 2', email: 's2@cap.local', password: 'password123' },
    });

    const base = {
      student_college: 'Cap College',
      college_address: 'Addr',
      id_card_image: SAMPLE_JPEG,
      accept_declaration: true,
    };
    const r1 = await req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: s1.json.token,
      body: { ...base, student_name: 'Stu 1', id_card_name: 'Stu 1', college_id_number: 'C-1' },
    });
    const r2 = await req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: s2.json.token,
      body: { ...base, student_name: 'Stu 2', id_card_name: 'Stu 2', college_id_number: 'C-2' },
    });

    await req(`/api/organizer/events/${ev.json.event.id}/review-bulk`, {
      method: 'POST',
      token: org.json.token,
      body: { ids: [r1.json.registration.id, r2.json.registration.id] },
    });

    assert.equal((await req(`/api/registrations/${r1.json.registration.id}/pay`, { method: 'POST', token: s1.json.token })).status, 200);
    // Second student now hits sold-out check cleanly (400/409)
    const secondPay = await req(`/api/registrations/${r2.json.registration.id}/pay`, { method: 'POST', token: s2.json.token });
    assert.ok([400, 409].includes(secondPay.status));
  } finally {
    db.close();
  }
});

test('CORS restricts origin in production, requires JWT_SECRET in production, and sets security headers', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  process.env.NODE_ENV = 'production';
  delete process.env.JWT_SECRET;
  const db = initDb(':memory:');
  try {
    assert.throws(
      () => createApp({ db, corsOrigin: 'https://campus.example' }),
      /JWT_SECRET/
    );

    const appNoOrigin = createApp({ db, jwtSecret: TEST_SECRET, corsOrigin: '' });
    const reqNoOrigin = await createRawRequester(appNoOrigin);
    const res1 = await reqNoOrigin('/api/health', {
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(res1.headers['access-control-allow-origin'], undefined);
    assert.equal(res1.headers['x-content-type-options'], 'nosniff');
    assert.equal(res1.headers['x-frame-options'], 'DENY');
    assert.equal(res1.headers['x-powered-by'], undefined);

    const appWithOrigin = createApp({
      db,
      jwtSecret: TEST_SECRET,
      corsOrigin: 'https://campus.example',
    });
    const reqWithOrigin = await createRawRequester(appWithOrigin);
    const res2 = await reqWithOrigin('/api/health', {
      headers: { origin: 'https://campus.example' },
    });
    assert.equal(res2.headers['access-control-allow-origin'], 'https://campus.example');
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevSecret !== undefined) process.env.JWT_SECRET = prevSecret;
    db.close();
  }
});

test('POST /api/events saves exact seat capacity (e.g. 150) and cover_image safely to public/organizer views', async () => {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
  });
  const req = await createRawRequester(app);
  try {
    const org = await req('/api/auth/signup', {
      method: 'POST',
      rawBody: JSON.stringify({
        role: 'organizer',
        name: 'Capacity Org',
        email: 'org150@cap.local',
        password: 'password123',
        college: { name: 'Capacity Test College', city: 'Nellore' },
      }),
      headers: { 'content-type': 'application/json' },
    });

    const created = await req('/api/events', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${org.json.token}`,
      },
      rawBody: JSON.stringify({
        name: 'Exact Seats Event',
        category: 'Hackton',
        venue: 'Auditorium',
        starts_at: '2026-12-28T10:00:00Z',
        ends_at: '2026-12-28T14:00:00Z',
        price: 100,
        capacity: 150,
        cover_image: SAMPLE_JPEG,
      }),
    });

    assert.equal(created.status, 201);
    assert.equal(created.json.event.category, 'Hackathon');
    assert.equal(created.json.event.capacity, 150);
    assert.equal(created.json.event.seats_left, 150);
    assert.equal(created.json.event.cover_image, SAMPLE_JPEG);

    const pub = await req('/api/public/events');
    assert.equal(pub.status, 200);
    assert.equal(pub.json.events[0].seats_left, 150);
    assert.equal(pub.json.events[0].cover_image, SAMPLE_JPEG);
  } finally {
    db.close();
  }
});
