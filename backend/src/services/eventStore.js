import { fail, normalizeCategory, parseIdParam } from '../lib/validation.js';
import { generateTicketCode } from './payments.js';

export const EVENT_SELECT = `
  SELECT e.*,
    c.name AS college_name,
    c.city AS college_city,
    c.state AS college_state,
    COALESCE(agg.registered, 0) AS registered,
    COALESCE(agg.revenue, 0) AS revenue,
    COALESCE(agg.to_review, 0) AS to_review,
    COALESCE(agg.auto_approved, 0) AS auto_approved
  FROM events e
  JOIN colleges c ON c.id = e.college_id
  LEFT JOIN (
    SELECT event_id,
      SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS registered,
      COALESCE(SUM(CASE WHEN status = 'confirmed' THEN amount ELSE 0 END), 0) AS revenue,
      SUM(CASE WHEN verification = 'pending' THEN 1 ELSE 0 END) AS to_review,
      SUM(CASE WHEN review_method = 'auto' THEN 1 ELSE 0 END) AS auto_approved
    FROM registrations
    GROUP BY event_id
  ) agg ON agg.event_id = e.id
`;

export const REG_LIST_SELECT = `
  SELECT r.id, r.status, r.verification, r.reject_reason, r.amount, r.ticket_code,
         r.checked_in, r.razorpay_payment_id, r.created_at,
         r.student_name, r.id_card_name, r.student_college, r.college_id_number,
         r.college_address, r.custom_responses, r.auto_check, r.review_method,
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

export function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export const isUniqueConstraintError = (err) =>
  err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || err?.code === '23505';

/**
 * Builds cohesive event/registration projections, ownership checks, and atomic confirmation helpers.
 */
export function createEventStore({ db: adapter, nowFn, demoMode }) {
  // Compute dynamic status (R4) and seats_left (R5); status is never stored.
  const withComputedFields = (row) => {
    const now = nowFn();
    const startsMs = Date.parse(row.starts_at);
    const endsMs = Date.parse(row.ends_at);
    const cancelled = Number(row.cancelled ?? 0) === 1;
    const status = cancelled
      ? 'Cancelled'
      : now < startsMs
        ? 'Upcoming'
        : now <= endsMs
          ? 'Ongoing'
          : 'Past';
    const capacity = Number(row.capacity ?? 0);
    const registered = Number(row.registered ?? 0);
    return {
      ...row,
      cancelled,
      price: Number(row.price ?? 0),
      capacity,
      registered,
      revenue: Number(row.revenue ?? 0),
      to_review: Number(row.to_review ?? 0),
      auto_approved: Number(row.auto_approved ?? 0),
      category: normalizeCategory(row.category),
      custom_fields: parseJsonArray(row.custom_fields),
      ...(demoMode ? { is_demo: Boolean(row.is_demo) } : {}),
      status,
      seats_left: Math.max(0, capacity - registered),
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

  const withParsedCustomResponses = (row) => {
    if (!row) return row;
    return {
      ...row,
      custom_responses: parseJsonObject(row.custom_responses),
    };
  };

  // Rule R15: students never see auto_check or flags
  const toStudentRegistration = (row) => {
    if (!row) return row;
    const { auto_check, ...rest } = withParsedCustomResponses(row);
    return {
      ...rest,
      amount: Number(rest.amount ?? 0),
      checked_in: Number(rest.checked_in ?? 0),
    };
  };

  // Rule R14: assign unique EVF-XXXXXXXX ticket code and confirm atomically
  const confirmRegistration = async (
    regId,
    paymentId,
    amount,
    { enforceCapacity = false } = {}
  ) => {
    return adapter.transaction(async (tx) => {
      const current = await tx.get(
        'SELECT status, ticket_code, event_id FROM registrations WHERE id = ?',
        regId
      );
      if (current?.status === 'confirmed') {
        const existing = await tx.get(`${REG_LIST_SELECT} WHERE r.id = ?`, regId);
        return { registration: existing, justConfirmed: false };
      }

      if (enforceCapacity && current?.event_id) {
        if (tx.dialect === 'postgres') {
          await tx.get('SELECT id FROM events WHERE id = ? FOR UPDATE', current.event_id);
        }
        const capRow = await tx.get(
          `SELECT e.capacity,
                  (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'confirmed') AS registered
           FROM events e WHERE e.id = ?`,
          current.event_id
        );
        if (capRow && Number(capRow.capacity) - Number(capRow.registered) <= 0) {
          fail(409, 'This event is full');
        }
      }

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = generateTicketCode();
        try {
          await tx.run(
            `UPDATE registrations
             SET status = 'confirmed',
                 amount = ?,
                 razorpay_payment_id = COALESCE(razorpay_payment_id, ?),
                 ticket_code = COALESCE(ticket_code, ?)
             WHERE id = ?`,
            amount,
            paymentId,
            code,
            regId
          );
          const confirmed = await tx.get(`${REG_LIST_SELECT} WHERE r.id = ?`, regId);
          return { registration: confirmed, justConfirmed: true };
        } catch (err) {
          if (isUniqueConstraintError(err) && attempt < 4) {
            continue;
          }
          throw err;
        }
      }
      throw new Error('Could not generate a unique ticket code');
    });
  };

  const getOwnedRegistration = async (regId, organizerCollegeId) => {
    const reg = await adapter.get(
      `SELECT r.*, e.college_id AS event_college_id
       FROM registrations r
       JOIN events e ON e.id = r.event_id
       WHERE r.id = ?`,
      regId
    );
    if (!reg || reg.event_college_id !== organizerCollegeId) {
      fail(404, 'Registration not found');
    }
    return reg;
  };

  const getOwnedEvent = async (rawEventId, organizerCollegeId) => {
    const eventId = parseIdParam(rawEventId);
    if (!eventId) fail(404, 'Event not found');
    const event = await adapter.get(
      'SELECT id, college_id, custom_fields FROM events WHERE id = ?',
      eventId
    );
    if (!event || event.college_id !== organizerCollegeId) {
      fail(404, 'Event not found');
    }
    return {
      ...event,
      custom_fields: parseJsonArray(event.custom_fields),
    };
  };

  const assertEventOpen = (ev) => {
    if (ev.cancelled || ev.status === 'Cancelled') fail(400, 'This event has been cancelled');
    if (ev.status === 'Past') fail(400, 'This event has already ended');
    if (ev.seats_left <= 0) fail(400, 'This event is full');
  };

  return {
    withComputedFields,
    withParsedCustomResponses,
    toParticipantEvent,
    toPublicSafeEvent,
    toStudentRegistration,
    confirmRegistration,
    getOwnedRegistration,
    getOwnedEvent,
    assertEventOpen,
  };
}
