import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import {
  createRazorpayOrder,
  generateTicketCode,
  TICKET_CODE_RE,
  verifyRazorpaySignature,
} from '../src/services/payments.js';

const TEST_SECRET = 'test-only-jwt-secret-value';
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

async function startTestServer({
  nowFn,
  razorpayKeyId = 'rzp_test_unit_id',
  razorpayKeySecret = 'rzp_test_unit_secret',
  createOrderFn,
  fetchImpl,
} = {}) {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    geminiApiKey: '',
    razorpayKeyId,
    razorpayKeySecret,
    createOrderFn,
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

function signRazorpay(orderId, paymentId, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

test('Payments unit helpers: ticket format, HMAC signature check, and Razorpay REST order', async () => {
  for (let i = 0; i < 10; i += 1) {
    assert.match(generateTicketCode(), TICKET_CODE_RE);
  }

  const sig = signRazorpay('order_123', 'pay_456', 'secret_xyz');
  assert.equal(
    verifyRazorpaySignature({
      orderId: 'order_123',
      paymentId: 'pay_456',
      signature: sig,
      keySecret: 'secret_xyz',
    }),
    true
  );
  assert.equal(
    verifyRazorpaySignature({
      orderId: 'order_123',
      paymentId: 'pay_456',
      signature: sig.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')),
      keySecret: 'secret_xyz',
    }),
    false
  );
  assert.equal(
    verifyRazorpaySignature({
      orderId: 'order_123',
      paymentId: 'pay_456',
      signature: 'short',
      keySecret: 'secret_xyz',
    }),
    false
  );

  // Verify Basic Auth, paise conversion, and INR currency on createRazorpayOrder
  const order = await createRazorpayOrder({
    amountInRupees: 499,
    receipt: 'reg_7',
    notes: { event_id: '1' },
    keyId: 'rzp_id',
    keySecret: 'rzp_sec',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.razorpay.com/v1/orders');
      assert.equal(
        init.headers.Authorization,
        'Basic ' + Buffer.from('rzp_id:rzp_sec').toString('base64')
      );
      const sent = JSON.parse(init.body);
      assert.equal(sent.amount, 49900);
      assert.equal(sent.currency, 'INR');
      assert.equal(sent.receipt, 'reg_7');
      return {
        ok: true,
        async json() {
          return { id: 'order_mock_1', amount: 49900, currency: 'INR' };
        },
      };
    },
  });
  assert.equal(order.id, 'order_mock_1');

  await assert.rejects(
    () =>
      createRazorpayOrder({
        amountInRupees: 100,
        receipt: 'reg_8',
        keyId: 'rzp_id',
        keySecret: 'rzp_sec',
        fetchImpl: async () => ({
          ok: false,
          status: 400,
          async json() {
            return { error: { description: 'Bad key' } };
          },
        }),
      }),
    (err) => err.status === 502 && err.message === 'Bad key'
  );
});

test('Free confirmation, paid Razorpay flow, invalid signature, 403 before approval, isolation, and check-in', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');
  const rzpSecret = 'rzp_test_unit_secret';
  const rzpId = 'rzp_test_unit_id';

  const ctx = await startTestServer({
    nowFn: () => fixedNow,
    razorpayKeyId: rzpId,
    razorpayKeySecret: rzpSecret,
    fetchImpl: async (_url, init) => {
      const parsed = JSON.parse(init.body);
      return {
        ok: true,
        async json() {
          return {
            id: `order_${parsed.receipt}`,
            amount: parsed.amount,
            currency: parsed.currency,
          };
        },
      };
    },
  });

  try {
    const orgA = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org A',
        email: 'orga@p3.local',
        password: 'password123',
        college: { name: 'College Alpha', city: 'CityA' },
      },
    });
    const orgB = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org B',
        email: 'orgb@p3.local',
        password: 'password123',
        college: { name: 'College Beta', city: 'CityB' },
      },
    });
    const stu1 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student One', email: 's1@p3.local', password: 'password123' },
    });
    const stu2 = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Student Two', email: 's2@p3.local', password: 'password123' },
    });

    const tokA = orgA.json.token;
    const tokB = orgB.json.token;
    const tokS1 = stu1.json.token;
    const tokS2 = stu2.json.token;

    const freeEv = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        name: 'Free Seminar',
        venue: 'Room 101',
        starts_at: '2026-12-15T10:00:00.000Z',
        ends_at: '2026-12-15T12:00:00.000Z',
        price: 0,
        capacity: 10,
      },
    });
    const paidEv = await ctx.req('/api/events', {
      method: 'POST',
      token: tokA,
      body: {
        name: 'Paid Hackathon',
        venue: 'Main Audi',
        starts_at: '2026-12-16T10:00:00.000Z',
        ends_at: '2026-12-16T18:00:00.000Z',
        price: 299,
        capacity: 10,
      },
    });

    const baseReg = {
      student_name: 'Student One',
      id_card_name: 'Student One',
      student_college: 'Gamma College',
      college_id_number: 'GM-101',
      college_address: 'Campus Road',
      id_card_image: SAMPLE_JPEG,
      accept_declaration: true,
    };

    const freeReg = await ctx.req(`/api/events/${freeEv.json.event.id}/register`, {
      method: 'POST',
      token: tokS1,
      body: baseReg,
    });
    const paidReg = await ctx.req(`/api/events/${paidEv.json.event.id}/register`, {
      method: 'POST',
      token: tokS1,
      body: baseReg,
    });
    const stu2Reg = await ctx.req(`/api/events/${paidEv.json.event.id}/register`, {
      method: 'POST',
      token: tokS2,
      body: {
        ...baseReg,
        student_name: 'Student Two',
        id_card_name: 'Student Two',
        college_id_number: 'GM-202',
      },
    });

    // R12: pay before approval -> 403
    const earlyPay = await ctx.req(`/api/registrations/${paidReg.json.registration.id}/pay`, {
      method: 'POST',
      token: tokS1,
    });
    assert.equal(earlyPay.status, 403);

    // Organizer approves Student 1's registrations
    assert.equal(
      (await ctx.req(`/api/organizer/registrations/${freeReg.json.registration.id}/review`, {
        method: 'POST',
        token: tokA,
        body: { decision: 'approve' },
      })).status,
      200
    );
    assert.equal(
      (await ctx.req(`/api/organizer/registrations/${paidReg.json.registration.id}/review`, {
        method: 'POST',
        token: tokA,
        body: { decision: 'approve' },
      })).status,
      200
    );

    // Another student cannot pay for Student 1's registration (404)
    assert.equal(
      (await ctx.req(`/api/registrations/${paidReg.json.registration.id}/pay`, {
        method: 'POST',
        token: tokS2,
      })).status,
      404
    );

    // Free event confirms immediately with EVF-XXXXXXXX ticket code and no auto_check
    const freePay = await ctx.req(`/api/registrations/${freeReg.json.registration.id}/pay`, {
      method: 'POST',
      token: tokS1,
    });
    assert.equal(freePay.status, 200);
    assert.equal(freePay.json.free, true);
    assert.equal(freePay.json.registration.status, 'confirmed');
    assert.equal(freePay.json.registration.amount, 0);
    assert.match(freePay.json.registration.ticket_code, TICKET_CODE_RE);
    assert.equal(freePay.json.registration.auto_check, undefined);

    // Paid event creates Razorpay order in paise (INR)
    const paidOrder = await ctx.req(`/api/registrations/${paidReg.json.registration.id}/pay`, {
      method: 'POST',
      token: tokS1,
    });
    assert.equal(paidOrder.status, 200);
    assert.equal(paidOrder.json.free, false);
    assert.equal(paidOrder.json.key_id, rzpId);
    assert.equal(paidOrder.json.amount, 29900);
    assert.equal(paidOrder.json.currency, 'INR');
    assert.equal(paidOrder.json.order_id, `order_reg_${paidReg.json.registration.id}`);

    // Invalid signature -> 400 and does NOT confirm
    const badVerify = await ctx.req('/api/payments/verify', {
      method: 'POST',
      token: tokS1,
      body: {
        registration_id: paidReg.json.registration.id,
        razorpay_order_id: paidOrder.json.order_id,
        razorpay_payment_id: 'pay_test_999',
        razorpay_signature: 'invalid_signature',
      },
    });
    assert.equal(badVerify.status, 400);

    // Mismatched order_id -> 400
    const badOrderVerify = await ctx.req('/api/payments/verify', {
      method: 'POST',
      token: tokS1,
      body: {
        registration_id: paidReg.json.registration.id,
        razorpay_order_id: 'order_wrong',
        razorpay_payment_id: 'pay_test_999',
        razorpay_signature: signRazorpay('order_wrong', 'pay_test_999', rzpSecret),
      },
    });
    assert.equal(badOrderVerify.status, 400);

    // Valid signature -> confirms with EVF-XXXXXXXX ticket code
    const validSig = signRazorpay(paidOrder.json.order_id, 'pay_test_999', rzpSecret);
    const verified = await ctx.req('/api/payments/verify', {
      method: 'POST',
      token: tokS1,
      body: {
        registration_id: paidReg.json.registration.id,
        razorpay_order_id: paidOrder.json.order_id,
        razorpay_payment_id: 'pay_test_999',
        razorpay_signature: validSig,
      },
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.json.registration.status, 'confirmed');
    assert.equal(verified.json.registration.amount, 299);
    assert.equal(verified.json.registration.razorpay_payment_id, 'pay_test_999');
    assert.match(verified.json.registration.ticket_code, TICKET_CODE_RE);
    assert.equal(verified.json.registration.auto_check, undefined);

    // Idempotent second verify keeps exact same ticket_code
    const verifiedAgain = await ctx.req('/api/payments/verify', {
      method: 'POST',
      token: tokS1,
      body: {
        registration_id: paidReg.json.registration.id,
        razorpay_order_id: paidOrder.json.order_id,
        razorpay_payment_id: 'pay_test_999',
        razorpay_signature: validSig,
      },
    });
    assert.equal(verifiedAgain.status, 200);
    assert.equal(verifiedAgain.json.registration.ticket_code, verified.json.registration.ticket_code);

    // GET /api/my/registrations returns only Student 1's own rows without auto_check
    const myS1 = await ctx.req('/api/my/registrations', { token: tokS1 });
    assert.equal(myS1.status, 200);
    assert.equal(myS1.json.registrations.length, 2);
    assert.ok(myS1.json.registrations.every((r) => r.auto_check === undefined));

    const myS2 = await ctx.req('/api/my/registrations', { token: tokS2 });
    assert.equal(myS2.status, 200);
    assert.equal(myS2.json.registrations.length, 1);
    assert.equal(myS2.json.registrations[0].id, stu2Reg.json.registration.id);

    // R17 Gate check-in: Organizer B (wrong college) gets 404; invalid/empty rejected; first succeeds; second returns 409
    const paidTicket = verified.json.registration.ticket_code;
    assert.equal(
      (await ctx.req('/api/organizer/checkin', {
        method: 'POST',
        token: tokA,
        body: { ticket_code: '   ' },
      })).status,
      400
    );
    assert.equal(
      (await ctx.req('/api/organizer/checkin', {
        method: 'POST',
        token: tokA,
        body: { ticket_code: 'EVF-00000000' },
      })).status,
      404
    );
    assert.equal(
      (await ctx.req('/api/organizer/checkin', {
        method: 'POST',
        token: tokB,
        body: { ticket_code: paidTicket },
      })).status,
      404
    );

    const checkIn1 = await ctx.req('/api/organizer/checkin', {
      method: 'POST',
      token: tokA,
      body: { ticket_code: paidTicket.toLowerCase() },
    });
    assert.equal(checkIn1.status, 200);
    assert.equal(checkIn1.json.checked_in, 1);
    assert.equal(checkIn1.json.ticket_code, paidTicket);
    assert.match(checkIn1.json.message, /Student One/);

    const checkIn2 = await ctx.req('/api/organizer/checkin', {
      method: 'POST',
      token: tokA,
      body: { ticket_code: paidTicket },
    });
    assert.equal(checkIn2.status, 409);
    assert.match(checkIn2.json.error, /already checked in/i);
  } finally {
    await ctx.close();
  }
});

