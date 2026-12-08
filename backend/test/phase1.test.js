import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import http from 'node:http';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

const TEST_SECRET = 'test-only-jwt-secret-value';

async function startTestServer({ nowFn, loginLimiter, appName = '' } = {}) {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    appName,
    loginLimiter: loginLimiter || createRateLimiter({ windowMs: 60_000, max: 10 }),
    nowFn,
  });

  async function req(urlPath, { method = 'GET', token, body } = {}) {
    const payload = body !== undefined ? JSON.stringify(body) : '';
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
      ...(body !== undefined
        ? {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(payload)),
          }
        : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    if (payload) incoming.push(payload);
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

    const headers = new Headers();
    for (const [k, v] of Object.entries(res.getHeaders())) {
      if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    }

    return { status: res.statusCode, headers, json };
  }

  async function close() {
    db.close();
  }

  return { db, req, close };
}

test('DB schema and startup migration upgrade legacy tables cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eventify-mig-'));
  const dbPath = path.join(tmpDir, 'legacy.db');

  // Create a minimal legacy DB without newer columns (is_demo, cover_image, verification, etc.)
  const legacy = new Database(dbPath);
  legacy.exec(`
    CREATE TABLE colleges (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, city TEXT NOT NULL);
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, college_id INTEGER NOT NULL, organizer_id INTEGER NOT NULL, name TEXT NOT NULL, venue TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL);
    CREATE TABLE registrations (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, user_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', UNIQUE (event_id, user_id));
    INSERT INTO colleges (name, city) VALUES ('Legacy College', 'CityOne');
  `);
  legacy.close();

  const upgraded = initDb(dbPath);
  try {
    const collegeCols = upgraded.prepare('PRAGMA table_info(colleges)').all().map((c) => c.name);
    const userCols = upgraded.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    const eventCols = upgraded.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
    const regCols = upgraded.prepare('PRAGMA table_info(registrations)').all().map((c) => c.name);

    assert.ok(collegeCols.includes('is_demo'));
    assert.ok(userCols.includes('college_id'));
    assert.ok(userCols.includes('home_college'));
    assert.ok(userCols.includes('is_demo'));
    assert.ok(eventCols.includes('cover_image'));
    assert.ok(eventCols.includes('is_demo'));
    assert.equal(eventCols.includes('status'), false, 'status must never be stored on events (R4)');
    assert.ok(regCols.includes('verification'));
    assert.ok(regCols.includes('declaration_accepted_at'));
    assert.ok(regCols.includes('is_demo'));

    const row = upgraded.prepare('SELECT name, is_demo FROM colleges WHERE id = 1').get();
    assert.equal(row.name, 'Legacy College');
    assert.equal(row.is_demo, 0);
  } finally {
    upgraded.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/health returns ok and configured appName without hard-coding', async () => {
  const ctx = await startTestServer({ appName: 'CampusPulseTest' });
  try {
    const res = await ctx.req('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, {
      ok: true,
      appName: 'CampusPulseTest',
      demoMode: false,
    });
  } finally {
    await ctx.close();
  }
});

