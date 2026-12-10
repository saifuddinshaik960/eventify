import test from 'node:test';
import assert from 'node:assert/strict';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { createRawRequester } from './helpers/httpRequester.js';

const TEST_SECRET = 'test-only-jwt-secret-value';

async function startTestServer({ nowFn } = {}) {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
    nowFn,
  });

  return { db, req: createRawRequester(app), close: async () => db.close() };
}

test('GET /api/public/events requires no login, caps at 10 results, excludes Past, and returns only R18 safe fields', async () => {
  const fixedNow = Date.parse('2026-12-10T10:00:00.000Z');
  const ctx = await startTestServer({ nowFn: () => fixedNow });

  try {
    const org = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Org Public',
        email: 'org@pub.local',
        password: 'password123',
        college: { name: 'Public Host College', city: 'Pune' },
      },
    });
    const stu = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Stu', email: 'stu@pub.local', password: 'password123' },
    });

    // Create 1 Past event + 12 Upcoming events
    await ctx.req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Past Hidden Event',
        venue: 'Old Audi',
        starts_at: '2026-12-01T10:00:00Z',
        ends_at: '2026-12-01T12:00:00Z',
        price: 100,
        capacity: 10,
      },
    });

    const createdIds = [];
    for (let i = 1; i <= 12; i += 1) {
      const ev = await ctx.req('/api/events', {
        method: 'POST',
        token: org.json.token,
        body: {
          name: `Public Event ${String(i).padStart(2, '0')}`,
          description: 'Private description not in R18',
          category: i === 1 ? 'Hackathon' : 'Workshop',
          venue: `Room ${i}`,
          starts_at: `2026-12-${String(11 + i).padStart(2, '0')}T10:00:00Z`,
          ends_at: `2026-12-${String(11 + i).padStart(2, '0')}T14:00:00Z`,
          price: i * 50,
          capacity: 10,
        },
      });
      createdIds.push(ev.json.event.id);
    }

    // Add 1 confirmed registration on first event to verify seats_left === 9
    ctx.db
      .prepare("INSERT INTO registrations (event_id, user_id, status, verification, amount, ticket_code) VALUES (?, ?, 'confirmed', 'approved', 50, 'EVF-AABBCCDD')")
      .run(createdIds[0], stu.json.user.id);

    // Unauthenticated call succeeds and returns at most 10 non-Past events
    const res = await ctx.req('/api/public/events');
    assert.equal(res.status, 200);
    assert.equal(res.json.events.length, 10);
    assert.equal(res.json.events.some((e) => e.name === 'Past Hidden Event'), false);

    // Verify exact R18 allowed keys only
    const expectedKeys = [
      'category',
      'college_city',
      'college_name',
      'cover_image',
      'ends_at',
      'id',
      'name',
      'price',
      'seats_left',
      'starts_at',
      'status',
      'venue',
    ];
    for (const ev of res.json.events) {
      assert.deepEqual(Object.keys(ev).sort(), expectedKeys);
      assert.equal(ev.revenue, undefined);
      assert.equal(ev.to_review, undefined);
      assert.equal(ev.auto_approved, undefined);
      assert.equal(ev.registered, undefined);
      assert.equal(ev.organizer_id, undefined);
      assert.equal(ev.email, undefined);
    }

    assert.equal(res.json.events[0].seats_left, 9);

    // Search query ?q= filters safely
    const filtered = await ctx.req('/api/public/events?q=Hackathon');
    assert.equal(filtered.status, 200);
    assert.equal(filtered.json.events.length, 1);
    assert.equal(filtered.json.events[0].name, 'Public Event 01');
  } finally {
    await ctx.close();
  }
});
