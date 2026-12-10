import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertPlaceholders,
  createDbAdapter,
  initDb,
} from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { createEmailService } from '../src/services/email.js';
import { createMediaService } from '../src/services/media.js';
import { verifyWebhookSignature } from '../src/services/payments.js';
import { createRawRequester } from './helpers/httpRequester.js';

const TEST_SECRET = 'phase2-infra-test-secret';
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

test('PostgreSQL placeholder converter and Pool adapter translate ? params, inserts, and transactions', async () => {
  assert.equal(
    convertPlaceholders("SELECT * FROM users WHERE LOWER(email) = ? AND name != '?'"),
    "SELECT * FROM users WHERE LOWER(email) = $1 AND name != '?'"
  );

  const calls = [];
  let released = false;
  const fakeClient = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/^INSERT INTO users/i.test(sql)) {
        return { rows: [{ id: 42 }], rowCount: 1 };
      }
      if (/^SELECT/i.test(sql)) {
        return { rows: [{ id: 42, name: 'Test' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {
      released = true;
    },
  };
  const fakePool = {
    async connect() {
      return fakeClient;
    },
    async query(sql, params = []) {
      calls.push({ sql, params });
      return { rows: [{ ok: 1 }], rowCount: 1 };
    },
  };

  const adapter = createDbAdapter({ dialect: 'postgres', pool: fakePool });
  const row = await adapter.get('SELECT ? AS ok', 1);
  assert.equal(row.ok, 1);

  const txResult = await adapter.transaction(async (tx) => {
    const ins = await tx.run('INSERT INTO users (name) VALUES (?)', 'A');
    assert.equal(ins.lastInsertRowid, 42);
    return ins.lastInsertRowid;
  });

  assert.equal(txResult, 42);
  assert.equal(released, true);
  assert.equal(calls[1].sql, 'BEGIN');
  assert.match(calls[2].sql, /VALUES \(\$1\) RETURNING id$/);
  assert.equal(calls[3].sql, 'COMMIT');
});

test('Cloudinary media service stores cover & ID URLs in designated folders when configured and falls back cleanly otherwise', async () => {
  const disabled = createMediaService({ cloudinaryUrl: '', cloudName: '', apiKey: '', apiSecret: '' });
  assert.equal(disabled.enabled, false);
  assert.deepEqual(await disabled.uploadCoverImage(SAMPLE_JPEG), {
    url: SAMPLE_JPEG,
    public_id: null,
  });

  const uploads = [];
  const mockedMedia = createMediaService({
    uploader: {
      async upload(dataUrl, options) {
        uploads.push({ dataUrl, options });
        return {
          secure_url: `https://res.cloudinary.com/demo/image/upload/${options.folder}/asset_${uploads.length}.jpg`,
          public_id: `${options.folder}/asset_${uploads.length}`,
        };
      },
    },
  });

  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    mediaService: mockedMedia,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
    nowFn: () => Date.parse('2026-12-10T09:00:00Z'),
  });
  const req = createRawRequester(app);

  try {
    const org = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Media Org',
        email: 'org@media.local',
        password: 'password123',
        college: { name: 'Media College', city: 'Nellore' },
      },
    });
    const ev = await req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Cloudinary Event',
        venue: 'Hall',
        starts_at: '2026-12-20T10:00:00Z',
        ends_at: '2026-12-20T14:00:00Z',
        price: 0,
        capacity: 10,
        cover_image: SAMPLE_JPEG,
      },
    });

    assert.equal(ev.status, 201);
    assert.equal(uploads[0].options.folder, 'eventify/covers');
    assert.match(ev.json.event.cover_image, /^https:\/\/res\.cloudinary\.com\/.*eventify\/covers/);

    const stu = await req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Stu Media', email: 'stu@media.local', password: 'password123' },
    });
    const reg = await req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: stu.json.token,
      body: {
        student_name: 'Stu Media',
        id_card_name: 'Stu Media',
        student_college: 'Media College',
        college_id_number: 'MC-101',
        college_address: 'Nellore',
        id_card_image: SAMPLE_JPEG,
        accept_declaration: true,
      },
    });
    assert.equal(reg.status, 201);
    assert.equal(uploads[1].options.folder, 'eventify/id-cards');

    const card = await req(`/api/organizer/registrations/${reg.json.registration.id}/id-card`, {
      token: org.json.token,
    });
    assert.equal(card.status, 200);
    assert.match(card.json.image, /^https:\/\/res\.cloudinary\.com\/.*eventify\/id-cards/);
  } finally {
    db.close();
  }
});

