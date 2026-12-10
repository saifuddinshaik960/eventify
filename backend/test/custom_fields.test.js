import test from 'node:test';
import assert from 'node:assert/strict';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { createRawRequester } from './helpers/httpRequester.js';

const TEST_SECRET = 'custom-fields-test-secret';
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

test('Organizer custom registration fields validate schemas, enforce student responses, isolate privacy, and sanitize CSV export', async () => {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
    nowFn: () => Date.parse('2026-12-10T09:00:00Z'),
  });
  const req = createRawRequester(app);

  try {
    const org = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'organizer',
        name: 'Custom Org',
        email: 'org@cf.local',
        password: 'Password123',
        college: { name: 'CF Institute', city: 'Nellore' },
      },
    });
    assert.equal(org.status, 201);

    const stu1 = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'participant',
        name: 'Student One',
        email: 's1@cf.local',
        password: 'Password123',
      },
    });
    const stu2 = await req('/api/auth/signup', {
      method: 'POST',
      body: {
        role: 'participant',
        name: 'Student Two',
        email: 's2@cf.local',
        password: 'Password123',
      },
    });
    assert.equal(stu1.status, 201);
    assert.equal(stu2.status, 201);

    // Invalid custom field definitions fail with 400
    const badSelect = await req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Hack Day',
        venue: 'Main Hall',
        starts_at: '2026-12-20T10:00:00Z',
        ends_at: '2026-12-20T18:00:00Z',
        price: 0,
        capacity: 50,
        custom_fields: [{ label: 'T-Shirt Size', type: 'select', required: true, options: [] }],
      },
    });
    assert.equal(badSelect.status, 400);

    const badType = await req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Hack Day',
        venue: 'Main Hall',
        starts_at: '2026-12-20T10:00:00Z',
        ends_at: '2026-12-20T18:00:00Z',
        price: 0,
        capacity: 50,
        custom_fields: [{ label: 'Secret', type: 'file', required: false }],
      },
    });
    assert.equal(badType.status, 400);

    // Valid creation with text, select, url, number, and checkbox fields
    const created = await req('/api/events', {
      method: 'POST',
      token: org.json.token,
      body: {
        name: 'Hack Day',
        venue: 'Main Hall',
        starts_at: '2026-12-20T10:00:00Z',
        ends_at: '2026-12-20T18:00:00Z',
        price: 0,
        capacity: 50,
        custom_fields: [
          { label: 'Team Name', type: 'text', required: true, placeholder: 'Alpha' },
          {
            label: 'T-Shirt Size',
            type: 'select',
            required: true,
            options: ['S', 'M', 'L'],
          },
          { label: 'GitHub Link', type: 'url', required: false },
          { label: 'Team Size', type: 'number', required: false },
          { label: 'Agree Code of Conduct', type: 'checkbox', required: true },
        ],
      },
    });
    assert.equal(created.status, 201);
    const ev = created.json.event;
    assert.equal(ev.custom_fields.length, 5);
    assert.equal(ev.custom_fields[0].id, 'team_name');
    assert.equal(ev.custom_fields[1].id, 't_shirt_size');

    // Organizer can edit event custom_fields via PATCH /api/events/:id preserving slug ID
    const patched = await req(`/api/events/${ev.id}`, {
      method: 'PATCH',
      token: org.json.token,
      body: {
        custom_fields: [
          { ...ev.custom_fields[0], label: 'Squad Name' },
          ...ev.custom_fields.slice(1),
        ],
      },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.event.custom_fields[0].id, 'team_name');
    assert.equal(patched.json.event.custom_fields[0].label, 'Squad Name');

    // Public search obeys R18 (safe fields only, no custom_responses)
    const pub = await req('/api/public/events?q=Hack');
    assert.equal(pub.status, 200);
    assert.equal(pub.json.events[0].custom_responses, undefined);
    assert.equal(pub.json.events[0].custom_fields, undefined);

    const baseStuPayload = {
      student_name: 'Student One',
      id_card_name: 'Student One',
      student_college: 'CF Institute',
      college_id_number: 'CF-101',
      college_address: 'Nellore',
      id_card_image: SAMPLE_JPEG,
      accept_declaration: true,
    };

    // Missing required custom field fails -> 400
    const missingCustom = await req(`/api/events/${ev.id}/register`, {
      method: 'POST',
      token: stu1.json.token,
      body: {
        ...baseStuPayload,
        custom_responses: {
          t_shirt_size: 'M',
          agree_code_of_conduct: true,
        },
      },
    });
    assert.equal(missingCustom.status, 400);
    assert.match(missingCustom.json.error, /Squad Name/);

    // Invalid select option fails -> 400
    const badOption = await req(`/api/events/${ev.id}/register`, {
      method: 'POST',
      token: stu1.json.token,
      body: {
        ...baseStuPayload,
        custom_responses: {
          team_name: 'Team Rocket',
          t_shirt_size: 'XXXL',
          agree_code_of_conduct: true,
        },
      },
    });
    assert.equal(badOption.status, 400);

    // Invalid URL protocol fails -> 400
    const badUrl = await req(`/api/events/${ev.id}/register`, {
      method: 'POST',
      token: stu1.json.token,
      body: {
        ...baseStuPayload,
        custom_responses: {
          team_name: 'Team Rocket',
          t_shirt_size: 'M',
          github_link: 'javascript:alert(1)',
          agree_code_of_conduct: true,
        },
      },
    });
    assert.equal(badUrl.status, 400);

    // Valid registration succeeds, strips unknown keys, and preserves student privacy (R15)
    const regOk = await req(`/api/events/${ev.id}/register`, {
      method: 'POST',
      token: stu1.json.token,
      body: {
        ...baseStuPayload,
        custom_responses: {
          team_name: '=SUM(1,2)',
          t_shirt_size: 'M',
          github_link: 'https://github.com/example/team',
          team_size: '3',
          agree_code_of_conduct: true,
          hacked_extra_key: 'should-be-stripped',
        },
      },
    });
    assert.equal(regOk.status, 201);
    assert.equal(regOk.json.registration.custom_responses.team_name, '=SUM(1,2)');
    assert.equal(regOk.json.registration.custom_responses.team_size, 3);
    assert.equal(regOk.json.registration.custom_responses.hacked_extra_key, undefined);
    assert.equal(regOk.json.registration.auto_check, undefined);

    // Student 2 cannot see Student 1's custom_responses via /api/my/registrations
    const stu2Regs = await req('/api/my/registrations', { token: stu2.json.token });
    assert.equal(stu2Regs.status, 200);
    assert.equal(stu2Regs.json.registrations.length, 0);

    // Organizer sees parsed custom_responses and field labels
    const orgRegs = await req(`/api/organizer/events/${ev.id}/registrations`, {
      token: org.json.token,
    });
    assert.equal(orgRegs.status, 200);
    assert.equal(orgRegs.json.custom_fields.length, 5);
    assert.equal(orgRegs.json.registrations[0].custom_responses.team_name, '=SUM(1,2)');
    assert.equal(orgRegs.json.registrations[0].custom_responses.t_shirt_size, 'M');

    // CSV export appends custom field labels as columns and neutralizes formula cells
    const csvRes = await req(`/api/organizer/events/${ev.id}/registrations.csv`, {
      token: org.json.token,
    });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.text, /"Squad Name"/);
    assert.match(csvRes.text, /"T-Shirt Size"/);
    assert.match(csvRes.text, /"'=SUM\(1,2\)"/);
    assert.match(csvRes.text, /"https:\/\/github\.com\/example\/team"/);
  } finally {
    db.close();
  }
});
