import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import {
  evaluateRegistration,
  idKey,
  MAX_IMAGE_CHARS,
  readIdCard,
  sameCollege,
  sameName,
} from '../src/services/verification.js';

const TEST_SECRET = 'test-only-jwt-secret-value';
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function startTestServer({ nowFn, geminiApiKey = '', readIdCardFn, fetchImpl } = {}) {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    geminiApiKey,
    readIdCardFn,
    fetchImpl,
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

  async function close() {
    db.close();
  }

  return { db, req, close };
}

test('R10 matching helpers: sameName, sameCollege (stop-word stripping), and idKey', () => {
  assert.equal(sameName('Asha Rao', 'asha rao'), true);
  assert.equal(sameName('Asha Devi Rao', 'Asha Rao'), true);
  assert.equal(sameName('Asha Rao', 'Asha Devi Rao'), true);
  assert.equal(sameName('Asha Rao', 'Vikram Rao'), false);
  assert.equal(sameName('', 'Asha'), false);

  assert.equal(
    sameCollege(
      'National Institute of Engineering and Technology',
      'National Autonomous College'
    ),
    true
  );
  assert.equal(
    sameCollege('Alpha College of Engineering', 'Alpha Institute of Technology'),
    true
  );
  assert.equal(sameCollege('Alpha College', 'Beta College'), false);
  assert.equal(sameCollege('College of Engineering', 'Alpha College'), false);

  assert.equal(idKey('CS-2026 / 042'), 'cs2026042');
  assert.equal(idKey('---___!!!'), '');
});

test('readIdCard handles empty key, valid JSON, HTTP error, invalid JSON, and timeout', async () => {
  let called = false;
  const skipped = await readIdCard(SAMPLE_JPEG, {
    apiKey: '',
    fetchImpl: async () => {
      called = true;
      throw new Error('should not call fetch');
    },
  });
  assert.deepEqual(skipped, { skipped: true });
  assert.equal(called, false);

  const okRes = await readIdCard(SAMPLE_JPEG, {
    apiKey: 'fake-key-for-unit-test',
    model: 'gemini-3.6-flash',
    fetchImpl: async (url, init) => {
      assert.match(url, /gemini-3\.6-flash:generateContent$/);
      assert.equal(init.headers['x-goog-api-key'], 'fake-key-for-unit-test');
      return {
        ok: true,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        is_college_id: true,
                        readable: true,
                        name: 'Student One',
                        college_name: 'Alpha Institute',
                        id_number: 'ID-100',
                        confidence: 0.92,
                      }),
                    },
                  ],
                },
              },
            ],
          };
        },
      };
    },
  });
  assert.equal(okRes.data.name, 'Student One');
  assert.equal(okRes.data.confidence, 0.92);

  const httpErr = await readIdCard(SAMPLE_JPEG, {
    apiKey: 'fake-key',
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  assert.deepEqual(httpErr, { error: true });

  const badJson = await readIdCard(SAMPLE_JPEG, {
    apiKey: 'fake-key',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { candidates: [{ content: { parts: [{ text: 'not json' }] } }] };
      },
    }),
  });
  assert.deepEqual(badJson, { error: true });

  const timedOut = await readIdCard(SAMPLE_JPEG, {
    apiKey: 'fake-key',
    timeoutMs: 25,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  });
  assert.deepEqual(timedOut, { error: true });
});

