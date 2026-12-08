import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { initDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

const TEST_SECRET = 'test-only-jwt-secret-value';
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

async function startTestServer() {
  const db = initDb(':memory:');
  const app = createApp({
    db,
    jwtSecret: TEST_SECRET,
    loginLimiter: createRateLimiter({ windowMs: 60_000, max: 50 }),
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

  return { db, req, close: async () => db.close() };
}

test('POST /api/events/:id/cover enforces college ownership and image validation', async () => {
  const ctx = await startTestServer();
  try {
    const orgA = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'organizer', name: 'Org A', email: 'oa@cov.local', password: 'password123', college: { name: 'College A', city: 'CityA' } },
    });
    const orgB = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'organizer', name: 'Org B', email: 'ob@cov.local', password: 'password123', college: { name: 'College B', city: 'CityB' } },
    });
    const stu = await ctx.req('/api/auth/signup', {
      method: 'POST',
      body: { role: 'participant', name: 'Stu', email: 's@cov.local', password: 'password123' },
    });

    const ev = await ctx.req('/api/events', {
      method: 'POST',
      token: orgA.json.token,
      body: {
        name: 'Cover Event',
        venue: 'Hall',
        starts_at: '2026-12-20T10:00:00Z',
        ends_at: '2026-12-20T14:00:00Z',
        price: 0,
        capacity: 50,
      },
    });

    assert.equal(
      (await ctx.req(`/api/events/${ev.json.event.id}/cover`, {
        method: 'POST',
        token: stu.json.token,
        body: { cover_image: SAMPLE_JPEG },
      })).status,
      403
    );
    assert.equal(
      (await ctx.req(`/api/events/${ev.json.event.id}/cover`, {
        method: 'POST',
        token: orgB.json.token,
        body: { cover_image: SAMPLE_JPEG },
      })).status,
      404
    );
    assert.equal(
      (await ctx.req(`/api/events/${ev.json.event.id}/cover`, {
        method: 'POST',
        token: orgA.json.token,
        body: { cover_image: 'data:image/gif;base64,R0lGODlh' },
      })).status,
      400
    );

    const ok = await ctx.req(`/api/events/${ev.json.event.id}/cover`, {
      method: 'POST',
      token: orgA.json.token,
      body: { cover_image: SAMPLE_JPEG },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.event.cover_image, SAMPLE_JPEG);
  } finally {
    await ctx.close();
  }
});
