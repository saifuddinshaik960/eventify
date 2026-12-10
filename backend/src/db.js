import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { Pool } from 'pg';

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
    ['cover_public_id', 'TEXT'],
    ['custom_fields', "TEXT DEFAULT '[]'"],
    ['cancelled', 'INTEGER NOT NULL DEFAULT 0'],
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
    ['id_card_url', 'TEXT'],
    ['id_card_public_id', 'TEXT'],
    ['id_image_hash', 'TEXT'],
    ['auto_check', 'TEXT'],
    ['review_method', 'TEXT'],
    ['declaration_accepted_at', 'TEXT'],
    ['declaration_version', 'TEXT'],
    ['amount', 'INTEGER NOT NULL DEFAULT 0'],
    ['ticket_code', 'TEXT'],
    ['razorpay_order_id', 'TEXT'],
    ['razorpay_payment_id', 'TEXT'],
    ['custom_responses', "TEXT DEFAULT '{}'"],
    ['checked_in', 'INTEGER NOT NULL DEFAULT 0'],
    ['created_at', 'TEXT'],
    ['is_demo', 'INTEGER NOT NULL DEFAULT 0'],
  ],
};

const POSTGRES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS colleges (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT,
    website TEXT,
    contact_phone TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_colleges_name_lower ON colleges (LOWER(name));

  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('organizer', 'participant')),
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    phone TEXT,
    college_id INTEGER REFERENCES colleges(id),
    home_college TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

  CREATE TABLE IF NOT EXISTS events (
    id SERIAL PRIMARY KEY,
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
    cover_public_id TEXT,
    custom_fields TEXT DEFAULT '[]',
    cancelled INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    is_demo INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS registrations (
    id SERIAL PRIMARY KEY,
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
    id_card_url TEXT,
    id_card_public_id TEXT,
    id_image_hash TEXT,
    auto_check TEXT,
    review_method TEXT,
    declaration_accepted_at TEXT,
    declaration_version TEXT,
    amount INTEGER NOT NULL DEFAULT 0,
    ticket_code TEXT UNIQUE,
    razorpay_order_id TEXT,
    razorpay_payment_id TEXT,
    custom_responses TEXT DEFAULT '{}',
    checked_in INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    is_demo INTEGER NOT NULL DEFAULT 0,
    UNIQUE (event_id, user_id)
  );

  ALTER TABLE events ADD COLUMN IF NOT EXISTS cover_public_id TEXT;
  ALTER TABLE events ADD COLUMN IF NOT EXISTS custom_fields TEXT DEFAULT '[]';
  ALTER TABLE events ADD COLUMN IF NOT EXISTS cancelled INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE registrations ADD COLUMN IF NOT EXISTS id_card_url TEXT;
  ALTER TABLE registrations ADD COLUMN IF NOT EXISTS id_card_public_id TEXT;
  ALTER TABLE registrations ADD COLUMN IF NOT EXISTS custom_responses TEXT DEFAULT '{}';

  CREATE TABLE IF NOT EXISTS password_resets (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_ticket_code ON registrations(ticket_code);
  CREATE INDEX IF NOT EXISTS idx_events_college_starts ON events(college_id, starts_at);
  CREATE INDEX IF NOT EXISTS idx_events_starts_at ON events(starts_at);
  CREATE INDEX IF NOT EXISTS idx_registrations_event_status ON registrations(event_id, status, verification);
  CREATE INDEX IF NOT EXISTS idx_registrations_user_id ON registrations(user_id);
  CREATE INDEX IF NOT EXISTS idx_users_college_id ON users(college_id);
  CREATE INDEX IF NOT EXISTS idx_password_resets_user_id ON password_resets(user_id);
  CREATE INDEX IF NOT EXISTS idx_password_resets_token_hash ON password_resets(token_hash);
`;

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
      cover_public_id TEXT,
      custom_fields TEXT DEFAULT '[]',
      cancelled INTEGER NOT NULL DEFAULT 0,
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
      id_card_url TEXT,
      id_card_public_id TEXT,
      id_image_hash TEXT,
      auto_check TEXT,
      review_method TEXT,
      declaration_accepted_at TEXT,
      declaration_version TEXT,
      amount INTEGER NOT NULL DEFAULT 0,
      ticket_code TEXT UNIQUE,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      custom_responses TEXT DEFAULT '{}',
      checked_in INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      is_demo INTEGER NOT NULL DEFAULT 0,
      UNIQUE (event_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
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
    CREATE INDEX IF NOT EXISTS idx_password_resets_user_id ON password_resets(user_id);
    CREATE INDEX IF NOT EXISTS idx_password_resets_token_hash ON password_resets(token_hash);
  `);

  return db;
}

