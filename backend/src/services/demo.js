import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { clean, validateCustomFields } from '../lib/validation.js';

const BCRYPT_ROUNDS = 10;

/**
 * Seeds demo records strictly from a human-provided JSON file.
 * Never invents sample colleges, events, prices, people, or photos.
 */
export function seedDemo({ db, filePath }) {
  if (!filePath || !fs.existsSync(filePath)) {
    return {
      seeded: false,
      reason: 'missing_file',
      message: `No human-provided demo dataset found at ${filePath || '(unset)'}. Skipping without inventing data.`,
    };
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid JSON in demo dataset: ${err.message}`);
  }

  const colleges = Array.isArray(data?.colleges) ? data.colleges : [];
  const organizers = Array.isArray(data?.organizers) ? data.organizers : [];
  const participants = Array.isArray(data?.participants) ? data.participants : [];
  const events = Array.isArray(data?.events) ? data.events : [];
  const registrations = Array.isArray(data?.registrations) ? data.registrations : [];

  if (
    colleges.length === 0 &&
    organizers.length === 0 &&
    participants.length === 0 &&
    events.length === 0
  ) {
    return {
      seeded: false,
      reason: 'empty_dataset',
      message: 'Demo dataset is empty. Provide college and event entries before seeding.',
    };
  }

  const collegeIdByName = new Map();
  const userIdByEmail = new Map();
  const eventIdByKey = new Map();

  const counts = db.transaction(() => {
    let insertedColleges = 0;
    let insertedUsers = 0;
    let insertedEvents = 0;
    let insertedRegistrations = 0;

    for (const c of colleges) {
      const name = clean(c?.name);
      const city = clean(c?.city);
      if (!name || !city) {
        throw new Error('Each demo college requires name and city');
      }
      const existing = db
        .prepare('SELECT id FROM colleges WHERE name = ?')
        .get(name);
      if (existing) {
        collegeIdByName.set(name.toLowerCase(), existing.id);
        continue;
      }
      const res = db
        .prepare(
          `INSERT INTO colleges (name, city, state, website, contact_phone, is_demo)
           VALUES (?, ?, ?, ?, ?, 1)`
        )
        .run(
          name,
          city,
          clean(c.state),
          clean(c.website),
          clean(c.contact_phone)
        );
      collegeIdByName.set(name.toLowerCase(), Number(res.lastInsertRowid));
      insertedColleges += 1;
    }

    for (const o of organizers) {
      const name = clean(o?.name);
      const email = clean(o?.email).toLowerCase();
      const password = typeof o?.password === 'string' ? o.password : '';
      const collegeName = clean(o?.college_name);
      if (!name || !email || password.length < 6 || !collegeName) {
        throw new Error('Each demo organizer requires name, email, password (>=6), and college_name');
      }
      const collegeId =
        collegeIdByName.get(collegeName.toLowerCase()) ||
        db.prepare('SELECT id FROM colleges WHERE name = ?').get(collegeName)?.id;
      if (!collegeId) {
        throw new Error(`Demo organizer college not found: ${collegeName}`);
      }
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        userIdByEmail.set(email, existing.id);
        continue;
      }
      const res = db
        .prepare(
          `INSERT INTO users (role, name, email, password_hash, phone, college_id, home_college, is_demo)
           VALUES ('organizer', ?, ?, ?, ?, ?, '', 1)`
        )
        .run(name, email, bcrypt.hashSync(password, BCRYPT_ROUNDS), clean(o.phone), collegeId);
      userIdByEmail.set(email, Number(res.lastInsertRowid));
      insertedUsers += 1;
    }

    for (const p of participants) {
      const name = clean(p?.name);
      const email = clean(p?.email).toLowerCase();
      const password = typeof p?.password === 'string' ? p.password : '';
      if (!name || !email || password.length < 6) {
        throw new Error('Each demo participant requires name, email, and password (>=6)');
      }
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        userIdByEmail.set(email, existing.id);
        continue;
      }
      const res = db
        .prepare(
          `INSERT INTO users (role, name, email, password_hash, phone, college_id, home_college, is_demo)
           VALUES ('participant', ?, ?, ?, ?, NULL, ?, 1)`
        )
        .run(name, email, bcrypt.hashSync(password, BCRYPT_ROUNDS), clean(p.phone), clean(p.home_college));
      userIdByEmail.set(email, Number(res.lastInsertRowid));
      insertedUsers += 1;
    }

    for (const ev of events) {
      const name = clean(ev?.name);
      const venue = clean(ev?.venue);
      const orgEmail = clean(ev?.organizer_email).toLowerCase();
      const startsMs = Date.parse(ev?.starts_at);
      const endsMs = Date.parse(ev?.ends_at);
      const price = Number(ev?.price ?? 0);
      const capacity = Number(ev?.capacity ?? 100);

      if (
        !name ||
        !venue ||
        !orgEmail ||
        !Number.isFinite(startsMs) ||
        !Number.isFinite(endsMs) ||
        endsMs <= startsMs ||
        !Number.isInteger(price) ||
        price < 0 ||
        !Number.isInteger(capacity) ||
        capacity < 1
      ) {
        throw new Error(`Invalid demo event entry: ${name || '(unnamed)'}`);
      }

      const orgRow = db
        .prepare('SELECT id, college_id FROM users WHERE email = ? AND role = ?')
        .get(orgEmail, 'organizer');
      if (!orgRow || !orgRow.college_id) {
        throw new Error(`Demo event organizer not found: ${orgEmail}`);
      }

      const startsIso = new Date(startsMs).toISOString();
      const endsIso = new Date(endsMs).toISOString();
      let customFieldsJson = '[]';
      if (ev.custom_fields !== undefined) {
        const cfCheck = validateCustomFields(ev.custom_fields);
        if (!cfCheck.valid) {
          throw new Error(`Invalid custom_fields on demo event ${name}: ${cfCheck.error}`);
        }
        customFieldsJson = JSON.stringify(cfCheck.fields);
      }
      const existingEvent = db
        .prepare(
          'SELECT id FROM events WHERE college_id = ? AND name = ? AND starts_at = ?'
        )
        .get(orgRow.college_id, name, startsIso);
      if (existingEvent) {
        eventIdByKey.set(name.toLowerCase(), existingEvent.id);
        continue;
      }

      const res = db
        .prepare(
          `INSERT INTO events (
            college_id, organizer_id, name, description, category, venue,
            starts_at, ends_at, price, capacity, cover_image, custom_fields, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          orgRow.college_id,
          orgRow.id,
          name,
          clean(ev.description),
          clean(ev.category),
          venue,
          startsIso,
          endsIso,
          price,
          capacity,
          clean(ev.cover_image) || null,
          customFieldsJson
        );
      eventIdByKey.set(name.toLowerCase(), Number(res.lastInsertRowid));
      insertedEvents += 1;
    }

    for (const reg of registrations) {
      const eventName = clean(reg?.event_name).toLowerCase();
      const userEmail = clean(reg?.user_email).toLowerCase();
      const eventId = eventIdByKey.get(eventName);
      const userId = userIdByEmail.get(userEmail);
      if (!eventId || !userId) continue;

      const status = reg?.status === 'confirmed' ? 'confirmed' : 'pending';
      const verification = ['pending', 'approved', 'rejected'].includes(reg?.verification)
        ? reg.verification
        : 'pending';

      const regRes = db.prepare(
        `INSERT OR IGNORE INTO registrations (
          event_id, user_id, status, verification, student_name, id_card_name,
          student_college, college_id_number, college_address, amount,
          ticket_code, checked_in, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        eventId,
        userId,
        status,
        verification,
        clean(reg.student_name),
        clean(reg.id_card_name),
        clean(reg.student_college),
        clean(reg.college_id_number),
        clean(reg.college_address),
        Number.isInteger(Number(reg.amount)) ? Number(reg.amount) : 0,
        clean(reg.ticket_code) || null,
        reg.checked_in ? 1 : 0
      );
      insertedRegistrations += regRes.changes;
    }

    return {
      colleges: insertedColleges,
      users: insertedUsers,
      events: insertedEvents,
      registrations: insertedRegistrations,
    };
  })();

  return { seeded: true, counts };
}

/**
 * Removes only demo rows (is_demo = 1) and records that depend on them,
 * leaving non-demo data intact.
 */
export function clearDemo(db) {
  return db.transaction(() => {
    const regDel = db
      .prepare(
        `DELETE FROM registrations
         WHERE is_demo = 1
            OR event_id IN (SELECT id FROM events WHERE is_demo = 1)
            OR event_id IN (
              SELECT e.id FROM events e
              JOIN colleges c ON c.id = e.college_id
              JOIN users u ON u.id = e.organizer_id
              WHERE c.is_demo = 1 OR u.is_demo = 1
            )
            OR user_id IN (SELECT id FROM users WHERE is_demo = 1)
            OR user_id IN (SELECT id FROM users WHERE college_id IN (SELECT id FROM colleges WHERE is_demo = 1))`
      )
      .run().changes;

    const eventDel = db
      .prepare(
        `DELETE FROM events
         WHERE is_demo = 1
            OR college_id IN (SELECT id FROM colleges WHERE is_demo = 1)
            OR organizer_id IN (SELECT id FROM users WHERE is_demo = 1)`
      )
      .run().changes;

    const userDel = db
      .prepare(
        `DELETE FROM users
         WHERE is_demo = 1
            OR college_id IN (SELECT id FROM colleges WHERE is_demo = 1)`
      )
      .run().changes;

    const collegeDel = db
      .prepare('DELETE FROM colleges WHERE is_demo = 1')
      .run().changes;

    return {
      registrations: regDel,
      events: eventDel,
      users: userDel,
      colleges: collegeDel,
    };
  })();
}
