import test from 'node:test';
import assert from 'node:assert/strict';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { sanitizeCsvCell } from '../src/lib/validation.js';
import { createEmailService } from '../src/services/email.js';
import { createRawRequester } from './helpers/httpRequester.js';

const TEST_SECRET = 'phase3-workflows-test-secret';
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

test('Organizer PATCH /api/events/:id, POST /api/events/:id/cancel, CSV export formula safety, and review emails', async () => {
  assert.equal(sanitizeCsvCell('=1+1'), `"'=1+1"`);
  assert.equal(sanitizeCsvCell(' +CMD()'), `"' +CMD()"`);
  assert.equal(sanitizeCsvCell('-2*3'), `"'-2*3"`);
  assert.equal(sanitizeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`);
  assert.equal(sanitizeCsvCell('Normal "Text"'), '"Normal ""Text"""');

  const sentEmails = [];
  const emailService = createEmailService({
    senderEmail: 'updates@campus.example',
    senderName: 'Campus Updates',
    client: {
      transactionalEmails: {
        async sendTransacEmail(payload) {
          sentEmails.push(payload);
          return { messageId: `msg_${sentEmails.length}` };
        },
      },
    },
  });

  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    emailService,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
    nowFn: () => Date.parse('2026-12-10T09:00:00Z'),
  });
  const req = createRawRequester(app);

  try {
    const orgA = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org A',
        email: 'orga@p3.local',
        password: 'password123',
        college: { name: 'College A', city: 'Nellore' },
      },
    });
    const orgB = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org B',
        email: 'orgb@p3.local',
        password: 'password123',
        college: { name: 'College B', city: 'Tirupati' },
      },
    });
    const stu1 = await req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: '=EvilStu', email: 's1@p3.local', password: 'password123' },
    });
    const stu2 = await req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Safe Stu', email: 's2@p3.local', password: 'password123' },
    });

    const created = await req('/api/events', {
      method: 'POST',
      token: orgA.json.token,
      body: {
        name: 'Initial Summit',
        venue: 'Room 1',
        category: 'Workshop',
        starts_at: '2026-12-20T10:00:00Z',
        ends_at: '2026-12-20T14:00:00Z',
        price: 0,
        capacity: 10,
      },
    });
    const evId = created.json.event.id;

    // Cross-college organizer gets 404; participant gets 403
    assert.equal(
      (await req(`/api/events/${evId}`, { method: 'PATCH', token: orgB.json.token, body: { name: 'Hack' } })).status,
      404
    );
    assert.equal(
      (await req(`/api/events/${evId}`, { method: 'PATCH', token: stu1.json.token, body: { name: 'Hack' } })).status,
      403
    );
    assert.equal(
      (await req(`/api/events/${evId}/cancel`, { method: 'POST', token: orgB.json.token })).status,
      404
    );
    assert.equal(
      (await req(`/api/events/${evId}/cancel`, { method: 'POST', token: stu1.json.token })).status,
      403
    );

    // Valid PATCH updates fields cleanly
    const patched = await req(`/api/events/${evId}`, {
      method: 'PATCH',
      token: orgA.json.token,
      body: { name: 'Updated Summit', venue: 'Main Auditorium', capacity: 25 },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.event.name, 'Updated Summit');
    assert.equal(patched.json.event.venue, 'Main Auditorium');
    assert.equal(patched.json.event.capacity, 25);

    // Register two students (goes to pending since GEMINI_API_KEY is unset)
    const r1 = await req(`/api/events/${evId}/register`, {
      method: 'POST',
      token: stu1.json.token,
      body: {
        student_name: '=CMD|calc',
        id_card_name: '-CMD|calc',
        student_college: '+College A',
        college_id_number: '@ID-1',
        college_address: 'Nellore',
        id_card_image: SAMPLE_JPEG,
        accept_declaration: true,
      },
    });
    const r2 = await req(`/api/events/${evId}/register`, {
      method: 'POST',
      token: stu2.json.token,
      body: {
        student_name: 'Safe Stu',
        id_card_name: 'Safe Stu',
        student_college: 'College A',
        college_id_number: 'ID-2',
        college_address: 'Nellore',
        id_card_image: SAMPLE_JPEG,
        accept_declaration: true,
      },
    });

    // Reject r1 with reason + Approve r2 -> dispatches review emails
    const rej = await req(`/api/organizer/registrations/${r1.json.registration.id}/review`, {
      method: 'POST',
      token: orgA.json.token,
      body: { decision: 'reject', reason: 'Use full legal name' },
    });
    assert.equal(rej.status, 200);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to[0].email, 's1@p3.local');
    assert.match(sentEmails[0].textContent, /Use full legal name/);

    const appv = await req(`/api/organizer/registrations/${r2.json.registration.id}/review`, {
      method: 'POST',
      token: orgA.json.token,
      body: { decision: 'approve' },
    });
    assert.equal(appv.status, 200);
    assert.equal(sentEmails.length, 2);
    assert.equal(sentEmails[1].to[0].email, 's2@p3.local');
    assert.match(sentEmails[1].subject, /approved/i);

    // Stu2 confirms free ticket -> triggers ticket confirmation email; lowering capacity below 1 fails with 400
    const payFree = await req(`/api/registrations/${r2.json.registration.id}/pay`, {
      method: 'POST',
      token: stu2.json.token,
    });
    assert.equal(payFree.status, 200);
    assert.equal(sentEmails.length, 3);
    assert.match(sentEmails[2].subject, /EVF-/);

    // Approve & confirm r1 too so 2 seats are confirmed; lowering capacity to 1 must fail with 400
    await req(`/api/organizer/registrations/${r1.json.registration.id}/review`, {
      method: 'POST',
      token: orgA.json.token,
      body: { decision: 'approve' },
    });
    assert.equal(
      (await req(`/api/registrations/${r1.json.registration.id}/pay`, {
        method: 'POST',
        token: stu1.json.token,
      })).status,
      200
    );

    const tooLow = await req(`/api/events/${evId}`, {
      method: 'PATCH',
      token: orgA.json.token,
      body: { capacity: 1 },
    });
    assert.equal(tooLow.status, 400);
    assert.match(tooLow.json.error, /confirmed registrations/i);

    // CSV export checks ownership (404 other college, 403 student) & neutralizes formulas
    assert.equal(
      (await req(`/api/organizer/events/${evId}/registrations.csv`, { token: orgB.json.token })).status,
      404
    );
    assert.equal(
      (await req(`/api/organizer/events/${evId}/registrations.csv`, { token: stu1.json.token })).status,
      403
    );

    const csvRes = await req(`/api/organizer/events/${evId}/registrations.csv`, {
      token: orgA.json.token,
    });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers['content-type'], /^text\/csv/i);
    assert.match(csvRes.text, /"'=CMD\|calc"/);
    assert.match(csvRes.text, /"'-CMD\|calc"/);
    assert.match(csvRes.text, /"'\+College A"/);
    assert.match(csvRes.text, /"'@ID-1"/);
    assert.equal(csvRes.text.includes('data:image/jpeg'), false);

    // Cancel event hides it from public & participant browsing and blocks new registration
    const cancelled = await req(`/api/events/${evId}/cancel`, {
      method: 'POST',
      token: orgA.json.token,
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.event.status, 'Cancelled');
    assert.equal(cancelled.json.event.cancelled, true);

    const pub = await req('/api/public/events');
    assert.equal(pub.json.events.some((e) => e.id === evId), false);
    const stuEv = await req('/api/events', { token: stu1.json.token });
    assert.equal(stuEv.json.events.some((e) => e.id === evId), false);
    const regAfterCancel = await req(`/api/events/${evId}/register`, {
      method: 'POST',
      token: stu1.json.token,
      body: {
        student_name: 'Safe Name',
        id_card_name: 'Safe Name',
        student_college: 'College A',
        college_id_number: 'ID-1B',
        college_address: 'Nellore',
        id_card_image: SAMPLE_JPEG,
        accept_declaration: true,
      },
    });
    assert.equal(regAfterCancel.status, 400);
    assert.match(regAfterCancel.json.error, /cancelled/i);
  } finally {
    db.close();
  }
});