test('verifyWebhookSignature, POST /api/webhooks/razorpay, and non-blocking Brevo confirmation email', async () => {
  const webhookSecret = 'whsec_test_secret_123';
  const rzpSecret = 'rzp_test_secret_abc';
  const sampleRaw = Buffer.from(JSON.stringify({ event: 'payment.captured' }), 'utf8');
  const validSig = crypto.createHmac('sha256', webhookSecret).update(sampleRaw).digest('hex');

  assert.equal(verifyWebhookSignature({ rawBody: sampleRaw, signature: validSig, webhookSecret }), true);
  assert.equal(verifyWebhookSignature({ rawBody: sampleRaw, signature: 'bad', webhookSecret }), false);
  assert.equal(verifyWebhookSignature({ rawBody: sampleRaw, signature: '', webhookSecret }), false);

  const sentEmails = [];
  let failEmail = false;
  const mockedEmail = createEmailService({
    senderEmail: 'tickets@campus.example',
    senderName: 'Campus Tickets',
    client: {
      transactionalEmails: {
        async sendTransacEmail(payload) {
          if (failEmail) {
            throw new Error('Brevo temporary outage');
          }
          sentEmails.push(payload);
          return { messageId: 'msg_123' };
        },
      },
    },
  });

  const db = initDb(':memory:');
  let orderCounter = 0;
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    razorpayKeyId: 'rzp_test_id',
    razorpayKeySecret: rzpSecret,
    razorpayWebhookSecret: webhookSecret,
    emailService: mockedEmail,
    createOrderFn: async ({ amountInRupees }) => ({
      id: `order_wh_${++orderCounter}`,
      amount: amountInRupees * 100,
      currency: 'INR',
    }),
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
    nowFn: () => Date.parse('2026-12-10T09:00:00Z'),
  });
  const req = createRawRequester(app);

  try {
    const org = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'WH Org',
        email: 'org@wh.local',
        password: 'password123',
        college: { name: 'WH College', city: 'Nellore' },
      },
    });
    const ev = await req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Webhook Summit',
        venue: 'Main Auditorium',
        starts_at: '2026-12-21T10:00:00Z',
        ends_at: '2026-12-21T14:00:00Z',
        price: 199,
        capacity: 5,
      },
    });
    const s1 = await req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Webhook Student', email: 's1@wh.local', password: 'password123' },
    });
    const s2 = await req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Resilient Student', email: 's2@wh.local', password: 'password123' },
    });

    const baseReg = {
      student_college: 'WH College',
      college_address: 'Nellore',
      id_card_image: SAMPLE_JPEG,
      accept_declaration: true,
    };
    const r1 = await req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: s1.json.token,
      body: { ...baseReg, student_name: 'Webhook Student', id_card_name: 'Webhook Student', college_id_number: 'WH-1' },
    });
    const r2 = await req(`/api/events/${ev.json.event.id}/register`, {
      method: 'POST',
      token: s2.json.token,
      body: { ...baseReg, student_name: 'Resilient Student', id_card_name: 'Resilient Student', college_id_number: 'WH-2' },
    });
    await req(`/api/organizer/events/${ev.json.event.id}/review-bulk`, {
      method: 'POST',
      token: org.json.token,
      body: { ids: [r1.json.registration.id, r2.json.registration.id] },
    });

    const o1 = await req(`/api/registrations/${r1.json.registration.id}/pay`, { method: 'POST', token: s1.json.token });
    const o2 = await req(`/api/registrations/${r2.json.registration.id}/pay`, { method: 'POST', token: s2.json.token });

    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_wh_001',
            order_id: o1.json.order_id,
            notes: { registration_id: String(r1.json.registration.id) },
          },
        },
      },
    });
    const webhookSig = crypto.createHmac('sha256', webhookSecret).update(webhookBody).digest('hex');

    // Invalid signature -> 400 and state stays pending
    const badWh = await req('/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'wrong_sig' },
      rawBody: webhookBody,
    });
    assert.equal(badWh.status, 400);
    assert.equal(
      db.prepare('SELECT status FROM registrations WHERE id = ?').get(r1.json.registration.id).status,
      'pending'
    );

    // Valid signature -> 200 confirmed + confirmation email dispatched (after 2 bulk-approval review emails)
    const goodWh = await req('/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': webhookSig },
      rawBody: webhookBody,
    });
    assert.equal(goodWh.status, 200);
    assert.equal(goodWh.json.registration.status, 'confirmed');
    assert.match(goodWh.json.registration.ticket_code, /^EVF-[0-9A-F]{8}$/);
    assert.equal(sentEmails.length, 3);
    assert.equal(sentEmails[2].to[0].email, 's1@wh.local');
    assert.match(sentEmails[2].textContent, new RegExp(goodWh.json.registration.ticket_code));
    assert.match(sentEmails[2].textContent, /Main Auditorium/);

    // Duplicate webhook -> idempotent 200, same ticket code, no duplicate confirmation email
    const dupWh = await req('/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': webhookSig },
      rawBody: webhookBody,
    });
    assert.equal(dupWh.status, 200);
    assert.equal(dupWh.json.registration.ticket_code, goodWh.json.registration.ticket_code);
    assert.equal(sentEmails.length, 3);

    // Brevo failure NEVER rolls back payment verification
    failEmail = true;
    const pay2Sig = crypto.createHmac('sha256', rzpSecret).update(`${o2.json.order_id}|pay_direct_2`).digest('hex');
    const v2 = await req('/api/payments/verify', {
      method: 'POST',
      token: s2.json.token,
      body: {
        registration_id: r2.json.registration.id,
        razorpay_order_id: o2.json.order_id,
        razorpay_payment_id: 'pay_direct_2',
        razorpay_signature: pay2Sig,
      },
    });
    assert.equal(v2.status, 200);
    assert.equal(v2.json.registration.status, 'confirmed');
    assert.match(v2.json.registration.ticket_code, /^EVF-[0-9A-F]{8}$/);
  } finally {
    db.close();
  }
});
