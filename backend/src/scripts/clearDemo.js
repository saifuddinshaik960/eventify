import 'dotenv/config';
import { initDb } from '../db.js';
import { clearDemo } from '../services/demo.js';

const db = initDb();

try {
  const deleted = clearDemo(db);
  console.log('Cleared demo rows:', deleted);
} finally {
  db.close();
}