test('Paid event returns 503 when Razorpay keys are missing', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');
  const ctx = await startTestServer({
    nowFn: () => fixedNow,
    razorpayKeyId: '',
    razorpayKeySecret: '',
  });

  try {
    const org = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org',
        email: 'org@nokey.local',
        password: 'password123',
        college: { name: 'NoKey College', city: 'CityN' },
      },
    });
    const stu = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Stu', email: 'stu@nokey.local', password: 'password123' },
    });
    const ev = await ctx.req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Paid Ev',
        venue: 'Hall',
        starts_at: '2026-12-15T10:00:00.000Z',
        ends_at: '2026-12-15T12:00:00.000Z',
        price: 150,
        capacity: 5,
      },
    });
    const reg = await ctx.req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: stu.json.token,
      body: {
        student_name: 'Stu',
        id_card_name: 'Stu',
        student_college: 'NoKey College',
        college_id_number: 'NK-1',
        college_address: 'Addr',
        id_card_image: SAMPLE_JPEG,
        accept_declaration: true,
      },
    });
    await ctx.req(`/api/organizer/registrations/${reg.json.registration.id}/review`, {
      method: 'POST',
      token: org.json.token,
      body: { decision: 'approve' },
    });

    const payRes = await ctx.req(`/api/registrations/${reg.json.registration.id}/pay`, {
      method: 'POST',
      token: stu.json.token,
    });
    assert.equal(payRes.status, 503);
  } finally {
    await ctx.close();
  }
});