test('Auth: signup (R1), bcrypt cost >= 10, 7-day JWT with role, /api/me, validation, login, and rate limit', async () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 3 });
  const ctx = await startTestServer({ loginLimiter: limiter });
  try {
    // Validation failures on signup
    assert.equal((await ctx.req('/api/auth/signup', { method: 'POST', body: { role: 'admin', name: 'X', email: 'a@b.com', password: 'secret' } })).status, 400);
    assert.equal((await ctx.req('/api/auth/signup', { method: 'POST', body: { role: 'participant', name: 'X', email: 'bad-email', password: 'secret' } })).status, 400);
    assert.equal((await ctx.req('/api/auth/signup', { method: 'POST', body: { role: 'participant', name: 'X', email: 'p@test.local', password: '123' } })).status, 400);
    assert.equal((await ctx.req('/api/auth/signup', { method: 'POST', body: { role: 'organizer', name: 'Org', email: 'o@test.local', password: 'password123', college: { name: 'Test Institute' } } })).status, 400);

    // Organizer 1 signup (creates College A)
    const org1 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Organizer One',
        email: 'Org1@Test.Local',
        password: 'password123',
        phone: '9000000001',
        college: { name: 'Alpha Institute', city: 'Hyderabad', state: 'TS', website: 'https://alpha.example' },
      },
    });
    assert.equal(org1.status, 201);
    assert.ok(org1.json.token);
    assert.equal(org1.json.user.role, 'organizer');
    assert.equal(org1.json.user.email, 'org1@test.local');
    assert.equal(org1.json.user.password_hash, undefined);
    assert.equal(org1.json.user.college_name, 'Alpha Institute');

    // Verify bcrypt cost >= 10 and 7-day JWT with role
    const storedUser = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(org1.json.user.id);
    assert.ok(bcrypt.getRounds(storedUser.password_hash) >= 10);
    const decoded = jwt.verify(org1.json.token, TEST_SECRET);
    assert.equal(decoded.id, org1.json.user.id);
    assert.equal(decoded.role, 'organizer');
    assert.equal(decoded.exp - decoded.iat, 7 * 24 * 60 * 60);

    // R1: second organizer with same college name (different case) joins same college_id
    const org2 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Organizer Two',
        email: 'org2@test.local',
        password: 'password123',
        college: { name: 'alpha institute', city: 'Hyderabad' },
      },
    });
    assert.equal(org2.status, 201);
    assert.equal(org2.json.user.college_id, org1.json.user.college_id);

    // Duplicate email -> 409
    const dup = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Dup', email: 'org1@test.local', password: 'password123' },
    });
    assert.equal(dup.status, 409);

    // Participant signup
    const stu = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student One', email: 'stu1@test.local', password: 'password123', home_college: 'Beta College' },
    });
    assert.equal(stu.status, 201);
    assert.equal(stu.json.user.role, 'participant');
    assert.equal(stu.json.user.college_id, null);
    assert.equal(stu.json.user.password_hash, undefined);

    // GET /api/me auth checks
    assert.equal((await ctx.req('/api/me')).status, 401);
    assert.equal((await ctx.req('/api/me', { token: 'invalid.token.here' })).status, 401);
    const me = await ctx.req('/api/me', { token: org1.json.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.college_name, 'Alpha Institute');
    assert.equal(me.json.user.password_hash, undefined);

    // Login success & failure + rate limit (max = 3)
    const loginOk = await ctx.req('/api/auth/login', {
      method: 'POST',
      body: { email: 'stu1@test.local', password: 'password123' },
    });
    assert.equal(loginOk.status, 200);
    assert.equal(loginOk.json.user.role, 'participant');
    assert.equal(loginOk.json.user.password_hash, undefined);

    const fail1 = await ctx.req('/api/auth/login', { method: 'POST', body: { email: 'stu1@test.local', password: 'wrong' } });
    assert.equal(fail1.status, 401);
    const fail2 = await ctx.req('/api/auth/login', { method: 'POST', body: { email: 'stu1@test.local', password: 'wrong' } });
    assert.equal(fail2.status, 401);
    // 4th attempt exceeds max=3
    const limited = await ctx.req('/api/auth/login', { method: 'POST', body: { email: 'stu1@test.local', password: 'password123' } });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after'));
  } finally {
    await ctx.close();
  }
});