/**
 * Creates a node-postgres Pool configured for Neon PostgreSQL with idle error resilience.
 */
export function createPgPool(
  connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL
) {
  if (!connectionString || !String(connectionString).trim()) {
    throw new Error('DATABASE_URL or POSTGRES_URL is required for PostgreSQL');
  }
  const pool = new Pool({
    connectionString: String(connectionString).trim(),
    max: 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => {
    console.error('PostgreSQL pool idle client error:', err.message);
  });
  return pool;
}

/**
 * Initializes PostgreSQL schema, case-insensitive uniqueness, and hot indexes.
 */
export async function initPgDb(pool) {
  const client = await pool.connect();
  try {
    await client.query(POSTGRES_SCHEMA);
  } finally {
    client.release();
  }
  return {
    dialect: 'postgres',
    pool,
    close: () => pool.end(),
  };
}

/**
 * Converts `?` SQLite-style placeholders outside single-quoted literals to `$1, $2, ...`.
 */
export function convertPlaceholders(sql) {
  let out = '';
  let index = 0;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      index += 1;
      out += `$${index}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export function escapeLike(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&');
}

function makePgQueryMethods(executor) {
  return {
    dialect: 'postgres',
    async get(sql, ...params) {
      const res = await executor.query(convertPlaceholders(sql), params);
      return res.rows[0];
    },
    async all(sql, ...params) {
      const res = await executor.query(convertPlaceholders(sql), params);
      return res.rows;
    },
    async run(sql, ...params) {
      let pgSql = convertPlaceholders(sql).trim();
      const needsReturningId =
        /^\s*INSERT\s+INTO\b/i.test(pgSql) && !/\bRETURNING\b/i.test(pgSql);
      if (needsReturningId) {
        pgSql = pgSql.replace(/;?\s*$/, ' RETURNING id');
      }
      const res = await executor.query(pgSql, params);
      return {
        lastInsertRowid: Number(res.rows[0]?.id ?? 0),
        changes: Number(res.rowCount ?? 0),
      };
    },
  };
}

/**
 * Wraps either a synchronous better-sqlite3 Database or a node-postgres Pool/handle
 * into one uniform async adapter (`get`, `all`, `run`, `transaction`).
 */
export function createDbAdapter(db) {
  if (!db) throw new Error('Database instance is required');

  const isPg = db.dialect === 'postgres' || typeof db.connect === 'function';
  if (isPg) {
    const pool = db.pool || db;
    return {
      ...makePgQueryMethods(pool),
      async transaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const res = await fn(makePgQueryMethods(client));
          await client.query('COMMIT');
          return res;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
    };
  }

  const sqliteMethods = {
    dialect: 'sqlite',
    async get(sql, ...params) {
      return db.prepare(sql).get(...params);
    },
    async all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async run(sql, ...params) {
      const info = db.prepare(sql).run(...params);
      return {
        lastInsertRowid: Number(info.lastInsertRowid || 0),
        changes: Number(info.changes || 0),
      };
    },
  };

  return {
    ...sqliteMethods,
    async transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = await fn(sqliteMethods);
        db.exec('COMMIT');
        return res;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
