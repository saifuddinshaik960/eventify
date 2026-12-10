import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createDbAdapter, escapeLike } from './db.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import {
  EMAIL_RE,
  asyncHandler,
  buildRegistrationsCsv,
  clean,
  fail,
  matchesEventQuery,
  normalizeCategory,
  parseIdParam,
  parseStrictInt,
  validateCustomFields,
  validateCustomResponses,
  validateEmail,
  validateHumanText,
  validatePhone,
  validateStrongPassword,
} from './lib/validation.js';
import { createEmailService } from './services/email.js';
import {
  EVENT_SELECT,
  REG_LIST_SELECT,
  createEventStore,
  isUniqueConstraintError,
  parseJsonArray,
} from './services/eventStore.js';
import { createMediaService } from './services/media.js';
import {
  createRazorpayOrder,
  verifyRazorpaySignature,
  verifyWebhookSignature,
} from './services/payments.js';
import {
  DECLARATION_VERSION,
  evaluateRegistration,
  isValidImageDataUrl,
  readIdCard,
} from './services/verification.js';

const BCRYPT_ROUNDS = 10;
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const FORGOT_PASSWORD_MESSAGE =
  'If an account with that email exists, a reset code has been sent.';

function hashResetCode(code) {
  return crypto.createHash('sha256').update(String(code || '')).digest('hex');
}

function generateResetCode() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

/**
 * Builds the Express application with injected dependencies for clean testing.
 */