test('R9 evaluation triggers every required flag and passes when all checks match', () => {
  const db = initDb(':memory:');
  try {
    db.prepare("INSERT INTO colleges (id, name, city) VALUES (1, 'Host College', 'CityX')").run();
    db.prepare("INSERT INTO users (id, role, name, email, password_hash, college_id) VALUES (1, 'organizer', 'Org', 'o@t.local', 'h', 1)").run();
    db.prepare("INSERT INTO users (id, role, name, email, password_hash) VALUES (2, 'participant', 'User2', 'u2@t.local', 'h')").run();
    db.prepare("INSERT INTO users (id, role, name, email, password_hash) VALUES (3, 'participant', 'User3', 'u3@t.local', 'h')").run();
    db.prepare("INSERT INTO events (id, college_id, organizer_id, name, venue, starts_at, ends_at) VALUES (1, 1, 1, 'Ev1', 'Hall', '2026-12-20T10:00:00Z', '2026-12-20T12:00:00Z')").run();
    db.prepare("INSERT INTO events (id, college_id, organizer_id, name, venue, starts_at, ends_at) VALUES (2, 1, 1, 'Ev2', 'Hall', '2026-12-21T10:00:00Z', '2026-12-21T12:00:00Z')").run();

    const baseDetails = {
      student_name: 'Riya Sharma',
      id_card_name: 'Riya Sharma',
      student_college: 'Alpha College of Engineering',
      college_id_number: 'AL-2026-01',
      college_address: '10 Campus Road',
    };
    const baseAi = {
      data: {
        is_college_id: true,
        readable: true,
        name: 'Riya Sharma',
        college_name: 'Alpha Institute of Technology',
        id_number: 'AL 2026 01',
        confidence: 0.7,
      },
    };

    // Clean match -> zero flags
    const clean = evaluateRegistration({
      details: baseDetails,
      aiResult: baseAi,
      db,
      eventId: 1,
      userId: 2,
      imgHash: 'hash-a',
    });
    assert.deepEqual(clean.flags, []);

    // Each individual R9 failure condition
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { skipped: true }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.length > 0);
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { error: true }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.length > 0);
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, is_college_id: false } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /college ID card/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, readable: false } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /hard to read/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, confidence: 0.69 } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /hard to read/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, name: null } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /read the name/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, name: 'Other Person' } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /Name on the ID/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, college_name: null } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /read the college/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, college_name: 'Gamma University' } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /College on the ID/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, id_number: null } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /read the ID number/i.test(f)));
    assert.ok(evaluateRegistration({ details: baseDetails, aiResult: { data: { ...baseAi.data, id_number: 'ZZ-999' } }, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /ID number on the card/i.test(f)));
    assert.ok(evaluateRegistration({ details: { ...baseDetails, student_name: 'Different Name' }, aiResult: baseAi, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /Student name differs/i.test(f)));
    assert.ok(evaluateRegistration({ details: { ...baseDetails, college_id_number: '---' }, aiResult: baseAi, db, eventId: 1, userId: 2, imgHash: 'h' }).flags.some((f) => /looks invalid/i.test(f)));

    // Duplicate ID number+college and duplicate photo hash within same event (but NOT across different events)
    db.prepare(
      `INSERT INTO registrations (event_id, user_id, student_college, college_id_number, id_image_hash)
       VALUES (1, 2, 'Alpha University', 'AL202601', 'dup-img-hash')`
    ).run();

    const dupInSameEvent = evaluateRegistration({
      details: baseDetails,
      aiResult: baseAi,
      db,
      eventId: 1,
      userId: 3,
      imgHash: 'dup-img-hash',
    });
    assert.ok(dupInSameEvent.flags.some((f) => /already used/i.test(f)));
    assert.ok(dupInSameEvent.flags.some((f) => /same ID photo/i.test(f)));

    const sameInOtherEvent = evaluateRegistration({
      details: baseDetails,
      aiResult: baseAi,
      db,
      eventId: 2,
      userId: 3,
      imgHash: 'dup-img-hash',
    });
    assert.deepEqual(sameInOtherEvent.flags, []);
  } finally {
    db.close();
  }
});

