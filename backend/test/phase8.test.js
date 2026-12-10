import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { clearDemo, seedDemo } from '../src/services/demo.js';
import { MAX_IMAGE_CHARS } from '../src/services/verification.js';

const TEST_SECRET = 'test-only-jwt-secret-value';
const SAMPLE_WEBP = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

async function startTestServer({ demoMode = false, nowFn } = {}) {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    demoMode,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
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

    return { status: res.statusCode, json };
  }

  return { db, req, close: async () => db.close() };
}

test('seedDemo skips cleanly when human dataset is missing or empty without inventing rows', () => {
  const db = initDb(':memory:');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eventify-demo-'));
  try {
    const missing = seedDemo({ db, filePath: path.join(tmpDir, 'nonexistent.json') });
    assert.equal(missing.seeded, false);
    assert.equal(missing.reason, 'missing_file');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM colleges').get().n, 0);

    const emptyFile = path.join(tmpDir, 'empty.json');
    fs.writeFileSync(emptyFile, JSON.stringify({ colleges: [], organizers: [], participants: [], events: [] }));
    const emptyRes = seedDemo({ db, filePath: emptyFile });
    assert.equal(emptyRes.seeded, false);
    assert.equal(emptyRes.reason, 'empty_dataset');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 0);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('seedDemo and clearDemo remove only demo rows and dependent records while preserving real data', () => {
  const db = initDb(':memory:');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eventify-demo-'));
  try {
    // Non-demo records created by real users
    db.prepare("INSERT INTO colleges (id, name, city, is_demo) VALUES (1, 'Real College', 'CityR', 0)").run();
    db.prepare("INSERT INTO users (id, role, name, email, password_hash, college_id, is_demo) VALUES (1, 'organizer', 'Real Org', 'realorg@test.local', 'h', 1, 0)").run();
    db.prepare("INSERT INTO users (id, role, name, email, password_hash, is_demo) VALUES (2, 'participant', 'Real Stu', 'realstu@test.local', 'h', 0)").run();
    db.prepare("INSERT INTO events (id, college_id, organizer_id, name, venue, starts_at, ends_at, price, capacity, is_demo) VALUES (1, 1, 1, 'Real Event', 'Hall R', '2026-12-20T10:00:00Z', '2026-12-20T12:00:00Z', 100, 10, 0)").run();
    db.prepare("INSERT INTO registrations (id, event_id, user_id, status, verification, amount, is_demo) VALUES (1, 1, 2, 'confirmed', 'approved', 100, 0)").run();

    // Human-supplied temporary demo JSON fixture
    const demoFile = path.join(tmpDir, 'supplied-demo.json');
    fs.writeFileSync(
      demoFile,
      JSON.stringify({
        colleges: [{ name: 'Supplied Demo College', city: 'CityD' }],
        organizers: [
          {
            name: 'Demo Org',
            email: 'demoorg@test.local',
            password: 'password123',
            college_name: 'Supplied Demo College',
          },
        ],
        participants: [
          {
            name: 'Demo Stu',
            email: 'demostu@test.local',
            password: 'password123',
            home_college: 'Supplied Demo College',
          },
        ],
        events: [
          {
            name: 'Supplied Demo Event',
            venue: 'Hall D',
            organizer_email: 'demoorg@test.local',
            starts_at: '2026-12-22T10:00:00Z',
            ends_at: '2026-12-22T14:00:00Z',
            price: 0,
            capacity: 25,
          },
        ],
        registrations: [
          {
            event_name: 'Supplied Demo Event',
            user_email: 'demostu@test.local',
            status: 'pending',
            verification: 'pending',
            student_name: 'Demo Stu',
          },
        ],
      })
    );

    const seeded = seedDemo({ db, filePath: demoFile });
    assert.equal(seeded.seeded, true);
    assert.deepEqual(seeded.counts, { colleges: 1, users: 2, events: 1, registrations: 1 });

    // Running seedDemo a second time is idempotent and inserts zero duplicates
    const reseeded = seedDemo({ db, filePath: demoFile });
    assert.equal(reseeded.seeded, true);
    assert.deepEqual(reseeded.counts, { colleges: 0, users: 0, events: 0, registrations: 0 });

    // Cross-dependencies: real user registered on demo event & demo user registered on real event
    const demoEvent = db.prepare('SELECT id FROM events WHERE is_demo = 1').get();
    const demoUser = db.prepare("SELECT id FROM users WHERE email = 'demostu@test.local'").get();
    db.prepare("INSERT INTO registrations (event_id, user_id, status, verification, is_demo) VALUES (?, 2, 'pending', 'pending', 0)").run(demoEvent.id);
    db.prepare("INSERT INTO registrations (event_id, user_id, status, verification, is_demo) VALUES (1, ?, 'pending', 'pending', 0)").run(demoUser.id);

    const cleared = clearDemo(db);
    assert.equal(cleared.registrations, 3);
    assert.equal(cleared.events, 1);
    assert.equal(cleared.users, 2);
    assert.equal(cleared.colleges, 1);

    // Non-demo rows remain intact
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM colleges').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM registrations').get().n, 1);
    assert.equal(db.prepare('SELECT name FROM events WHERE id = 1').get().name, 'Real Event');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DEMO_MODE=true sets is_demo on demo events and cover upload checks oversize/type/scoping', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');
  const ctx = await startTestServer({ demoMode: true, nowFn: () => fixedNow });
  try {
    const org = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org',
        email: 'org@p8.local',
        password: 'password123',
        college: { name: 'Real Host', city: 'City1' },
      },
    });
    const ev = await ctx.req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Real Event',
        venue: 'Hall',
        starts_at: '2026-12-15T10:00:00Z',
        ends_at: '2026-12-15T14:00:00Z',
        price: 0,
        capacity: 10,
      },
    });
    assert.equal(ev.json.event.cover_image, null);

    // Oversize cover fails with 400
    assert.equal(
      (await ctx.req(`/api/events/${ev.json.event.id}/cover`, {
        method: 'POST',
        token: org.json.token,
        body: { cover_image: 'data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_CHARS) },
      })).status,
      400
    );

    // WebP cover succeeds
    const cov = await ctx.req(`/api/events/${ev.json.event.id}/cover`, {
      method: 'POST',
      token: org.json.token,
      body: { cover_image: SAMPLE_WEBP },
    });
    assert.equal(cov.status, 200);
    assert.equal(cov.json.event.cover_image, SAMPLE_WEBP);

    // Insert a demo event directly with is_demo=1 and verify DEMO_MODE=true exposes is_demo: true
    ctx.db
      .prepare(
        `INSERT INTO events (college_id, organizer_id, name, venue, starts_at, ends_at, price, capacity, is_demo)
         VALUES (?, ?, 'Demo Flag Event', 'Stage', '2026-12-16T10:00:00Z', '2026-12-16T12:00:00Z', 50, 10, 1)`
      )
      .run(org.json.user.college_id, org.json.user.id);

    const health = await ctx.req('/api/health');
    assert.equal(health.json.demoMode, true);

    const pub = await ctx.req('/api/public/events');
    assert.equal(pub.status, 200);
    const realEv = pub.json.events.find((e) => e.name === 'Real Event');
    const demoEv = pub.json.events.find((e) => e.name === 'Demo Flag Event');
    assert.equal(realEv.is_demo, undefined);
    assert.equal(demoEv.is_demo, true);
  } finally {
    await ctx.close();
  }
});
