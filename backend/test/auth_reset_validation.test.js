import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { createEmailService } from '../src/services/email.js';
import { createRawRequester } from './helpers/httpRequester.js';

const TEST_SECRET = 'auth-reset-validation-secret';

test('Forgot & reset password flow prevents enumeration, enforces expiry and single use, and hashes tokens', async () => {
  const sentEmails = [];
  const emailService = createEmailService({
    senderEmail: 'security@campus.example',
    senderName: 'Campus Security',
    client: {
      transactionalEmails: {
        async sendTransacEmail(payload) {
          sentEmails.push(payload);
          return { messageId: `reset_${sentEmails.length}` };
        },
      },
    },
  });

  let nowMs = Date.parse('2026-12-10T10:00:00.000Z');
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    emailService,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
    forgotPasswordLimiter: createRateLimiter({ windowMs: 60_000, max: 4 }),
    resetPasswordLimiter: createRateLimiter({ windowMs: 60_000, max: 20 }),
    nowFn: () => nowMs,
  });
  const req = createRawRequester(app);

  try {
    const signup = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'participant',
        name: 'Reset   Student',
        email: '  Student.Reset@College.Edu ',
        password: 'OldPassword123',
        phone: '+91 98765-43211',
      },
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.json.user.name, 'Reset Student');
    assert.equal(signup.json.user.email, 'student.reset@college.edu');
    assert.equal(signup.json.user.phone, '+919876543211');

    // Unknown email still returns generic 200 without sending email (anti-enumeration)
    const unknownRes = await req('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'nonexistent@college.edu' },
    });
    assert.equal(unknownRes.status, 200);
    assert.equal(
      unknownRes.json.message,
      'If an account with that email exists, a reset code has been sent.'
    );
    assert.equal(sentEmails.length, 0);

    // Known email returns identical 200 message and dispatches Brevo reset email
    const knownRes = await req('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'student.reset@college.edu' },
    });
    assert.equal(knownRes.status, 200);
    assert.equal(knownRes.json.message, unknownRes.json.message);
    assert.equal(sentEmails.length, 1);

    const codeMatch = sentEmails[0].textContent.match(/new password:\s*([A-Z0-9]+)/i);
    assert.ok(codeMatch, 'reset code present in email text');
    const resetCode = codeMatch[1];

    // Token stored in password_resets is hashed, never plaintext
    const storedRow = db.prepare('SELECT * FROM password_resets WHERE user_id = ?').get(signup.json.user.id);
    assert.ok(storedRow);
    assert.notEqual(storedRow.token_hash, resetCode);
    assert.equal(storedRow.token_hash.length, 64);

    // Wrong code fails with 400
    const badCode = await req('/api/auth/reset-password', {
      method: 'POST',
      body: {
        email: 'student.reset@college.edu',
        code_or_token: 'WRONGCODE',
        newPassword: 'NewStrongPassword1',
      },
    });
    assert.equal(badCode.status, 400);

    // Weak new password (< 8 chars) fails with 400 without consuming the valid token
    const weakPw = await req('/api/auth/reset-password', {
      method: 'POST',
      body: {
        email: 'student.reset@college.edu',
        code_or_token: resetCode,
        newPassword: 'short7',
      },
    });
    assert.equal(weakPw.status, 400);

    // Expired token (> 15 minutes later) fails with 400
    nowMs += 16 * 60 * 1000;
    const expiredRes = await req('/api/auth/reset-password', {
      method: 'POST',
      body: {
        email: 'student.reset@college.edu',
        code_or_token: resetCode,
        newPassword: 'NewStrongPassword1',
      },
    });
    assert.equal(expiredRes.status, 400);

    // Request a fresh reset code (still within limiter max=4 -> attempt #3)
    const freshRes = await req('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'student.reset@college.edu' },
    });
    assert.equal(freshRes.status, 200);
    assert.equal(sentEmails.length, 2);
    const freshCode = sentEmails[1].textContent.match(/new password:\s*([A-Z0-9]+)/i)[1];

    // Valid reset works (case-insensitive trimmed code)
    const resetOk = await req('/api/auth/reset-password', {
      method: 'POST',
      body: {
        email: 'student.reset@college.edu',
        code_or_token: ` ${freshCode.toLowerCase()} `,
        newPassword: 'NewStrongPassword1',
      },
    });
    assert.equal(resetOk.status, 200);

    // Replay of the same token fails with 400
    const replay = await req('/api/auth/reset-password', {
      method: 'POST',
      body: {
        email: 'student.reset@college.edu',
        code_or_token: freshCode,
        newPassword: 'AnotherPassword2',
      },
    });
    assert.equal(replay.status, 400);

    // Old password rejected, new password succeeds, and bcrypt hash cost >= 10
    const oldLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'student.reset@college.edu', password: 'OldPassword123' },
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'student.reset@college.edu', password: 'NewStrongPassword1' },
    });
    assert.equal(newLogin.status, 200);

    const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(signup.json.user.id);
    assert.ok(bcrypt.getRounds(userRow.password_hash) >= 10);

    // Rate limit enforced on forgot-password (attempt #4 allowed, #5 returns 429)
    const req4 = await req('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'another@college.edu' },
    });
    assert.equal(req4.status, 200);
    const req5 = await req('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'another@college.edu' },
    });
    assert.equal(req5.status, 429);
  } finally {
    db.close();
  }
});