test('Registration without GEMINI_API_KEY stays pending, enforces R4/R6/R7/R15, and supports review + bulk + 404 scoping', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');
  const ctx = await startTestServer({ nowFn: () => fixedNow, geminiApiKey: '' });

  try {
    const orgA = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'organizer', name: 'Org A', email: 'orga@p2.local', password: 'password123', college: { name: 'College A', city: 'CityA' } },
    });
    const orgB = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'organizer', name: 'Org B', email: 'orgb@p2.local', password: 'password123', college: { name: 'College B', city: 'CityB' } },
    });
    const stu1 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student One', email: 's1@p2.local', password: 'password123' },
    });
    const stu2 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student Two', email: 's2@p2.local', password: 'password123' },
    });

    const tokA = orgA.json.token;
    const tokB = orgB.json.token;
    const tokS1 = stu1.json.token;
    const tokS2 = stu2.json.token;

    const evOpen = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        name: 'Tech Event',
        venue: 'Hall A',
        starts_at: '2026-12-15T10:00:00.000Z',
        ends_at: '2026-12-15T16:00:00.000Z',
        price: 100,
        capacity: 10,
      },
    });
    const evPast = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        name: 'Past Event',
        venue: 'Hall B',
        starts_at: '2026-12-01T10:00:00.000Z',
        ends_at: '2026-12-01T16:00:00.000Z',
        price: 0,
        capacity: 10,
      },
    });

    const validPayload = {
      student_name: 'Student One',
      id_card_name: 'Student One',
      student_college: 'Gamma College',
      college_id_number: 'GM-01',
      college_address: 'Main Street',
      id_card_image: SAMPLE_JPEG,
      accept_declaration: true,
    };

    // Role guard & R4 Past check & R7 validation
    assert.equal((await ctx.req(`/api/events/${evOpen.json.event.id}/register`, { method: 'POST', token: tokA, body: validPayload })).status, 403);
    assert.equal((await ctx.req(`/api/events/${evPast.json.event.id}/register`, { method: 'POST', token: tokS1, body: validPayload })).status, 400);
    assert.equal((await ctx.req(`/api/events/${evOpen.json.event.id}/register`, { method: 'POST', token: tokS1, body: { ...validPayload, accept_declaration: false } })).status, 400);
    assert.equal((await ctx.req(`/api/events/${evOpen.json.event.id}/register`, { method: 'POST', token: tokS1, body: { ...validPayload, student_college: '   ' } })).status, 400);
    assert.equal((await ctx.req(`/api/events/${evOpen.json.event.id}/register`, { method: 'POST', token: tokS1, body: { ...validPayload, id_card_image: 'data:image/gif;base64,R0lGODlh' } })).status, 400);
    assert.equal((await ctx.req(`/api/events/${evOpen.json.event.id}/register`, { method: 'POST', token: tokS1, body: { ...validPayload, id_card_image: 'data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_CHARS) } })).status, 400);

    // Without GEMINI_API_KEY -> pending, no auto_check returned to student (R15)
    const reg1 = await ctx.req(`/api/events/${evOpen.json.event.id}/register`, {
      method: 'POST',
      token: tokS1,
      body: validPayload,
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg1.json.registration.verification, 'pending');
    assert.equal(reg1.json.registration.review_method, null);
    assert.equal(reg1.json.registration.declaration_version, 'v1');
    assert.ok(reg1.json.registration.declaration_accepted_at);
    assert.equal(reg1.json.registration.auto_check, undefined);
    assert.equal(reg1.json.registration.id_card_image, undefined);

    // R6: duplicate submission while pending -> 409
    assert.equal((await ctx.req(`/api/events/${evOpen.json.event.id}/register`, { method: 'POST', token: tokS1, body: validPayload })).status, 409);

    // Student 2 registers too (with PNG image)
    const reg2 = await ctx.req(`/api/events/${evOpen.json.event.id}/register`, {
      method: 'POST',
      token: tokS2,
      body: {
        ...validPayload,
        student_name: 'Student Two',
        id_card_name: 'Student Two',
        college_id_number: 'GM-02',
        id_card_image: SAMPLE_PNG,
      },
    });
    assert.equal(reg2.status, 201);
    assert.equal(reg2.json.registration.verification, 'pending');

    // Organizer A lists registrations (has auto_check, excludes id_card_image) and views ID card
    const orgRegs = await ctx.req(`/api/organizer/events/${evOpen.json.event.id}/registrations`, { token: tokA });
    assert.equal(orgRegs.status, 200);
    assert.equal(orgRegs.json.registrations.length, 2);
    assert.ok(orgRegs.json.registrations[0].auto_check);
    assert.equal(orgRegs.json.registrations[0].id_card_image, undefined);

    const idCard = await ctx.req(`/api/organizer/registrations/${reg1.json.registration.id}/id-card`, { token: tokA });
    assert.equal(idCard.status, 200);
    assert.equal(idCard.json.image, SAMPLE_JPEG);

    // Organizer B (different college) gets 404 on every organizer endpoint for College A
    assert.equal((await ctx.req(`/api/organizer/events/${evOpen.json.event.id}/registrations`, { token: tokB })).status, 404);
    assert.equal((await ctx.req(`/api/organizer/registrations/${reg1.json.registration.id}/id-card`, { token: tokB })).status, 404);
    assert.equal((await ctx.req(`/api/organizer/registrations/${reg1.json.registration.id}/review`, { method: 'POST', token: tokB, body: { decision: 'approve' } })).status, 404);
    assert.equal((await ctx.req(`/api/organizer/events/${evOpen.json.event.id}/review-bulk`, { method: 'POST', token: tokB, body: { ids: [reg1.json.registration.id] } })).status, 404);

    // R11: reject requires a non-empty reason
    assert.equal((await ctx.req(`/api/organizer/registrations/${reg1.json.registration.id}/review`, { method: 'POST', token: tokA, body: { decision: 'reject', reason: '   ' } })).status, 400);

    const rejected = await ctx.req(`/api/organizer/registrations/${reg1.json.registration.id}/review`, {
      method: 'POST',
      token: tokA,
      body: { decision: 'reject', reason: 'Photo is blurry' },
    });
    assert.equal(rejected.status, 200);

    // R12: rejected student resubmits -> resets reject_reason
    const resub = await ctx.req(`/api/events/${evOpen.json.event.id}/register`, {
      method: 'POST',
      token: tokS1,
      body: { ...validPayload, id_card_image: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=' },
    });
    assert.equal(resub.status, 200);
    assert.equal(resub.json.registration.verification, 'pending');
    assert.equal(resub.json.registration.reject_reason, null);

    // R16: once Student 2 is confirmed (paid), single review returns 409 and bulk-approve skips Student 2
    ctx.db
      .prepare("UPDATE registrations SET status = 'confirmed', verification = 'approved' WHERE id = ?")
      .run(reg2.json.registration.id);

    const lockedReview = await ctx.req(`/api/organizer/registrations/${reg2.json.registration.id}/review`, {
      method: 'POST',
      token: tokA,
      body: { decision: 'reject', reason: 'Too late' },
    });
    assert.equal(lockedReview.status, 409);

    const bulk = await ctx.req(`/api/organizer/events/${evOpen.json.event.id}/review-bulk`, {
      method: 'POST',
      token: tokA,
      body: { ids: [reg1.json.registration.id, reg2.json.registration.id] },
    });
    assert.equal(bulk.status, 200);
    assert.equal(bulk.json.approved, 1);
  } finally {
    await ctx.close();
  }
});

test('Auto-approval succeeds (R8) with mocked Gemini match and stores SHA-256 hash', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');
  const ctx = await startTestServer({
    nowFn: () => fixedNow,
    geminiApiKey: 'test-key-present',
    readIdCardFn: async () => ({
      data: {
        is_college_id: true,
        readable: true,
        name: 'Meera Nair',
        college_name: 'Delta Institute of Technology',
        id_number: 'DT 2026 88',
        confidence: 0.95,
      },
    }),
  });

  try {
    const org = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'organizer', name: 'Org', email: 'org@auto.local', password: 'password123', college: { name: 'Delta College', city: 'Kochi' } },
    });
    const stu = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Meera Nair', email: 'meera@auto.local', password: 'password123' },
    });
    const ev = await ctx.req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Auto Event',
        venue: 'Main Stage',
        starts_at: '2026-12-15T10:00:00.000Z',
        ends_at: '2026-12-15T16:00:00.000Z',
        price: 0,
        capacity: 50,
      },
    });

    const res = await ctx.req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: stu.json.token,
      body: {
        student_name: 'Meera Nair',
        id_card_name: 'Meera Nair',
        student_college: 'Delta College of Engineering',
        college_id_number: 'DT-2026-88',
        college_address: 'Campus Lane',
        id_card_image: SAMPLE_JPEG,
        accept_declaration: true,
      },
    });

    assert.equal(res.status, 201);
    assert.equal(res.json.registration.verification, 'approved');
    assert.equal(res.json.registration.review_method, 'auto');
    assert.equal(res.json.registration.auto_check, undefined);

    const row = ctx.db.prepare('SELECT id_image_hash FROM registrations WHERE id = ?').get(res.json.registration.id);
    assert.equal(row.id_image_hash, crypto.createHash('sha256').update(SAMPLE_JPEG).digest('hex'));
  } finally {
    await ctx.close();
  }
});
