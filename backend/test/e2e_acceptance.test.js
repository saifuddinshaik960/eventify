import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { TICKET_CODE_RE } from '../src/services/payments.js';

const TEST_SECRET = 'e2e-acceptance-jwt-secret';
const RZP_ID = 'rzp_test_e2e_id';
const RZP_SECRET = 'rzp_test_e2e_secret';
const IMG_1 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/1';
const IMG_2 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2';
const IMG_3 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/3';

function signRzp(orderId, paymentId, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

async function createE2EContext({ geminiApiKey = 'e2e-gemini-key', readIdCardFn, nowFn } = {}) {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    geminiApiKey,
    razorpayKeyId: RZP_ID,
    razorpayKeySecret: RZP_SECRET,
    readIdCardFn,
    fetchImpl: async (_url, init) => {
      const sent = JSON.parse(init.body);
      return {
        ok: true,
        async json() {
          return {
            id: `order_${sent.receipt}`,
            amount: sent.amount,
            currency: sent.currency,
          };
        },
      };
    },
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 100 }),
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
    return { status: res.statusCode, json: text ? JSON.parse(text) : null };
  }

  return { db, req, close: async () => db.close() };
}

test('Section 9 End-to-End Acceptance Test (Steps 1–10 with Gemini key, Step 11 without GEMINI_API_KEY)', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');

  // Mock Gemini reading based on which image is submitted
  const ctx = await createE2EContext({
    nowFn: () => fixedNow,
    geminiApiKey: 'e2e-gemini-key',
    readIdCardFn: async (dataUrl) => {
      if (dataUrl === IMG_1) {
        return {
          data: {
            is_college_id: true,
            readable: true,
            name: 'Student One',
            college_name: 'College X Institute of Technology',
            id_number: 'CX-1001',
            confidence: 0.94,
          },
        };
      }
      if (dataUrl === IMG_2) {
        return {
          data: {
            is_college_id: true,
            readable: true,
            name: 'Different Card Name',
            college_name: 'College X',
            id_number: 'CX-2002',
            confidence: 0.91,
          },
        };
      }
      return {
        data: {
          is_college_id: true,
          readable: true,
          name: 'Student Three',
          college_name: 'College X',
          id_number: 'CX-1001',
          confidence: 0.92,
        },
      };
    },
  });

  try {
    // 1. Organizer A signs up with College X and creates a paid event starting soon
    const orgA = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Organizer A',
        email: 'orga@e2e.local',
        password: 'password123',
        college: { name: 'College X', city: 'CityX' },
      },
    });
    assert.equal(orgA.status, 201);
    const tokA = orgA.json.token;

    const evRes = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        name: 'Paid Tech Fest',
        category: 'Hackathon',
        venue: 'Main Auditorium',
        starts_at: '2026-12-11T10:00:00.000Z',
        ends_at: '2026-12-11T18:00:00.000Z',
        price: 350,
        capacity: 50,
      },
    });
    assert.equal(evRes.status, 201);
    const eventId = evRes.json.event.id;

    // 2. Unauthenticated visitor finds the event via public search
    const pub = await ctx.req('/api/public/events?q=College%20X');
    assert.equal(pub.status, 200);
    assert.equal(pub.json.events.length, 1);
    assert.equal(pub.json.events[0].id, eventId);
    assert.equal(pub.json.events[0].revenue, undefined);

    // 3. Student 1 signs up, opens event, submits matching details + declaration v1 -> auto-approved
    const stu1 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student One', email: 's1@e2e.local', password: 'password123' },
    });
    const tokS1 = stu1.json.token;
    assert.equal((await ctx.req(`/api/events/${eventId}`, { token: tokS1 })).status, 200);

    const reg1 = await ctx.req(`/api/events/${eventId}/register`, {
      method: 'POST',
      token: tokS1,
      body: {
        student_name: 'Student One',
        id_card_name: 'Student One',
        student_college: 'College X',
        college_id_number: 'CX-1001',
        college_address: '10 College Road',
        id_card_image: IMG_1,
        accept_declaration: true,
      },
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg1.json.registration.verification, 'approved');
    assert.equal(reg1.json.registration.review_method, 'auto');
    assert.equal(reg1.json.registration.declaration_version, 'v1');
    assert.equal(reg1.json.registration.auto_check, undefined);

    // 4. Student 1 pays with Razorpay test payment -> ticket appears + organizer dashboard reflects it
    const order1 = await ctx.req(`/api/registrations/${reg1.json.registration.id}/pay`, {
      method: 'POST',
      token: tokS1,
    });
    assert.equal(order1.status, 200);
    assert.equal(order1.json.amount, 35000);

    const verify1 = await ctx.req('/api/payments/verify', {
      method: 'POST',
      token: tokS1,
      body: {
        registration_id: reg1.json.registration.id,
        razorpay_order_id: order1.json.order_id,
        razorpay_payment_id: 'pay_e2e_1',
        razorpay_signature: signRzp(order1.json.order_id, 'pay_e2e_1', RZP_SECRET),
      },
    });
    assert.equal(verify1.status, 200);
    assert.equal(verify1.json.registration.status, 'confirmed');
    const ticket1 = verify1.json.registration.ticket_code;
    assert.match(ticket1, TICKET_CODE_RE);

    const dash1 = await ctx.req('/api/organizer/events', { token: tokA });
    assert.equal(dash1.json.events[0].registered, 1);
    assert.equal(dash1.json.events[0].revenue, 350);

    // 5. Student 2 submits mismatched details -> pending + organizer sees flags
    const stu2 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student Two', email: 's2@e2e.local', password: 'password123' },
    });
    const tokS2 = stu2.json.token;

    const reg2 = await ctx.req(`/api/events/${eventId}/register`, {
      method: 'POST',
      token: tokS2,
      body: {
        student_name: 'Student Two',
        id_card_name: 'Student Two',
        student_college: 'College X',
        college_id_number: 'CX-2002',
        college_address: '20 College Road',
        id_card_image: IMG_2,
        accept_declaration: true,
      },
    });
    assert.equal(reg2.status, 201);
    assert.equal(reg2.json.registration.verification, 'pending');
    assert.equal(reg2.json.registration.auto_check, undefined);

    const orgList = await ctx.req(`/api/organizer/events/${eventId}/registrations`, { token: tokA });
    const s2OrgRow = orgList.json.registrations.find((r) => r.id === reg2.json.registration.id);
    const s2Auto = JSON.parse(s2OrgRow.auto_check);
    assert.ok(s2Auto.flags.length > 0);

    // 6. Organizer rejects Student 2 with reason -> Student 2 sees reason, fixes, resubmits -> organizer approves -> Student 2 pays
    const rej = await ctx.req(`/api/organizer/registrations/${reg2.json.registration.id}/review`, {
      method: 'POST',
      token: tokA,
      body: { decision: 'reject', reason: 'Name did not match ID card' },
    });
    assert.equal(rej.status, 200);

    const s2MyAfterReject = await ctx.req('/api/my/registrations', { token: tokS2 });
    assert.equal(s2MyAfterReject.json.registrations[0].verification, 'rejected');
    assert.equal(s2MyAfterReject.json.registrations[0].reject_reason, 'Name did not match ID card');

    const resub2 = await ctx.req(`/api/events/${eventId}/register`, {
      method: 'POST',
      token: tokS2,
      body: {
        student_name: 'Different Card Name',
        id_card_name: 'Different Card Name',
        student_college: 'College X',
        college_id_number: 'CX-2002',
        college_address: '20 College Road',
        id_card_image: IMG_2,
        accept_declaration: true,
      },
    });
    assert.equal(resub2.status, 200);
    assert.equal(resub2.json.registration.reject_reason, null);
    assert.equal(resub2.json.registration.verification, 'approved');

    const order2 = await ctx.req(`/api/registrations/${reg2.json.registration.id}/pay`, {
      method: 'POST',
      token: tokS2,
    });
    const verify2 = await ctx.req('/api/payments/verify', {
      method: 'POST',
      token: tokS2,
      body: {
        registration_id: reg2.json.registration.id,
        razorpay_order_id: order2.json.order_id,
        razorpay_payment_id: 'pay_e2e_2',
        razorpay_signature: signRzp(order2.json.order_id, 'pay_e2e_2', RZP_SECRET),
      },
    });
    assert.equal(verify2.status, 200);
    assert.equal(verify2.json.registration.status, 'confirmed');

    // 7. Student 3 submits same college ID number as Student 1 -> flagged as duplicate (pending)
    const stu3 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student Three', email: 's3@e2e.local', password: 'password123' },
    });
    const tokS3 = stu3.json.token;

    const reg3 = await ctx.req(`/api/events/${eventId}/register`, {
      method: 'POST',
      token: tokS3,
      body: {
        student_name: 'Student Three',
        id_card_name: 'Student Three',
        student_college: 'College X',
        college_id_number: 'CX-1001',
        college_address: '30 College Road',
        id_card_image: IMG_3,
        accept_declaration: true,
      },
    });
    assert.equal(reg3.status, 201);
    assert.equal(reg3.json.registration.verification, 'pending');

    const orgListAfter3 = await ctx.req(`/api/organizer/events/${eventId}/registrations`, { token: tokA });
    const s3OrgRow = orgListAfter3.json.registrations.find((r) => r.id === reg3.json.registration.id);
    const s3Auto = JSON.parse(s3OrgRow.auto_check);
    assert.ok(s3Auto.flags.some((f) => /already used/i.test(f)));

    // 8. Organizer checks in Student 1; second check-in returns already-used error (409)
    const ci1 = await ctx.req('/api/organizer/checkin', {
      method: 'POST',
      token: tokA,
      body: { ticket_code: ticket1 },
    });
    assert.equal(ci1.status, 200);
    assert.equal(ci1.json.checked_in, 1);

    const ci2 = await ctx.req('/api/organizer/checkin', {
      method: 'POST',
      token: tokA,
      body: { ticket_code: ticket1 },
    });
    assert.equal(ci2.status, 409);

    // 9. Organizer B (another college) gets 404 on College X's event, students, ID card, review, bulk, cover, check-in
    const orgB = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Organizer B',
        email: 'orgb@e2e.local',
        password: 'password123',
        college: { name: 'College Y', city: 'CityY' },
      },
    });
    const tokB = orgB.json.token;
    assert.equal((await ctx.req(`/api/organizer/events/${eventId}/registrations`, { token: tokB })).status, 404);
    assert.equal((await ctx.req(`/api/organizer/registrations/${reg1.json.registration.id}/id-card`, { token: tokB })).status, 404);
    assert.equal((await ctx.req(`/api/organizer/registrations/${reg3.json.registration.id}/review`, { method: 'POST', token: tokB, body: { decision: 'approve' } })).status, 404);
    assert.equal((await ctx.req(`/api/organizer/events/${eventId}/review-bulk`, { method: 'POST', token: tokB, body: { ids: [reg3.json.registration.id] } })).status, 404);
    assert.equal((await ctx.req(`/api/events/${eventId}/cover`, { method: 'POST', token: tokB, body: { cover_image: IMG_1 } })).status, 404);
    assert.equal((await ctx.req('/api/organizer/checkin', { method: 'POST', token: tokB, body: { ticket_code: ticket1 } })).status, 404);

    // 10. Student 3 calling pay before approval gets 403 and cannot read other students' registrations
    assert.equal((await ctx.req(`/api/registrations/${reg3.json.registration.id}/pay`, { method: 'POST', token: tokS3 })).status, 403);
    assert.equal((await ctx.req(`/api/registrations/${reg1.json.registration.id}/pay`, { method: 'POST', token: tokS3 })).status, 404);
    const myS3 = await ctx.req('/api/my/registrations', { token: tokS3 });
    assert.equal(myS3.json.registrations.length, 1);
    assert.equal(myS3.json.registrations[0].id, reg3.json.registration.id);
  } finally {
    await ctx.close();
  }

  // 11. Without GEMINI_API_KEY, every new registration stays pending
  const noKeyCtx = await createE2EContext({ geminiApiKey: '', nowFn: () => fixedNow });
  try {
    const org = await noKeyCtx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org NoKey',
        email: 'org@nokey2.local',
        password: 'password123',
        college: { name: 'College Z', city: 'CityZ' },
      },
    });
    const stu = await noKeyCtx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Stu Z', email: 'stuz@nokey2.local', password: 'password123' },
    });
    const ev = await noKeyCtx.req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'NoKey Event',
        venue: 'Hall Z',
        starts_at: '2026-12-11T10:00:00Z',
        ends_at: '2026-12-11T12:00:00Z',
        price: 0,
        capacity: 20,
      },
    });
    const reg = await noKeyCtx.req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: stu.json.token,
      body: {
        student_name: 'Stu Z',
        id_card_name: 'Stu Z',
        student_college: 'College Z',
        college_id_number: 'CZ-1',
        college_address: 'Address Z',
        id_card_image: IMG_1,
        accept_declaration: true,
      },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.registration.verification, 'pending');
  } finally {
    await noKeyCtx.close();
  }
});