test('Events (R2–R5) and cross-college organizer authorization (404 for other colleges)', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');
  const ctx = await startTestServer({ nowFn: () => fixedNow });

  try {
    // Sign up Organizer A (College A), Organizer B (College B), and Participant
    const orgA = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'organizer', name: 'Org A', email: 'orga@test.local', password: 'password123', college: { name: 'College A', city: 'CityA' } },
    });
    const orgB = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'organizer', name: 'Org B', email: 'orgb@test.local', password: 'password123', college: { name: 'College B', city: 'CityB' } },
    });
    const student = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student', email: 'student@test.local', password: 'password123' },
    });

    const tokA = orgA.json.token;
    const tokB = orgB.json.token;
    const tokS = student.json.token;

    // Unauthenticated & participant blocked from creating/listing organizer events
    assert.equal((await ctx.req('/api/events')).status, 401);
    assert.equal((await ctx.req('/api/events', { method: 'POST', token: tokS, body: { name: 'X', venue: 'V', starts_at: '2026-12-11T10:00:00Z', ends_at: '2026-12-11T12:00:00Z' } })).status, 403);
    assert.equal((await ctx.req('/api/organizer/events', { token: tokS })).status, 403);

    // R3 validation checks on POST /api/events
    assert.equal((await ctx.req('/api/events', { method: 'POST', token: tokA, body: { name: '', venue: 'Hall', starts_at: '2026-12-11T10:00:00Z', ends_at: '2026-12-11T12:00:00Z' } })).status, 400);
    assert.equal((await ctx.req('/api/events', { method: 'POST', token: tokA, body: { name: 'BadTime', venue: 'Hall', starts_at: '2026-12-11T12:00:00Z', ends_at: '2026-12-11T10:00:00Z' } })).status, 400);
    assert.equal((await ctx.req('/api/events', { method: 'POST', token: tokA, body: { name: 'BadPrice', venue: 'Hall', starts_at: '2026-12-11T10:00:00Z', ends_at: '2026-12-11T12:00:00Z', price: -5, capacity: 10 } })).status, 400);
    assert.equal((await ctx.req('/api/events', { method: 'POST', token: tokA, body: { name: 'DecimalPrice', venue: 'Hall', starts_at: '2026-12-11T10:00:00Z', ends_at: '2026-12-11T12:00:00Z', price: 10.5, capacity: 10 } })).status, 400);
    assert.equal((await ctx.req('/api/events', { method: 'POST', token: tokA, body: { name: 'ZeroCap', venue: 'Hall', starts_at: '2026-12-11T10:00:00Z', ends_at: '2026-12-11T12:00:00Z', price: 0, capacity: 0 } })).status, 400);

    // Create Upcoming (College A, tries to spoof college_id -> ignored per R2), Ongoing (College A), Past (College A), and Upcoming (College B)
    const upcomingA = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        college_id: orgB.json.user.college_id,
        name: 'Alpha Hack',
        category: 'Hackathon',
        venue: 'Main Auditorium',
        starts_at: '2026-12-12T10:00:00.000Z',
        ends_at: '2026-12-12T18:00:00.000Z',
        price: 250,
        capacity: 5,
      },
    });
    assert.equal(upcomingA.status, 201);
    assert.equal(upcomingA.json.event.college_id, orgA.json.user.college_id);
    assert.equal(upcomingA.json.event.status, 'Upcoming');
    assert.equal(upcomingA.json.event.seats_left, 5);

    const ongoingA = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        name: 'Alpha Live',
        venue: 'Lab 1',
        starts_at: '2026-12-10T09:00:00.000Z',
        ends_at: '2026-12-10T12:00:00.000Z',
        price: 0,
        capacity: 20,
      },
    });
    assert.equal(ongoingA.status, 201);
    assert.equal(ongoingA.json.event.status, 'Ongoing');

    const pastA = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        name: 'Alpha Past',
        venue: 'Old Hall',
        starts_at: '2026-12-08T09:00:00.000Z',
        ends_at: '2026-12-08T12:00:00.000Z',
        price: 100,
        capacity: 10,
      },
    });
    assert.equal(pastA.status, 201);
    assert.equal(pastA.json.event.status, 'Past');

    const upcomingB = await ctx.req('/api/events', {
      method: 'POST',
      token: tokB,
      body: {
        name: 'Beta Fest',
        venue: 'Open Ground',
        starts_at: '2026-12-15T10:00:00.000Z',
        ends_at: '2026-12-15T18:00:00.000Z',
        price: 150,
        capacity: 30,
      },
    });
    assert.equal(upcomingB.status, 201);

    // R5: Pending registrations do NOT hold seats; confirmed registrations DO hold seats
    ctx.db
      .prepare("INSERT INTO registrations (event_id, user_id, status, verification, amount) VALUES (?, ?, 'pending', 'pending', 250)")
      .run(upcomingA.json.event.id, student.json.user.id);

    const stu2 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student 2', email: 'student2@test.local', password: 'password123' },
    });
    ctx.db
      .prepare("INSERT INTO registrations (event_id, user_id, status, verification, amount, ticket_code) VALUES (?, ?, 'confirmed', 'approved', 250, 'EVF-11223344')")
      .run(upcomingA.json.event.id, stu2.json.user.id);

    // GET /api/events excludes Past events, checks search ?q=, checks R5 seats_left, hides revenue/to_review
    const listAll = await ctx.req('/api/events', { token: tokS });
    assert.equal(listAll.status, 200);
    assert.deepEqual(listAll.json.events.map((e) => e.name), ['Alpha Live', 'Alpha Hack', 'Beta Fest']);
    const hackFromList = listAll.json.events.find((e) => e.id === upcomingA.json.event.id);
    assert.equal(hackFromList.seats_left, 4, 'only confirmed registration reduces seats_left (R5)');
    assert.equal(hackFromList.revenue, undefined);
    assert.equal(hackFromList.to_review, undefined);
    assert.equal(hackFromList.registered, undefined);

    const filtered = await ctx.req('/api/events?q=CityB', { token: tokS });
    assert.equal(filtered.status, 200);
    assert.equal(filtered.json.events.length, 1);
    assert.equal(filtered.json.events[0].name, 'Beta Fest');

    // GET /api/events/:id
    const detail = await ctx.req(`/api/events/${upcomingA.json.event.id}`, { token: tokS });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.event.seats_left, 4);
    assert.equal(detail.json.event.revenue, undefined);
    assert.equal((await ctx.req('/api/events/99999', { token: tokS })).status, 404);
    assert.equal((await ctx.req('/api/events/not-a-number', { token: tokS })).status, 404);

    // R2: Organizer scoping & 404 for other colleges
    const orgAEvents = await ctx.req('/api/organizer/events', { token: tokA });
    assert.equal(orgAEvents.status, 200);
    assert.equal(orgAEvents.json.events.length, 3);
    assert.ok(orgAEvents.json.events.every((e) => e.college_id === orgA.json.user.college_id));
    const hackOrgView = orgAEvents.json.events.find((e) => e.id === upcomingA.json.event.id);
    assert.equal(hackOrgView.registered, 1);
    assert.equal(hackOrgView.revenue, 250);
    assert.equal(hackOrgView.to_review, 1);

    const orgBEvents = await ctx.req('/api/organizer/events', { token: tokB });
    assert.equal(orgBEvents.status, 200);
    assert.deepEqual(orgBEvents.json.events.map((e) => e.name), ['Beta Fest']);

    // Organizer A can read own event's registrations (without id_card_image), Organizer B gets 404
    const ownRegs = await ctx.req(`/api/organizer/events/${upcomingA.json.event.id}/registrations`, { token: tokA });
    assert.equal(ownRegs.status, 200);
    assert.equal(ownRegs.json.registrations.length, 2);
    assert.equal(ownRegs.json.registrations[0].id_card_image, undefined);

    const crossCollege = await ctx.req(`/api/organizer/events/${upcomingA.json.event.id}/registrations`, { token: tokB });
    assert.equal(crossCollege.status, 404);
  } finally {
    await ctx.close();
  }
});
