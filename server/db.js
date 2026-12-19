import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH || path.resolve(rootDir, 'data', 'app.db');

if (dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = ON;');
if (dbPath !== ':memory:') {
  db.exec('PRAGMA journal_mode = WAL;');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('employee', 'admin'))
  );

  CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plate TEXT NOT NULL UNIQUE,
    model TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK (kind IN ('corporate', 'personal')),
    owner_user_id INTEGER REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS trips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
    project_id INTEGER REFERENCES projects(id),
    depart_at TEXT,
    arrive_at TEXT,
    depart_place TEXT,
    waypoint TEXT,
    destination TEXT,
    work_doc_no TEXT,
    depart_photo_path TEXT,
    depart_photo_hash TEXT,
    depart_photo_taken_at TEXT,
    depart_uploaded_at TEXT,
    depart_ai_km INTEGER,
    depart_ai_confidence REAL,
    depart_final_km INTEGER,
    depart_odo_status TEXT NOT NULL DEFAULT '미확인' CHECK (depart_odo_status IN ('미확인', '확인 필요', '확인')),
    arrive_photo_path TEXT,
    arrive_photo_hash TEXT,
    arrive_photo_taken_at TEXT,
    arrive_uploaded_at TEXT,
    arrive_ai_km INTEGER,
    arrive_ai_confidence REAL,
    arrive_final_km INTEGER,
    arrive_odo_status TEXT NOT NULL DEFAULT '미확인' CHECK (arrive_odo_status IN ('미확인', '확인 필요', '확인')),
    distance_km INTEGER,
    trip_type TEXT,
    company TEXT,
    account TEXT,
    toll INTEGER NOT NULL DEFAULT 0,
    parking INTEGER NOT NULL DEFAULT 0,
    per_diem INTEGER NOT NULL DEFAULT 0,
    holiday INTEGER NOT NULL DEFAULT 0,
    etc_amount INTEGER NOT NULL DEFAULT 0,
    memo TEXT,
    admin_status TEXT NOT NULL DEFAULT '미확인' CHECK (admin_status IN ('미확인', '확인')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS fuel_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    liters REAL,
    amount INTEGER,
    card TEXT CHECK (card IS NULL OR card IN ('법인', '개인')),
    receipt_path TEXT,
    ai_raw TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    project_id INTEGER REFERENCES projects(id),
    destination TEXT,
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS maintenance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
    item TEXT NOT NULL CHECK (item IN ('engine_oil', 'tire')),
    replaced_at TEXT NOT NULL,
    odo_at_replace INTEGER NOT NULL,
    interval_km INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}

export function get(sql, ...params) {
  return db.prepare(sql).get(...params);
}

export function run(sql, ...params) {
  return db.prepare(sql).run(...params);
}

// shortcut: 조직도 API·차량 목록 받으면 교체
const SEED_DATA = {
  users: [
    { name: '김민수', department: '영업팀', role: 'employee' },
    { name: '이지은', department: '기술지원팀', role: 'employee' },
    { name: '박서준', department: 'P&C팀', role: 'admin' },
  ],
  projects: [
    { code: 'PRJ-001', name: '인스케이프 현장 지원' },
    { code: 'PRJ-002', name: 'AX 솔루션 도입' },
  ],
  vehicles: [
    { plate: '195호6707', model: '카니발', kind: 'corporate', owner_user_id: null },
  ],
  settings: [
    { key: 'fuel_rate_per_km', value: '190' },
  ],
};

function seedIfEmpty() {
  if (get('SELECT COUNT(*) AS count FROM users').count === 0) {
    for (const user of SEED_DATA.users) {
      run('INSERT INTO users (name, department, role) VALUES (?, ?, ?)', user.name, user.department, user.role);
    }
  }

  if (get('SELECT COUNT(*) AS count FROM projects').count === 0) {
    for (const project of SEED_DATA.projects) {
      run('INSERT INTO projects (code, name) VALUES (?, ?)', project.code, project.name);
    }
  }

  if (get('SELECT COUNT(*) AS count FROM vehicles').count === 0) {
    for (const vehicle of SEED_DATA.vehicles) {
      run(
        'INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES (?, ?, ?, ?)',
        vehicle.plate,
        vehicle.model,
        vehicle.kind,
        vehicle.owner_user_id,
      );
    }
  }

  for (const setting of SEED_DATA.settings) {
    run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', setting.key, setting.value);
  }
}

seedIfEmpty();
