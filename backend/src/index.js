import 'dotenv/config';
import path from 'node:path';
import { createPgPool, initDb, initPgDb } from './db.js';
import { createApp } from './app.js';
import { seedDemo } from './services/demo.js';

const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET;
const POSTGRES_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';

if (!JWT_SECRET) {
  if (process.env.NODE_ENV === 'production') {
    console.error('JWT_SECRET must be set in production');
    process.exit(1);
  }
  console.warn('! JWT_SECRET not set, using a dev-only secret');
}

if (!process.env.GEMINI_API_KEY) {
  console.warn('! GEMINI_API_KEY missing: every registration will go to manual organizer review');
}

if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
  console.warn('! Razorpay keys missing: paid events will fail until .env is filled');
}

let db;
if (POSTGRES_URL.trim()) {
  const pool = createPgPool(POSTGRES_URL);
  db = await initPgDb(pool);
  console.log('Connected to PostgreSQL database');
} else {
  db = initDb();
}

const demoModeEnabled = String(process.env.DEMO_MODE).toLowerCase() === 'true';
if (demoModeEnabled && typeof db?.prepare === 'function') {
  const demoFile =
    process.env.DEMO_DATA_FILE || path.resolve(import.meta.dirname, '..', 'demo-data.json');
  try {
    const seedResult = seedDemo({ db, filePath: demoFile });
    console.log(
      seedResult.seeded
        ? `Demo seed counts: ${JSON.stringify(seedResult.counts)}`
        : seedResult.message
    );
  } catch (err) {
    console.error('Demo seed failed on startup:', err.message);
  }
}

const app = createApp({
  db,
  jwtSecret: JWT_SECRET || 'dev-only-secret',
  appName: process.env.APP_NAME || '',
  corsOrigin: process.env.CORS_ORIGIN || '',
  demoMode: demoModeEnabled,
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.6-flash',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
});

const server = app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
});

const shutdown = async () => {
  server.close();
  await db?.close?.();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
