import 'dotenv/config';
import { createPgPool, initDb, initPgDb } from './db.js';
import { createApp } from './app.js';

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

const app = createApp({
  db,
  jwtSecret: JWT_SECRET || 'dev-only-secret',
  appName: process.env.APP_NAME || '',
  corsOrigin: process.env.CORS_ORIGIN || '',
  demoMode: process.env.DEMO_MODE === 'true',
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
