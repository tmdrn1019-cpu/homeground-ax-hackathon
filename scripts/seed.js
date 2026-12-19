import 'dotenv/config';
import { openDatabase, seedDemoData } from '../server/db.js';

const dbPath = process.env.DB_PATH || 'data/app.db';
const db = openDatabase(dbPath);
const result = seedDemoData(db);
db.close();

console.log(result.seeded ? `Demo data seeded into ${dbPath}` : `Database ${dbPath} already initialized (skipped seed)`);
