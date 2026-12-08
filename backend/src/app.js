import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createRateLimiter } from './middleware/rateLimit.js';
import {
  EMAIL_RE,
  asyncHandler,
  clean,
  fail,
  matchesEventQuery,
  normalizeCategory,
  parseIdParam,
  parseStrictInt,
} from './lib/validation.js';
import {
  DECLARATION_VERSION,
  evaluateRegistration,
  isValidImageDataUrl,
  readIdCard,
} from './services/verification.js';
import {
  createRazorpayOrder,
  generateTicketCode,
  verifyRazorpaySignature,
} from './services/payments.js';

const BCRYPT_ROUNDS = 10;

const EVENT_SELECT = `
  SELECT e.*,
    c.name AS college_name,
    c.city AS college_city,
    c.state AS college_state,
    (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'confirmed') AS registered,
    (SELECT COALESCE(SUM(r.amount), 0) FROM registrations r WHERE r.event_id = e.id AND r.status = 'confirmed') AS revenue,
    (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.verification = 'pending') AS to_review,
    (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.review_method = 'auto') AS auto_approved
  FROM events e
  JOIN colleges c ON c.id = e.college_id
`;

const REG_LIST_SELECT = `
  SELECT r.id, r.status, r.verification, r.reject_reason, r.amount, r.ticket_code,
         r.checked_in, r.razorpay_payment_id, r.created_at,
         r.student_name, r.id_card_name, r.student_college, r.college_id_number,
         r.college_address, r.auto_check, r.review_method,
         r.declaration_accepted_at, r.declaration_version,
         e.id AS event_id, e.name AS event_name, e.venue, e.starts_at, e.ends_at,
         c.name AS college_name, c.city AS college_city,
         COALESCE(r.student_name, u.name) AS attendee_name,
         u.email AS attendee_email, u.phone AS attendee_phone
  FROM registrations r
  JOIN events e ON e.id = r.event_id
  JOIN colleges c ON c.id = e.college_id
  JOIN users u ON u.id = r.user_id
`;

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
  readIdCardFn = readIdCard,
  createOrderFn = createRazorpayOrder,
  fetchImpl = fetch,
  loginLimiter = createRateLimiter(),
  nowFn = () => Date.now(),
} = {}) {
  if (!db) throw new Error('Database instance is required');
  const trimmedJwtSecret = typeof jwtSecret === 'string' ? jwtSecret.trim() : '';
  if (process.env.NODE_ENV === 'production' && !trimmedJwtSecret) {
    throw new Error('JWT_SECRET environment variable is required in production');
  }
  const activeJwtSecret = trimmedJwtSecret || 'dev-only-secret';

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
  app.use(express.json({ limit: '3mb' }));

  const getUserById = (id) =>
    db
      .prepare(
        `SELECT u.id, u.role, u.name, u.email, u.phone, u.home_college, u.college_id,
                c.name AS college_name, c.city AS college_city,
                c.state AS college_state, c.website AS college_website
         FROM users u
         LEFT JOIN colleges c ON c.id = u.college_id
         WHERE u.id = ?`
      )
      .get(id);

  const issueSession = (userId) => {
    const user = getUserById(userId);
    const token = jwt.sign({ id: user.id, role: user.role }, activeJwtSecret, {
      expiresIn: '7d',
    });
    return { token, user };
  };

  // Compute dynamic status (R4) and seats_left (R5); status is never stored.
  const withComputedFields = (row) => {
    const now = nowFn();
    const startsMs = Date.parse(row.starts_at);
    const endsMs = Date.parse(row.ends_at);
    const status =
      now < startsMs ? 'Upcoming' : now <= endsMs ? 'Ongoing' : 'Past';
    return {
      ...row,
      category: normalizeCategory(row.category),
      ...(demoMode ? { is_demo: Boolean(row.is_demo) } : {}),
      status,
      seats_left: Math.max(0, row.capacity - row.registered),
    };
  };

  const toParticipantEvent = ({
    revenue,
    to_review,
    auto_approved,
    registered,
    ...event
  }) => {
    if (!demoMode) delete event.is_demo;
    return event;
  };

  // Rule R18: public search returns only safe fields (never revenue, review counts, student data, or emails)
  const toPublicSafeEvent = (ev) => ({
    id: ev.id,
    name: ev.name,
    category: ev.category,
    venue: ev.venue,
    starts_at: ev.starts_at,
    ends_at: ev.ends_at,
    price: ev.price,
    seats_left: ev.seats_left,
    status: ev.status,
    college_name: ev.college_name,
    college_city: ev.college_city,
    cover_image: ev.cover_image || null,
    ...(demoMode && ev.is_demo ? { is_demo: true } : {}),
  });

  // Rule R15: students never see auto_check or flags
  const toStudentRegistration = (row) => {
    if (!row) return row;
    const { auto_check, ...rest } = row;
    return rest;
  };

  // Rule R14: assign unique EVF-XXXXXXXX ticket code and confirm atomically
  const confirmRegistration = (regId, paymentId, amount, { enforceCapacity = false } = {}) => {
    return db.transaction(() => {
      const current = db
        .prepare('SELECT status, ticket_code, event_id FROM registrations WHERE id = ?')
        .get(regId);
      if (current?.status === 'confirmed') {
        return db.prepare(`${REG_LIST_SELECT} WHERE r.id = ?`).get(regId);
      }

      if (enforceCapacity && current?.event_id) {
        const capRow = db
          .prepare(
            `SELECT e.capacity,
                    (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'confirmed') AS registered
             FROM events e WHERE e.id = ?`
          )
          .get(current.event_id);
        if (capRow && capRow.capacity - capRow.registered <= 0) {
          fail(409, 'This event is full');
        }
      }

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = generateTicketCode();
        try {
          db.prepare(
            `UPDATE registrations
             SET status = 'confirmed',
                 amount = ?,
                 razorpay_payment_id = COALESCE(razorpay_payment_id, ?),
                 ticket_code = COALESCE(ticket_code, ?)
             WHERE id = ?`
          ).run(amount, paymentId, code, regId);
          return db.prepare(`${REG_LIST_SELECT} WHERE r.id = ?`).get(regId);
        } catch (err) {
          if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE' && attempt < 4) {
            continue;
          }
          throw err;
        }
      }
      throw new Error('Could not generate a unique ticket code');
    })();
  };

  const getOwnedRegistration = (regId, organizerCollegeId) => {
    const reg = db
      .prepare(
        `SELECT r.*, e.college_id AS event_college_id
         FROM registrations r
         JOIN events e ON e.id = r.event_id
         WHERE r.id = ?`
      )
      .get(regId);
    if (!reg || reg.event_college_id !== organizerCollegeId) {
      fail(404, 'Registration not found');
    }
    return reg;
  };

  const getOwnedEvent = (rawEventId, organizerCollegeId) => {
    const eventId = parseIdParam(rawEventId);
    if (!eventId) fail(404, 'Event not found');
    const event = db
      .prepare('SELECT id, college_id FROM events WHERE id = ?')
      .get(eventId);
    if (!event || event.college_id !== organizerCollegeId) {
      fail(404, 'Event not found');
    }
    return event;
  };

  const assertEventOpen = (ev) => {
    if (ev.status === 'Past') fail(400, 'This event has already ended');
    if (ev.seats_left <= 0) fail(400, 'This event is full');
  };

  const auth = (requiredRole) => (req, res, next) => {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Please log in again' });
    }
    const token = header.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: 'Please log in again' });
    }

    let payload;
    try {
      payload = jwt.verify(token, activeJwtSecret);
    } catch {
      return res.status(401).json({ error: 'Please log in again' });
    }

    const user = getUserById(payload.id);
    if (!user) {
      return res.status(401).json({ error: 'Account not found' });
    }

    if (requiredRole && user.role !== requiredRole) {
      return res
        .status(403)
        .json({ error: `Only ${requiredRole}s can do this` });
    }

    req.user = payload;
    req.currentUser = user;
    next();
  };

  // ---------- health & public search (Rule R18) ----------
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, appName, demoMode });
  });

  app.get(
    '/api/public/events',
    asyncHandler((req, res) => {
      const q = clean(req.query.q).toLowerCase();
      const rows = db
        .prepare(`${EVENT_SELECT} ORDER BY e.starts_at ASC`)
        .all()
        .map(withComputedFields)
        .filter((ev) => ev.status !== 'Past' && matchesEventQuery(ev, q));

      res.json({ events: rows.slice(0, 10).map(toPublicSafeEvent) });
    })
  );

  // ---------- auth ----------
  app.post(
    '/api/auth/signup',
    asyncHandler((req, res) => {
      const body = req.body || {};
      const role = body.role;
      const name = clean(body.name);
      const email = clean(body.email).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      const phone = clean(body.phone);
      const homeCollege = clean(body.home_college);
      const college =
        body.college && typeof body.college === 'object' ? body.college : {};

      if (!['organizer', 'participant'].includes(role)) {
        fail(400, 'Choose organizer or participant');
      }
      if (!name || !email || !password) {
        fail(400, 'Name, email and password are required');
      }
      if (!EMAIL_RE.test(email)) {
        fail(400, 'Enter a valid email address');
      }
      if (password.length < 6) {
        fail(400, 'Password must be at least 6 characters');
      }
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
        fail(409, 'This email is already registered. Log in instead.');
      }

      const passwordHash = bcrypt.hashSync(password, BCRYPT_ROUNDS);

      const createUser = db.transaction(() => {
        let collegeId = null;
        if (role === 'organizer') {
          const cName = clean(college.name);
          const cCity = clean(college.city);
          if (!cName || !cCity) {
            fail(400, 'College name and city are required');
          }
          // Rule R1: match existing college case-insensitively or create it
          const existing = db
            .prepare('SELECT id FROM colleges WHERE name = ?')
            .get(cName);
          collegeId = existing
            ? existing.id
            : Number(
                db
                  .prepare(
                    `INSERT INTO colleges (name, city, state, website, contact_phone)
                     VALUES (?, ?, ?, ?, ?)`
                  )
                  .run(
                    cName,
                    cCity,
                    clean(college.state),
                    clean(college.website),
                    phone
                  ).lastInsertRowid
              );
        }

        const result = db
          .prepare(
            `INSERT INTO users (role, name, email, password_hash, phone, college_id, home_college)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            role,
            name,
            email,
            passwordHash,
            phone,
            collegeId,
            role === 'participant' ? homeCollege : ''
          );

        return Number(result.lastInsertRowid);
      });

      res.status(201).json(issueSession(createUser()));
    })
  );

  app.post(
    '/api/auth/login',
    loginLimiter,
    asyncHandler((req, res) => {
      const body = req.body || {};
      const email = clean(body.email).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';

      if (!email || !password) {
        fail(401, 'Wrong email or password');
      }

      const row = db
        .prepare('SELECT id, password_hash FROM users WHERE email = ?')
        .get(email);

      if (!row || !bcrypt.compareSync(password, row.password_hash)) {
        fail(401, 'Wrong email or password');
      }

      res.json(issueSession(row.id));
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
    asyncHandler((req, res) => {
      const q = clean(req.query.q).toLowerCase();
      // Rule R4: exclude Past events
      const rows = db
        .prepare(`${EVENT_SELECT} ORDER BY e.starts_at ASC`)
        .all()
        .map(withComputedFields)
        .filter((ev) => ev.status !== 'Past' && matchesEventQuery(ev, q));

      res.json({ events: rows.map(toParticipantEvent) });
    })
  );

  app.get(
    '/api/events/:id',
    auth(),
    asyncHandler((req, res) => {
      const id = parseIdParam(req.params.id);
      if (!id) fail(404, 'Event not found');

      const row = db.prepare(`${EVENT_SELECT} WHERE e.id = ?`).get(id);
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

      const row = db.prepare(`${EVENT_SELECT} WHERE e.id = ?`).get(eventId);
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

      const existing = db
        .prepare(
          'SELECT * FROM registrations WHERE event_id = ? AND user_id = ?'
        )
        .get(ev.id, req.currentUser.id);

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

      const check = evaluateRegistration({
        details,
        aiResult,
        db,
        eventId: ev.id,
        userId: req.currentUser.id,
        imgHash,
      });

      const verification = check.flags.length === 0 ? 'approved' : 'pending';
      const reviewMethod = verification === 'approved' ? 'auto' : null;
      const autoCheckJson = JSON.stringify(check);
      const acceptedAt = new Date(nowFn()).toISOString();

      let regId;
      if (existing) {
        // Rule R12: rejected student resubmitting resets reject_reason and re-runs check
        db.prepare(
          `UPDATE registrations
           SET student_name = ?, id_card_name = ?, student_college = ?,
               college_id_number = ?, college_address = ?, id_card_image = ?,
               id_image_hash = ?, auto_check = ?, review_method = ?,
               verification = ?, reject_reason = NULL,
               declaration_accepted_at = ?, declaration_version = ?
           WHERE id = ?`
        ).run(
          details.student_name,
          details.id_card_name,
          details.student_college,
          details.college_id_number,
          details.college_address,
          img,
          imgHash,
          autoCheckJson,
          reviewMethod,
          verification,
          acceptedAt,
          DECLARATION_VERSION,
          existing.id
        );
        regId = existing.id;
      } else {
        try {
          const inserted = db
            .prepare(
              `INSERT INTO registrations (
                event_id, user_id, amount, student_name, id_card_name,
                student_college, college_id_number, college_address,
                id_card_image, id_image_hash, auto_check, review_method,
                verification, declaration_accepted_at, declaration_version
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              ev.id,
              req.currentUser.id,
              ev.price,
              details.student_name,
              details.id_card_name,
              details.student_college,
              details.college_id_number,
              details.college_address,
              img,
              imgHash,
              autoCheckJson,
              reviewMethod,
              verification,
              acceptedAt,
              DECLARATION_VERSION
            );
          regId = Number(inserted.lastInsertRowid);
        } catch (err) {
          if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            fail(409, 'You already have a registration for this event');
          }
          throw err;
        }
      }

      const saved = db
        .prepare(`${REG_LIST_SELECT} WHERE r.id = ?`)
        .get(regId);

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

      const reg = db
        .prepare('SELECT * FROM registrations WHERE id = ? AND user_id = ?')
        .get(regId, req.currentUser.id);
      if (!reg) fail(404, 'Registration not found');
      if (reg.status === 'confirmed') {
        fail(409, 'You already have a ticket for this event');
      }
      if (reg.verification !== 'approved') {
        fail(403, 'The organizer has not verified your student details yet');
      }

      const row = db
        .prepare(`${EVENT_SELECT} WHERE e.id = ?`)
        .get(reg.event_id);
      if (!row) fail(404, 'Event not found');
      const ev = withComputedFields(row);
      assertEventOpen(ev);

      if (ev.price === 0) {
        const confirmed = confirmRegistration(reg.id, null, 0, {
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
        },
        keyId: razorpayKeyId,
        keySecret: razorpayKeySecret,
        fetchImpl,
      });

      db.prepare(
        'UPDATE registrations SET razorpay_order_id = ?, amount = ? WHERE id = ?'
      ).run(order.id, ev.price, reg.id);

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
    asyncHandler((req, res) => {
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

      const reg = db
        .prepare('SELECT * FROM registrations WHERE id = ? AND user_id = ?')
        .get(regId, req.currentUser.id);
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

      const ev = db
        .prepare('SELECT price FROM events WHERE id = ?')
        .get(reg.event_id);
      const confirmed = confirmRegistration(reg.id, paymentId, ev ? ev.price : reg.amount);
      res.json({ registration: toStudentRegistration(confirmed) });
    })
  );

  app.get(
    '/api/my/registrations',
    auth('participant'),
    asyncHandler((req, res) => {
      const registrations = db
        .prepare(
          `${REG_LIST_SELECT}
           WHERE r.user_id = ?
           ORDER BY e.starts_at ASC`
        )
        .all(req.currentUser.id)
        .map(toStudentRegistration);
      res.json({ registrations });
    })
  );

  // ---------- organizer routes (Rules R1–R4, R11, R15–R16) ----------
  app.post(
    '/api/events',
    auth('organizer'),
    asyncHandler((req, res) => {
      const me = req.currentUser;
      if (!me.college_id) {
        fail(403, 'Organizer account is not linked to a college');
      }

      const body = req.body || {};
      const name = clean(body.name);
      const venue = clean(body.venue);
      const startsMs = Date.parse(body.starts_at);
      const endsMs = Date.parse(body.ends_at);
      const price = parseStrictInt(body.price, 0);
      const capacity = parseStrictInt(body.capacity, 100);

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

      let coverImage = null;
      if (body.cover_image !== undefined && body.cover_image !== null && body.cover_image !== '') {
        if (!isValidImageDataUrl(body.cover_image)) {
          fail(
            400,
            'Upload a valid JPEG, PNG, or WebP cover image (max 2.5 MB)'
          );
        }
        coverImage = body.cover_image;
      }

      const result = db
        .prepare(
          `INSERT INTO events (
            college_id, organizer_id, name, description, category, venue,
            starts_at, ends_at, price, capacity, cover_image
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          me.college_id,
          me.id,
          name,
          clean(body.description),
          normalizeCategory(body.category),
          venue,
          new Date(startsMs).toISOString(),
          new Date(endsMs).toISOString(),
          price,
          capacity,
          coverImage
        );

      const created = db
        .prepare(`${EVENT_SELECT} WHERE e.id = ?`)
        .get(Number(result.lastInsertRowid));

      res.status(201).json({ event: withComputedFields(created) });
    })
  );

  app.post(
    '/api/events/:id/cover',
    auth('organizer'),
    asyncHandler((req, res) => {
      const event = getOwnedEvent(req.params.id, req.currentUser.college_id);

      const coverImage = req.body?.cover_image;
      if (!isValidImageDataUrl(coverImage)) {
        fail(
          400,
          'Upload a valid JPEG, PNG, or WebP cover image (max 2.5 MB)'
        );
      }

      db.prepare('UPDATE events SET cover_image = ? WHERE id = ?').run(
        coverImage,
        event.id
      );

      const updated = db
        .prepare(`${EVENT_SELECT} WHERE e.id = ?`)
        .get(event.id);
      res.json({ event: withComputedFields(updated) });
    })
  );

  app.get(
    '/api/organizer/events',
    auth('organizer'),
    asyncHandler((req, res) => {
      const me = req.currentUser;
      const events = db
        .prepare(`${EVENT_SELECT} WHERE e.college_id = ? ORDER BY e.starts_at DESC`)
        .all(me.college_id)
        .map(withComputedFields);
      res.json({ events });
    })
  );

  app.get(
    '/api/organizer/events/:id/registrations',
    auth('organizer'),
    asyncHandler((req, res) => {
      const event = getOwnedEvent(req.params.id, req.currentUser.college_id);

      const registrations = db
        .prepare(
          `${REG_LIST_SELECT}
           WHERE r.event_id = ?
           ORDER BY (r.verification = 'pending') DESC, r.id DESC`
        )
        .all(event.id);

      res.json({ registrations });
    })
  );

  app.get(
    '/api/organizer/registrations/:id/id-card',
    auth('organizer'),
    asyncHandler((req, res) => {
      const regId = parseIdParam(req.params.id);
      if (!regId) fail(404, 'Registration not found');

      const reg = getOwnedRegistration(regId, req.currentUser.college_id);
      res.json({ image: reg.id_card_image });
    })
  );

  app.post(
    '/api/organizer/registrations/:id/review',
    auth('organizer'),
    asyncHandler((req, res) => {
      const regId = parseIdParam(req.params.id);
      if (!regId) fail(404, 'Registration not found');

      const reg = getOwnedRegistration(regId, req.currentUser.college_id);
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

      db.prepare(
        `UPDATE registrations
         SET verification = ?, reject_reason = ?, review_method = 'organizer'
         WHERE id = ?`
      ).run(
        decision === 'approve' ? 'approved' : 'rejected',
        decision === 'reject' ? reason : null,
        reg.id
      );

      res.json({ ok: true });
    })
  );

  app.post(
    '/api/organizer/events/:id/review-bulk',
    auth('organizer'),
    asyncHandler((req, res) => {
      const event = getOwnedEvent(req.params.id, req.currentUser.college_id);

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
      const approveStmt = db.prepare(
        `UPDATE registrations
         SET verification = 'approved', reject_reason = NULL, review_method = 'organizer'
         WHERE id = ? AND event_id = ? AND status != 'confirmed'`
      );

      const approved = db.transaction(() =>
        uniqueIds.reduce((sum, id) => sum + approveStmt.run(id, event.id).changes, 0)
      )();

      res.json({ approved });
    })
  );

  app.post(
    '/api/organizer/checkin',
    auth('organizer'),
    asyncHandler((req, res) => {
      const me = req.currentUser;
      const code = clean(req.body?.ticket_code).toUpperCase();
      if (!code) {
        fail(400, 'Enter a ticket code');
      }

      const reg = db
        .prepare(
          `SELECT r.id, r.status, r.checked_in, r.ticket_code,
                  e.college_id AS event_college_id, e.name AS event_name,
                  COALESCE(r.student_name, u.name) AS attendee_name
           FROM registrations r
           JOIN events e ON e.id = r.event_id
           JOIN users u ON u.id = r.user_id
           WHERE r.ticket_code = ?`
        )
        .get(code);

      if (!reg || reg.event_college_id !== me.college_id) {
        fail(404, 'No valid ticket with this code for your college');
      }
      if (reg.status !== 'confirmed') {
        fail(400, 'This ticket is not confirmed');
      }
      if (reg.checked_in === 1) {
        fail(409, `${reg.attendee_name} is already checked in`);
      }

      const update = db
        .prepare('UPDATE registrations SET checked_in = 1 WHERE id = ? AND checked_in = 0')
        .run(reg.id);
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

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, req, res, next) => {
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
