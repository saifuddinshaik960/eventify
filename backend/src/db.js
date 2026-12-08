import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const MIGRATIONS = {
  colleges: [
    ['state', 'TEXT'],
    ['website', 'TEXT'],
    ['contact_phone', 'TEXT'],
    ['is_demo', 'INTEGER NOT NULL DEFAULT 0'],
  ],
  users: [
    ['phone', 'TEXT'],
    ['college_id', 'INTEGER REFERENCES colleges(id)'],
    ['home_college', 'TEXT'],
    ['is_demo', 'INTEGER NOT NULL DEFAULT 0'],
  ],
  events: [
    ['description', 'TEXT'],
    ['category', 'TEXT'],
    ['price', 'INTEGER NOT NULL DEFAULT 0'],
    ['capacity', 'INTEGER NOT NULL DEFAULT 100'],
    ['cover_image', 'TEXT'],
    ['created_at', 'TEXT'],
    ['is_demo', 'INTEGER NOT NULL DEFAULT 0'],
  ],
  registrations: [
    ['verification', "TEXT NOT NULL DEFAULT 'pending'"],
    ['reject_reason', 'TEXT'],
    ['student_name', 'TEXT'],
    ['id_card_name', 'TEXT'],
    ['student_college', 'TEXT'],
    ['college_id_number', 'TEXT'],
    ['college_address', 'TEXT'],
    ['id_card_image', 'TEXT'],
    ['id_image_hash', 'TEXT'],
    ['auto_check', 'TEXT'],
    ['review_method', 'TEXT'],
    ['declaration_accepted_at', 'TEXT'],
    ['declaration_version', 'TEXT'],
    ['amount', 'INTEGER NOT NULL DEFAULT 0'],
    ['ticket_code', 'TEXT'],
    ['razorpay_order_id', 'TEXT'],
    ['razorpay_payment_id', 'TEXT'],
    ['checked_in', 'INTEGER NOT NULL DEFAULT 0'],
    ['created_at', 'TEXT'],
    ['is_demo', 'INTEGER NOT NULL DEFAULT 0'],
  ],
};

/**
 * Opens the SQLite database, creates tables if missing, and adds any missing
 * columns so older database files remain compatible.
 */
export function initDb(dbFile = process.env.DB_FILE || 'eventify.db') {
  const target = dbFile && String(dbFile).trim() ? String(dbFile).trim() : 'eventify.db';
  if (target !== ':memory:') {
    const dir = path.dirname(target);
    if (dir && dir !== '.') {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const db = new Database(target);
  if (target !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS colleges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      city TEXT NOT NULL,
      state TEXT,
      website TEXT,
      contact_phone TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL CHECK (role IN ('organizer', 'participant')),
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      phone TEXT,
      college_id INTEGER REFERENCES colleges(id),
      home_college TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      organizer_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      description TEXT,
      category TEXT,
      venue TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      price INTEGER NOT NULL DEFAULT 0,
      capacity INTEGER NOT NULL DEFAULT 100,
      cover_image TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      is_demo INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed')),
      verification TEXT NOT NULL DEFAULT 'pending' CHECK (verification IN ('pending', 'approved', 'rejected')),
      reject_reason TEXT,
      student_name TEXT,
      id_card_name TEXT,
      student_college TEXT,
      college_id_number TEXT,
      college_address TEXT,
      id_card_image TEXT,
      id_image_hash TEXT,
      auto_check TEXT,
      review_method TEXT,
      declaration_accepted_at TEXT,
      declaration_version TEXT,
      amount INTEGER NOT NULL DEFAULT 0,
      ticket_code TEXT UNIQUE,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      checked_in INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      is_demo INTEGER NOT NULL DEFAULT 0,
      UNIQUE (event_id, user_id)
    );
  `);

  for (const [table, columns] of Object.entries(MIGRATIONS)) {
    const existing = new Set(
      db.prepare(`PRAGMA table_info(${table})`).all().map((col) => col.name)
    );
    for (const [col, definition] of columns) {
      if (!existing.has(col)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
      }
    }
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_ticket_code ON registrations(ticket_code);
    CREATE INDEX IF NOT EXISTS idx_events_college_starts ON events(college_id, starts_at);
    CREATE INDEX IF NOT EXISTS idx_events_starts_at ON events(starts_at);
    CREATE INDEX IF NOT EXISTS idx_registrations_event_status ON registrations(event_id, status, verification);
    CREATE INDEX IF NOT EXISTS idx_registrations_user_id ON registrations(user_id);
    CREATE INDEX IF NOT EXISTS idx_users_college_id ON users(college_id);
  `);

  return db;
}