export function createApp({
  db,
  jwtSecret = process.env.JWT_SECRET,
  appName = process.env.APP_NAME || '',
  corsOrigin = process.env.CORS_ORIGIN || '',
  demoMode = process.env.DEMO_MODE === 'true',
  geminiApiKey = process.env.GEMINI_API_KEY || '',
  geminiModel = process.env.GEMINI_MODEL || 'gemini-3.6-flash',
  razorpayKeyId = process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret = process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || '',
  mediaService = null,
  emailService = null,
  readIdCardFn = readIdCard,
  createOrderFn = createRazorpayOrder,
  fetchImpl = fetch,
  loginLimiter = createRateLimiter(),
  forgotPasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: 'Too many password reset requests. Please try again later.',
  }),
  resetPasswordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many password reset attempts. Please try again later.',
  }),
  nowFn = () => Date.now(),
} = {}) {
  const storeDb = createDbAdapter(db);
  const trimmedJwtSecret = typeof jwtSecret === 'string' ? jwtSecret.trim() : '';
  if (process.env.NODE_ENV === 'production' && !trimmedJwtSecret) {
    throw new Error('JWT_SECRET environment variable is required in production');
  }
  const activeJwtSecret = trimmedJwtSecret || 'dev-only-secret';

  const activeMedia = mediaService || createMediaService();
  const activeEmail =
    emailService || createEmailService({ senderName: appName || 'Campus Events' });

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  const corsOptions = corsOrigin
    ? {
        origin: corsOrigin
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }
    : process.env.NODE_ENV === 'production'
      ? { origin: false }
      : undefined;
  app.use(cors(corsOptions));

  const {
    withComputedFields,
    withParsedCustomResponses,
    toParticipantEvent,
    toPublicSafeEvent,
    toStudentRegistration,
    confirmRegistration,
    getOwnedRegistration,
    getOwnedEvent,
    assertEventOpen,
  } = createEventStore({ db: storeDb, nowFn, demoMode });

  const confirmAndNotify = async (regId, paymentId, amount, options = {}) => {
    const { registration, justConfirmed } = await confirmRegistration(
      regId,
      paymentId,
      amount,
      options
    );
    if (justConfirmed && registration) {
      await activeEmail.sendTicketConfirmation(registration);
    }
    return registration;
  };

  // Razorpay webhook MUST run before express.json() so HMAC verifies raw body bytes.
  app.post(
    '/api/webhooks/razorpay',
    express.raw({ type: 'application/json', limit: '1mb' }),
    asyncHandler(async (req, res) => {
      if (!razorpayWebhookSecret) {
        fail(503, 'Webhook verification is not configured on the server');
      }

      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : '', 'utf8');

      const valid = verifyWebhookSignature({
        rawBody,
        signature: req.get('x-razorpay-signature'),
        webhookSecret: razorpayWebhookSecret,
      });
      if (!valid) {
        return res.status(400).json({ error: 'Invalid webhook signature' });
      }

      let payload;
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return res.status(400).json({ error: 'Invalid JSON webhook payload' });
      }

      const eventType = payload?.event;
      if (!['payment.captured', 'order.paid'].includes(eventType)) {
        return res.json({ ok: true, ignored: true });
      }

      const paymentEntity = payload?.payload?.payment?.entity;
      const orderEntity = payload?.payload?.order?.entity;
      const orderId = clean(paymentEntity?.order_id || orderEntity?.id);
      const paymentId = clean(paymentEntity?.id);
      const noteRegId = parseIdParam(
        paymentEntity?.notes?.registration_id || orderEntity?.notes?.registration_id
      );

      let reg = null;
      if (orderId) {
        reg = await storeDb.get(
          'SELECT * FROM registrations WHERE razorpay_order_id = ?',
          orderId
        );
      }
      if (!reg && noteRegId) {
        reg = await storeDb.get('SELECT * FROM registrations WHERE id = ?', noteRegId);
      }

      if (!reg || (reg.status !== 'confirmed' && reg.verification !== 'approved')) {
        return res.json({ ok: true, ignored: true });
      }

      const ev = await storeDb.get('SELECT price FROM events WHERE id = ?', reg.event_id);
      try {
        const confirmed = await confirmAndNotify(
          reg.id,
          paymentId || reg.razorpay_payment_id || null,
          ev ? Number(ev.price) : Number(reg.amount || 0),
          { enforceCapacity: true }
        );
        return res.json({ ok: true, registration: toStudentRegistration(confirmed) });
      } catch (err) {
        if (err?.status === 409) {
          return res.json({ ok: true, ignored: true, reason: 'capacity_full' });
        }
        throw err;
      }
    })
  );

  app.use(express.json({ limit: '3mb' }));

  const getUserById = (id) =>
    storeDb.get(
      `SELECT u.id, u.role, u.name, u.email, u.phone, u.home_college, u.college_id,
              c.name AS college_name, c.city AS college_city,
              c.state AS college_state, c.website AS college_website
       FROM users u
       LEFT JOIN colleges c ON c.id = u.college_id
       WHERE u.id = ?`,
      id
    );

  const issueSession = async (userId) => {
    const user = await getUserById(userId);
    const token = jwt.sign({ id: user.id, role: user.role }, activeJwtSecret, {
      expiresIn: '7d',
    });
    return { token, user };
  };

  const auth = createAuthMiddleware({ getUserById, jwtSecret: activeJwtSecret });

  // ---------- health & public search (Rule R18) ----------
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, appName, demoMode });
  });

  app.get(
    '/api/public/events',
    asyncHandler(async (req, res) => {
      const q = clean(req.query.q).toLowerCase();
      const rows = (
        await storeDb.all(
          `${EVENT_SELECT} WHERE COALESCE(e.cancelled, 0) = 0 ORDER BY e.starts_at ASC`
        )
      )
        .map(withComputedFields)
        .filter(
          (ev) => !ev.cancelled && ev.status !== 'Past' && matchesEventQuery(ev, q)
        );

      res.json({ events: rows.slice(0, 10).map(toPublicSafeEvent) });
    })
  );

  // ---------- auth ----------
  app.post(
    '/api/auth/signup',
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const role = body.role;
      const nameCheck = validateHumanText(body.name, 'Full name');
      const emailCheck = validateEmail(body.email);
      const passwordCheck = validateStrongPassword(body.password);
      const phoneCheck = validatePhone(body.phone);
      const rawHomeCollege = clean(body.home_college);
      const homeCollegeCheck = rawHomeCollege
        ? validateHumanText(rawHomeCollege, 'College name')
        : { valid: true, value: '' };
      const college =
        body.college && typeof body.college === 'object' ? body.college : {};

      if (!['organizer', 'participant'].includes(role)) {
        fail(400, 'Choose organizer or participant');
      }
      if (!nameCheck.valid) {
        fail(400, nameCheck.error);
      }
      if (!emailCheck.valid) {
        fail(400, emailCheck.error);
      }
      if (!passwordCheck.valid) {
        fail(400, passwordCheck.error);
      }
      if (!phoneCheck.valid) {
        fail(400, phoneCheck.error);
      }
      if (role === 'participant' && !homeCollegeCheck.valid) {
        fail(400, homeCollegeCheck.error);
      }

      const name = nameCheck.value;
      const email = emailCheck.email;
      const password = passwordCheck.password;
      const phone = phoneCheck.phone;
      const homeCollege = homeCollegeCheck.value;

      let orgCollegeName = '';
      let orgCollegeCity = '';
      if (role === 'organizer') {
        const collegeNameCheck = validateHumanText(college.name, 'College name');
        orgCollegeCity = clean(college.city).replace(/\s+/g, ' ');
        if (!orgCollegeCity) {
          fail(400, 'College name and city are required');
        }
        if (!collegeNameCheck.valid) {
          fail(400, collegeNameCheck.error);
        }
        orgCollegeName = collegeNameCheck.value;
      }

      if (await storeDb.get('SELECT 1 FROM users WHERE LOWER(email) = ?', email)) {
        fail(409, 'This email is already registered. Log in instead.');
      }

      const passwordHash = bcrypt.hashSync(password, BCRYPT_ROUNDS);

      let userId;
      try {
        userId = await storeDb.transaction(async (tx) => {
          let collegeId = null;
          if (role === 'organizer') {
            const existing = await tx.get(
              'SELECT id FROM colleges WHERE LOWER(name) = LOWER(?)',
              orgCollegeName
            );
            if (existing) {
              collegeId = existing.id;
            } else {
              const insertedCollege = await tx.run(
                `INSERT INTO colleges (name, city, state, website, contact_phone)
                 VALUES (?, ?, ?, ?, ?)`,
                orgCollegeName,
                orgCollegeCity,
                clean(college.state).replace(/\s+/g, ' '),
                clean(college.website),
                phone
              );
              collegeId = insertedCollege.lastInsertRowid;
            }
          }

          const insertedUser = await tx.run(
            `INSERT INTO users (role, name, email, password_hash, phone, college_id, home_college)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            role,
            name,
            email,
            passwordHash,
            phone,
            collegeId,
            role === 'participant' ? homeCollege : ''
          );
          return insertedUser.lastInsertRowid;
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          fail(409, 'This email is already registered. Log in instead.');
        }
        throw err;
      }

      res.status(201).json(await issueSession(userId));
    })
  );

  app.post(
    '/api/auth/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const email = clean(body.email).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';

      if (email && !EMAIL_RE.test(email)) {
        fail(400, 'Enter a valid email address');
      }
      if (!email || !password) {
        fail(401, 'Wrong email or password');
      }

      const row = await storeDb.get(
        'SELECT id, password_hash FROM users WHERE LOWER(email) = ?',
        email
      );

      if (!row || !bcrypt.compareSync(password, row.password_hash)) {
        fail(401, 'Wrong email or password');
      }

      res.json(await issueSession(row.id));
    })
  );

  app.post(
    '/api/auth/forgot-password',
    forgotPasswordLimiter,
    asyncHandler(async (req, res) => {
      const emailCheck = validateEmail(req.body?.email);
      if (!emailCheck.valid) {
        fail(400, 'Enter a valid email address');
      }

      const user = await storeDb.get(
        'SELECT id, name, email FROM users WHERE LOWER(email) = ?',
        emailCheck.email
      );
      if (user) {
        const nowMs = nowFn();
        const usedAt = new Date(nowMs).toISOString();
        const expiresAt = new Date(nowMs + RESET_CODE_TTL_MS).toISOString();
        const resetCode = generateResetCode();
        const tokenHash = hashResetCode(resetCode);

        await storeDb.transaction(async (tx) => {
          await tx.run(
            'UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
            usedAt,
            user.id
          );
          await tx.run(
            `INSERT INTO password_resets (user_id, token_hash, expires_at)
             VALUES (?, ?, ?)`,
            user.id,
            tokenHash,
            expiresAt
          );
        });

        await activeEmail.sendPasswordResetEmail(user, {
          resetCode,
          expiresMinutes: 15,
        });
      }

      res.json({ ok: true, message: FORGOT_PASSWORD_MESSAGE });
    })
  );

  app.post(
    '/api/auth/reset-password',
    resetPasswordLimiter,
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const emailCheck = validateEmail(body.email);
      if (!emailCheck.valid) {
        fail(400, 'Enter a valid email address');
      }

      const codeOrToken = clean(body.code_or_token).toUpperCase();
      if (!codeOrToken) {
        fail(400, 'Reset code is required');
      }

      const passwordCheck = validateStrongPassword(body.newPassword);
      if (!passwordCheck.valid) {
        fail(400, passwordCheck.error);
      }

      const tokenHash = hashResetCode(codeOrToken);
      const resetRow = await storeDb.get(
        `SELECT pr.id, pr.user_id, pr.expires_at, pr.used_at
         FROM password_resets pr
         JOIN users u ON u.id = pr.user_id
         WHERE LOWER(u.email) = ? AND pr.token_hash = ?
         ORDER BY pr.id DESC
         LIMIT 1`,
        emailCheck.email,
        tokenHash
      );

      const nowMs = nowFn();
      if (
        !resetRow ||
        resetRow.used_at ||
        Number.isNaN(Date.parse(resetRow.expires_at)) ||
        Date.parse(resetRow.expires_at) <= nowMs
      ) {
        fail(400, 'Reset code is invalid or has expired');
      }

      const usedAt = new Date(nowMs).toISOString();
      const passwordHash = bcrypt.hashSync(passwordCheck.password, BCRYPT_ROUNDS);

      await storeDb.transaction(async (tx) => {
        const consumed = await tx.run(
          'UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL',
          usedAt,
          resetRow.id
        );
        if (consumed.changes === 0) {
          fail(400, 'Reset code is invalid or has expired');
        }
        await tx.run(
          'UPDATE users SET password_hash = ? WHERE id = ?',
          passwordHash,
          resetRow.user_id
        );
      });

      res.json({
        ok: true,
        message: 'Password updated. You can now log in with your new password.',
      });
    })
  );

  app.get(
    '/api/me',
    auth(),
    asyncHandler((req, res) => {
      res.json({ user: req.currentUser });
    })
  );

  // ---------- events (logged-in browsing) ----------
  app.get(
    '/api/events',
    auth(),
    asyncHandler(async (req, res) => {
      const q = clean(req.query.q).toLowerCase();
      const nowIso = new Date(nowFn()).toISOString();
      const hasLimit = req.query.limit !== undefined;
      const limit = hasLimit ? parseStrictInt(req.query.limit, NaN) : null;
      const offset =
        req.query.offset !== undefined ? parseStrictInt(req.query.offset, NaN) : 0;

      if (hasLimit && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
        fail(400, 'limit must be an integer between 1 and 100');
      }
      if (!Number.isInteger(offset) || offset < 0) {
        fail(400, 'offset must be a non-negative integer');
      }

      const params = [nowIso];
      let sql = `${EVENT_SELECT} WHERE COALESCE(e.cancelled, 0) = 0 AND e.ends_at >= ?`;
      if (q) {
        sql += ` AND LOWER(COALESCE(e.name, '') || ' ' || COALESCE(c.name, '') || ' ' || COALESCE(c.city, '') || ' ' || COALESCE(e.category, '') || ' ' || COALESCE(e.description, '')) LIKE ? ESCAPE '\\'`;
        params.push(`%${escapeLike(q)}%`);
      }
      sql += ' ORDER BY e.starts_at ASC';
      if (hasLimit) {
        sql += ' LIMIT ? OFFSET ?';
        params.push(limit, offset);
      }

      // Rule R4: exclude Past and Cancelled events (SQL filter + JS computed safeguard)
      const rows = (await storeDb.all(sql, ...params))
        .map(withComputedFields)
        .filter(
          (ev) => !ev.cancelled && ev.status !== 'Past' && matchesEventQuery(ev, q)
        );

      res.json({ events: rows.map(toParticipantEvent) });
    })
  );

  app.get(
    '/api/events/:id',
    auth(),
    asyncHandler(async (req, res) => {
      const id = parseIdParam(req.params.id);
      if (!id) fail(404, 'Event not found');

      const row = await storeDb.get(`${EVENT_SELECT} WHERE e.id = ?`, id);
      if (!row) fail(404, 'Event not found');

      res.json({ event: toParticipantEvent(withComputedFields(row)) });
    })
  );

  // ---------- participant registration & verification (Rules R4–R12, R15) ----------
  app.post(
    '/api/events/:id/register',
    auth('participant'),
    asyncHandler(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) fail(404, 'Event not found');

      const row = await storeDb.get(`${EVENT_SELECT} WHERE e.id = ?`, eventId);
      if (!row) fail(404, 'Event not found');

      const ev = withComputedFields(row);
      assertEventOpen(ev);

      const body = req.body || {};
      const details = {
        student_name: clean(body.student_name),
        id_card_name: clean(body.id_card_name),
        student_college: clean(body.student_college),
        college_id_number: clean(body.college_id_number),
        college_address: clean(body.college_address),
      };

      if (Object.values(details).some((v) => !v)) {
        fail(400, 'Please fill in all the student details');
      }
      const customCheck = validateCustomResponses(body.custom_responses, ev.custom_fields);
      if (!customCheck.valid) {
        fail(400, customCheck.error);
      }
      const customResponsesJson = JSON.stringify(customCheck.responses);
      if (body.accept_declaration !== true) {
        fail(400, 'Please read and accept the student declaration');
      }

      const img = body.id_card_image;
      if (!isValidImageDataUrl(img)) {
        fail(
          400,
          'Upload a valid JPEG, PNG, or WebP photo of your college ID card (max 2.5 MB)'
        );
      }

      const existing = await storeDb.get(
        'SELECT * FROM registrations WHERE event_id = ? AND user_id = ?',
        ev.id,
        req.currentUser.id
      );

      if (existing?.status === 'confirmed') {
        fail(409, 'You already have a ticket for this event');
      }
      if (existing?.verification === 'approved') {
        fail(409, 'Your details are already verified. Continue to payment.');
      }
      if (existing?.verification === 'pending') {
        fail(409, 'Your registration is already pending organizer review.');
      }

      const imgHash = crypto.createHash('sha256').update(img).digest('hex');
      const aiResult = await readIdCardFn(img, {
        apiKey: geminiApiKey,
        model: geminiModel,
        fetchImpl,
      });

      const otherRegistrations = await storeDb.all(
        'SELECT college_id_number, student_college, id_image_hash FROM registrations WHERE event_id = ? AND user_id != ?',
        ev.id,
        req.currentUser.id
      );

      const check = evaluateRegistration({
        details,
        aiResult,
        otherRegistrations,
        eventId: ev.id,
        userId: req.currentUser.id,
        imgHash,
      });

      const uploadedId = await activeMedia.uploadIdCardImage(img);
      const storedImage = uploadedId.url;
      const storedUrl = uploadedId.public_id ? uploadedId.url : null;
      const storedPublicId = uploadedId.public_id || null;

      const verification = check.flags.length === 0 ? 'approved' : 'pending';
      const reviewMethod = verification === 'approved' ? 'auto' : null;
      const autoCheckJson = JSON.stringify(check);
      const acceptedAt = new Date(nowFn()).toISOString();

      let regId;
      if (existing) {
        // Rule R12: rejected student resubmitting resets reject_reason and re-runs check
        await storeDb.run(
          `UPDATE registrations
           SET student_name = ?, id_card_name = ?, student_college = ?,
               college_id_number = ?, college_address = ?, id_card_image = ?,
               id_card_url = ?, id_card_public_id = ?,
               id_image_hash = ?, auto_check = ?, review_method = ?,
               verification = ?, reject_reason = NULL,
               custom_responses = ?,
               declaration_accepted_at = ?, declaration_version = ?
           WHERE id = ?`,
          details.student_name,
          details.id_card_name,
          details.student_college,
          details.college_id_number,
          details.college_address,
          storedImage,
          storedUrl,
          storedPublicId,
          imgHash,
          autoCheckJson,
          reviewMethod,
          verification,
          customResponsesJson,
          acceptedAt,
          DECLARATION_VERSION,
          existing.id
        );
        regId = existing.id;
      } else {
        try {
          const inserted = await storeDb.run(
            `INSERT INTO registrations (
              event_id, user_id, amount, student_name, id_card_name,
              student_college, college_id_number, college_address,
              id_card_image, id_card_url, id_card_public_id,
              id_image_hash, auto_check, review_method,
              verification, custom_responses, declaration_accepted_at, declaration_version
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ev.id,
            req.currentUser.id,
            ev.price,
            details.student_name,
            details.id_card_name,
            details.student_college,
            details.college_id_number,
            details.college_address,
            storedImage,
            storedUrl,
            storedPublicId,
            imgHash,
            autoCheckJson,
            reviewMethod,
            verification,
            customResponsesJson,
            acceptedAt,
            DECLARATION_VERSION
          );
          regId = inserted.lastInsertRowid;
        } catch (err) {
          if (isUniqueConstraintError(err)) {
            fail(409, 'You already have a registration for this event');
          }
          throw err;
        }
      }

      const saved = await storeDb.get(`${REG_LIST_SELECT} WHERE r.id = ?`, regId);
      res
        .status(existing ? 200 : 201)
        .json({ registration: toStudentRegistration(saved) });
    })
  );

  // ---------- payments & tickets (Rules R12–R15) ----------
  app.post(
    '/api/registrations/:id/pay',
    auth('participant'),
    asyncHandler(async (req, res) => {
      const regId = parseIdParam(req.params.id);
      if (!regId) fail(404, 'Registration not found');

      const reg = await storeDb.get(
        'SELECT * FROM registrations WHERE id = ? AND user_id = ?',
        regId,
        req.currentUser.id
      );
      if (!reg) fail(404, 'Registration not found');
      if (reg.status === 'confirmed') {
        fail(409, 'You already have a ticket for this event');
      }
      if (reg.verification !== 'approved') {
        fail(403, 'The organizer has not verified your student details yet');
      }

      const row = await storeDb.get(`${EVENT_SELECT} WHERE e.id = ?`, reg.event_id);
      if (!row) fail(404, 'Event not found');
      const ev = withComputedFields(row);
      assertEventOpen(ev);

      if (ev.price === 0) {
        const confirmed = await confirmAndNotify(reg.id, null, 0, {
          enforceCapacity: true,
        });
        return res.json({
          free: true,
          registration: toStudentRegistration(confirmed),
        });
      }

      if (!razorpayKeyId || !razorpayKeySecret) {
        fail(
          503,
          'Payments are not set up yet. Add your Razorpay keys to .env and restart the server.'
        );
      }

      const order = await createOrderFn({
        amountInRupees: ev.price,
        receipt: `reg_${reg.id}`,
        notes: {
          event_id: String(ev.id),
          user_id: String(req.currentUser.id),
          registration_id: String(reg.id),
        },
        keyId: razorpayKeyId,
        keySecret: razorpayKeySecret,
        fetchImpl,
      });

      await storeDb.run(
        'UPDATE registrations SET razorpay_order_id = ?, amount = ? WHERE id = ?',
        order.id,
        ev.price,
        reg.id
      );

      res.json({
        free: false,
        key_id: razorpayKeyId,
        order_id: order.id,
        amount: order.amount,
        currency: order.currency || 'INR',
        registration_id: reg.id,
        event_name: ev.name,
      });
    })
  );

  app.post(
    '/api/payments/verify',
    auth('participant'),
    asyncHandler(async (req, res) => {
      if (!razorpayKeySecret) {
        fail(503, 'Payments are not set up on the server');
      }

      const body = req.body || {};
      const regId = parseIdParam(body.registration_id);
      const orderId = clean(body.razorpay_order_id);
      const paymentId = clean(body.razorpay_payment_id);
      const signature = clean(body.razorpay_signature);

      if (!regId || !orderId || !paymentId || !signature) {
        fail(400, 'Missing payment verification details');
      }

      const reg = await storeDb.get(
        'SELECT * FROM registrations WHERE id = ? AND user_id = ?',
        regId,
        req.currentUser.id
      );
      if (!reg) fail(404, 'Registration not found');
      if (!reg.razorpay_order_id || reg.razorpay_order_id !== orderId) {
        fail(400, 'Payment does not match this registration');
      }
      if (reg.verification !== 'approved') {
        fail(403, 'Student details are not verified');
      }

      const valid = verifyRazorpaySignature({
        orderId,
        paymentId,
        signature,
        keySecret: razorpayKeySecret,
      });
      if (!valid) {
        fail(400, 'Payment could not be verified');
      }

      const ev = await storeDb.get('SELECT price FROM events WHERE id = ?', reg.event_id);
      const confirmed = await confirmAndNotify(
        reg.id,
        paymentId,
        ev ? Number(ev.price) : Number(reg.amount || 0),
        { enforceCapacity: true }
      );
      res.json({ registration: toStudentRegistration(confirmed) });
    })
  );

  app.get(
    '/api/my/registrations',
    auth('participant'),
    asyncHandler(async (req, res) => {
      const registrations = (
        await storeDb.all(
          `${REG_LIST_SELECT}
           WHERE r.user_id = ?
           ORDER BY e.starts_at ASC`,
          req.currentUser.id
        )
      ).map(toStudentRegistration);
      res.json({ registrations });
    })
  );

  // ---------- organizer routes (Rules R1–R4, R11, R15–R16) ----------
  const parseValidatedEventFields = (body = {}, existing = null) => {
    const name = body.name !== undefined ? clean(body.name) : clean(existing?.name);
    const venue = body.venue !== undefined ? clean(body.venue) : clean(existing?.venue);
    const description =
      body.description !== undefined
        ? clean(body.description)
        : clean(existing?.description);
    const category =
      body.category !== undefined
        ? normalizeCategory(body.category)
        : normalizeCategory(existing?.category);
    const startsRaw = body.starts_at !== undefined ? body.starts_at : existing?.starts_at;
    const endsRaw = body.ends_at !== undefined ? body.ends_at : existing?.ends_at;
    const startsMs = Date.parse(startsRaw);
    const endsMs = Date.parse(endsRaw);
    const price =
      body.price !== undefined
        ? parseStrictInt(body.price, NaN)
        : existing
          ? Number(existing.price)
          : 0;
    const capacity =
      body.capacity !== undefined
        ? parseStrictInt(body.capacity, NaN)
        : existing
          ? Number(existing.capacity)
          : 100;

    if (!name || !venue) {
      fail(400, 'Event name and venue are required');
    }
    if (!Number.isFinite(startsMs) || !Number.isFinite(endsMs)) {
      fail(400, 'Start and end time are required');
    }
    if (endsMs <= startsMs) {
      fail(400, 'End time must be after start time');
    }
    if (!Number.isInteger(price) || price < 0) {
      fail(400, 'Price must be a whole number of rupees (0 for free)');
    }
    if (!Number.isInteger(capacity) || capacity < 1) {
      fail(400, 'Capacity must be at least 1');
    }

    let customFields;
    if (body.custom_fields !== undefined) {
      const cfCheck = validateCustomFields(body.custom_fields);
      if (!cfCheck.valid) fail(400, cfCheck.error);
      customFields = cfCheck.fields;
    } else {
      customFields = parseJsonArray(existing?.custom_fields);
    }

    return {
      name,
      description,
      category,
      venue,
      startsAtIso: new Date(startsMs).toISOString(),
      endsAtIso: new Date(endsMs).toISOString(),
      price,
      capacity,
      customFields,
    };
  };

  app.post(
    '/api/events',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const me = req.currentUser;
      if (!me.college_id) {
        fail(403, 'Organizer account is not linked to a college');
      }

      const body = req.body || {};
      const parsed = parseValidatedEventFields(body);

      let coverImage = null;
      let coverPublicId = null;
      if (
        body.cover_image !== undefined &&
        body.cover_image !== null &&
        body.cover_image !== ''
      ) {
        if (!isValidImageDataUrl(body.cover_image)) {
          fail(
            400,
            'Upload a valid JPEG, PNG, or WebP cover image (max 2.5 MB)'
          );
        }
        const uploaded = await activeMedia.uploadCoverImage(body.cover_image);
        coverImage = uploaded.url;
        coverPublicId = uploaded.public_id;
      }

      const result = await storeDb.run(
        `INSERT INTO events (
          college_id, organizer_id, name, description, category, venue,
          starts_at, ends_at, price, capacity, cover_image, cover_public_id, custom_fields
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        me.college_id,
        me.id,
        parsed.name,
        parsed.description,
        parsed.category,
        parsed.venue,
        parsed.startsAtIso,
        parsed.endsAtIso,
        parsed.price,
        parsed.capacity,
        coverImage,
        coverPublicId,
        JSON.stringify(parsed.customFields)
      );

      const created = await storeDb.get(
        `${EVENT_SELECT} WHERE e.id = ?`,
        result.lastInsertRowid
      );

      res.status(201).json({ event: withComputedFields(created) });
    })
  );

  app.patch(
    '/api/events/:id',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const owned = await getOwnedEvent(req.params.id, req.currentUser.college_id);
      const existing = await storeDb.get(`${EVENT_SELECT} WHERE e.id = ?`, owned.id);
      if (!existing) fail(404, 'Event not found');

      const parsed = parseValidatedEventFields(req.body || {}, existing);
      const confirmedCount = Number(existing.registered ?? 0);
      if (parsed.capacity < confirmedCount) {
        fail(
          400,
          `Capacity cannot be less than the ${confirmedCount} confirmed registrations`
        );
      }

      await storeDb.run(
        `UPDATE events
         SET name = ?, description = ?, category = ?, venue = ?,
             starts_at = ?, ends_at = ?, price = ?, capacity = ?, custom_fields = ?
         WHERE id = ?`,
        parsed.name,
        parsed.description,
        parsed.category,
        parsed.venue,
        parsed.startsAtIso,
        parsed.endsAtIso,
        parsed.price,
        parsed.capacity,
        JSON.stringify(parsed.customFields),
        owned.id
      );

      const updated = await storeDb.get(`${EVENT_SELECT} WHERE e.id = ?`, owned.id);
      res.json({ event: withComputedFields(updated) });
    })
  );

  app.post(
    '/api/events/:id/cancel',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const owned = await getOwnedEvent(req.params.id, req.currentUser.college_id);
      await storeDb.run('UPDATE events SET cancelled = 1 WHERE id = ?', owned.id);
      const updated = await storeDb.get(`${EVENT_SELECT} WHERE e.id = ?`, owned.id);
      res.json({ event: withComputedFields(updated) });
    })
  );

  app.post(
    '/api/events/:id/cover',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const event = await getOwnedEvent(req.params.id, req.currentUser.college_id);

      const coverImage = req.body?.cover_image;
      if (!isValidImageDataUrl(coverImage)) {
        fail(
          400,
          'Upload a valid JPEG, PNG, or WebP cover image (max 2.5 MB)'
        );
      }

      const uploaded = await activeMedia.uploadCoverImage(coverImage);
      await storeDb.run(
        'UPDATE events SET cover_image = ?, cover_public_id = ? WHERE id = ?',
        uploaded.url,
        uploaded.public_id,
        event.id
      );

      const updated = await storeDb.get(`${EVENT_SELECT} WHERE e.id = ?`, event.id);
      res.json({ event: withComputedFields(updated) });
    })
  );

  app.get(
    '/api/organizer/events',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const me = req.currentUser;
      const events = (
        await storeDb.all(
          `${EVENT_SELECT} WHERE e.college_id = ? ORDER BY e.starts_at DESC`,
          me.college_id
        )
      ).map(withComputedFields);
      res.json({ events });
    })
  );

  app.get(
    '/api/organizer/events/:id/registrations',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const event = await getOwnedEvent(req.params.id, req.currentUser.college_id);

      const registrations = (
        await storeDb.all(
          `${REG_LIST_SELECT}
           WHERE r.event_id = ?
           ORDER BY CASE WHEN r.verification = 'pending' THEN 0 ELSE 1 END ASC, r.id DESC`,
          event.id
        )
      ).map(withParsedCustomResponses);

      res.json({ registrations, custom_fields: event.custom_fields });
    })
  );

  app.get(
    '/api/organizer/events/:id/registrations.csv',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const event = await getOwnedEvent(req.params.id, req.currentUser.college_id);

      const registrations = (
        await storeDb.all(
          `${REG_LIST_SELECT}
           WHERE r.event_id = ?
           ORDER BY CASE WHEN r.verification = 'pending' THEN 0 ELSE 1 END ASC, r.id DESC`,
          event.id
        )
      ).map(withParsedCustomResponses);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="event-${event.id}-registrations.csv"`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(buildRegistrationsCsv(registrations, event.custom_fields));
    })
  );

  app.get(
    '/api/organizer/registrations/:id/id-card',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const regId = parseIdParam(req.params.id);
      if (!regId) fail(404, 'Registration not found');

      const reg = await getOwnedRegistration(regId, req.currentUser.college_id);
      res.json({ image: reg.id_card_url || reg.id_card_image });
    })
  );

  app.post(
    '/api/organizer/registrations/:id/review',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const regId = parseIdParam(req.params.id);
      if (!regId) fail(404, 'Registration not found');

      const reg = await getOwnedRegistration(regId, req.currentUser.college_id);
      const decision = req.body?.decision;
      if (!['approve', 'reject'].includes(decision)) {
        fail(400, 'Choose approve or reject');
      }
      if (reg.status === 'confirmed') {
        fail(409, 'This student has already paid, so the decision cannot be changed');
      }

      const reason = clean(req.body?.reason);
      if (decision === 'reject' && !reason) {
        fail(400, 'Add a short reason so the student knows what to fix');
      }

      await storeDb.run(
        `UPDATE registrations
         SET verification = ?, reject_reason = ?, review_method = 'organizer'
         WHERE id = ?`,
        decision === 'approve' ? 'approved' : 'rejected',
        decision === 'reject' ? reason : null,
        reg.id
      );

      const joined = await storeDb.get(`${REG_LIST_SELECT} WHERE r.id = ?`, reg.id);
      if (joined) {
        await activeEmail.sendReviewStatusEmail(joined, { decision, reason });
      }

      res.json({ ok: true });
    })
  );

  app.post(
    '/api/organizer/events/:id/review-bulk',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const event = await getOwnedEvent(req.params.id, req.currentUser.college_id);

      const rawIds = req.body?.ids;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        fail(400, 'Select at least one student');
      }

      const ids = [];
      for (const raw of rawIds) {
        const parsed =
          typeof raw === 'number'
            ? raw
            : typeof raw === 'string' && raw.trim() !== ''
              ? Number(raw)
              : NaN;
        if (!Number.isInteger(parsed) || parsed <= 0) {
          fail(400, 'Registration IDs must be positive integers');
        }
        ids.push(parsed);
      }

      const uniqueIds = [...new Set(ids)];
      const approvedIds = await storeDb.transaction(async (tx) => {
        const updated = [];
        for (const id of uniqueIds) {
          const result = await tx.run(
            `UPDATE registrations
             SET verification = 'approved', reject_reason = NULL, review_method = 'organizer'
             WHERE id = ? AND event_id = ? AND status != 'confirmed'`,
            id,
            event.id
          );
          if (result.changes > 0) updated.push(id);
        }
        return updated;
      });

      for (const approvedId of approvedIds) {
        const joined = await storeDb.get(
          `${REG_LIST_SELECT} WHERE r.id = ?`,
          approvedId
        );
        if (joined) {
          await activeEmail.sendReviewStatusEmail(joined, { decision: 'approve' });
        }
      }

      res.json({ approved: approvedIds.length });
    })
  );

  app.post(
    '/api/organizer/checkin',
    auth('organizer'),
    asyncHandler(async (req, res) => {
      const me = req.currentUser;
      const code = clean(req.body?.ticket_code).toUpperCase();
      if (!code) {
        fail(400, 'Enter a ticket code');
      }

      const reg = await storeDb.get(
        `SELECT r.id, r.status, r.checked_in, r.ticket_code,
                e.college_id AS event_college_id, e.name AS event_name,
                COALESCE(r.student_name, u.name) AS attendee_name
         FROM registrations r
         JOIN events e ON e.id = r.event_id
         JOIN users u ON u.id = r.user_id
         WHERE r.ticket_code = ?`,
        code
      );

      if (!reg || reg.event_college_id !== me.college_id) {
        fail(404, 'No valid ticket with this code for your college');
      }
      if (reg.status !== 'confirmed') {
        fail(400, 'This ticket is not confirmed');
      }
      if (Number(reg.checked_in) === 1) {
        fail(409, `${reg.attendee_name} is already checked in`);
      }

      const update = await storeDb.run(
        'UPDATE registrations SET checked_in = 1 WHERE id = ? AND checked_in = 0',
        reg.id
      );
      if (update.changes === 0) {
        fail(409, `${reg.attendee_name} is already checked in`);
      }

      res.json({
        ok: true,
        message: `${reg.attendee_name} checked in for ${reg.event_name}`,
        ticket_code: reg.ticket_code,
        attendee_name: reg.attendee_name,
        event_name: reg.event_name,
        checked_in: 1,
      });
    })
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request payload is too large' });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    if (!err.status) {
      console.error(err.message);
    }
    res
      .status(err.status || 500)
      .json({ error: err.status ? err.message : 'Something went wrong on the server' });
  });

  return app;
}