test('Signup validation rejects fake/junk inputs, disposable domains, bad phones, and allows legacy 6-char login', async () => {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
  });
  const req = createRawRequester(app);

  try {
    const validBase = {
      role: 'participant',
      name: 'Priya Sharma',
      email: 'priya@campus.edu',
      password: 'Password123',
    };

    // Disposable domains & bad email structures -> 400
    for (const badEmail of [
      'temp@mailinator.com',
      'x@yopmail.com',
      'a@sub.tempmail.com',
      'a..b@college.edu',
      'has space@college.edu',
      '.dotstart@college.edu',
    ]) {
      const res = await req('/api/auth/signup', {
        method: 'POST',
        body: { ...validBase, email: badEmail },
      });
      assert.equal(res.status, 400, `Expected 400 for email ${badEmail}`);
    }

    // Junk names & college names -> 400
    for (const badName of ['a', '12345', '---', '!!  ']) {
      const res = await req('/api/auth/signup', {
        method: 'POST',
        body: { ...validBase, name: badName },
      });
      assert.equal(res.status, 400, `Expected 400 for name ${badName}`);
    }

    const badOrgCollege = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org Admin',
        email: 'org@campus.edu',
        password: 'Password123',
        college: { name: '1234', city: 'Nellore' },
      },
    });
    assert.equal(badOrgCollege.status, 400);

    // Bad/dummy phones -> 400
    for (const badPhone of ['0000000000', '1234567890', '9999999999', '5123456789', '+91 0000000000', 'abc12345']) {
      const res = await req('/api/auth/signup', {
        method: 'POST',
        body: { ...validBase, phone: badPhone },
      });
      assert.equal(res.status, 400, `Expected 400 for phone ${badPhone}`);
    }

    // 7-char password rejected on signup (>= 8 enforced)
    const shortPw = await req('/api/auth/signup', {
      method: 'POST',
      body: { ...validBase, password: 'seven77' },
    });
    assert.equal(shortPw.status, 400);

    // Valid formatted Indian & E.164 phone numbers accepted & normalized
    const okStu = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        ...validBase,
        phone: '(98480) 22338',
        home_college: '  Narayana   Engineering College ',
      },
    });
    assert.equal(okStu.status, 201);
    assert.equal(okStu.json.user.phone, '9848022338');
    assert.equal(okStu.json.user.home_college, 'Narayana Engineering College');

    const okIntl = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'participant',
        name: 'Alex Rivera',
        email: 'alex@univ.edu',
        password: 'Password123',
        phone: '+1 (415) 555-2671',
      },
    });
    assert.equal(okIntl.status, 201);
    assert.equal(okIntl.json.user.phone, '+14155552671');

    // Legacy 6-char account created prior to >=8 rule still logs in cleanly
    const legacyHash = bcrypt.hashSync('old6pw', 10);
    db.prepare(
      `INSERT INTO users (role, name, email, password_hash) VALUES ('participant', 'Legacy User', 'legacy@campus.edu', ?)`
    ).run(legacyHash);
    const legacyLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'legacy@campus.edu', password: 'old6pw' },
    });
    assert.equal(legacyLogin.status, 200);
  } finally {
    db.close();
  }
});
