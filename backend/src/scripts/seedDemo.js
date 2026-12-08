import 'dotenv/config';
import path from 'node:path';
import { initDb } from '../db.js';
import { seedDemo } from '../services/demo.js';

const filePath =
  process.env.DEMO_DATA_FILE || path.resolve(process.cwd(), 'demo-data.json');
const db = initDb();

try {
  const result = seedDemo({ db, filePath });
  if (!result.seeded) {
    console.log(result.message);
  } else {
    console.log('Seeded demo rows:', result.counts);
  }
} finally {
  db.close();
}
