import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { nowKst } from './utils/time.js';

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  dept TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('staff', 'admin')),
  employee_code TEXT UNIQUE,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY,
  plate TEXT NOT NULL UNIQUE,
  model TEXT NOT NULL,
  owner INTEGER REFERENCES users(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_vehicles_owner_active ON vehicles(owner, active);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY,
  vehicle INTEGER NOT NULL REFERENCES vehicles(id),
  driver INTEGER NOT NULL REFERENCES users(id),
  start TEXT NOT NULL,
  stop TEXT NOT NULL,
  project INTEGER NOT NULL REFERENCES projects(id),
  destination TEXT NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  CHECK(start < stop)
);
CREATE INDEX IF NOT EXISTS slots ON reservations(vehicle, cancelled, start, stop);
CREATE INDEX IF NOT EXISTS idx_reservations_driver ON reservations(driver, cancelled, start);

CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY,
  driver INTEGER NOT NULL REFERENCES users(id),
  vehicle INTEGER NOT NULL REFERENCES vehicles(id),
  project INTEGER NOT NULL REFERENCES projects(id),
  reservation INTEGER UNIQUE REFERENCES reservations(id),
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft', 'running', 'done')),
  start TEXT,
  stop TEXT,
  odo1 INTEGER,
  odo2 INTEGER,
  km INTEGER GENERATED ALWAYS AS (odo2 - odo1) STORED,
  review TEXT NOT NULL DEFAULT 'pending' CHECK(review IN ('pending', 'attention', 'checked')),
  flags TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}',
  issue_report TEXT NOT NULL DEFAULT '',
  prev_arrival_odo INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  CHECK(odo2 IS NULL OR odo1 IS NULL OR odo2 >= odo1),
  CHECK(stop IS NULL OR start IS NULL OR stop >= start)
);
CREATE UNIQUE INDEX IF NOT EXISTS busy ON trips(vehicle) WHERE state = 'running';
CREATE UNIQUE INDEX IF NOT EXISTS driving ON trips(driver) WHERE state = 'running';
CREATE INDEX IF NOT EXISTS idx_trips_vehicle_state_stop ON trips(vehicle, state, stop);
CREATE INDEX IF NOT EXISTS idx_trips_driver_start ON trips(driver, start);
CREATE INDEX IF NOT EXISTS idx_trips_review ON trips(review, state);

CREATE TABLE IF NOT EXISTS trip_photos (
  id INTEGER PRIMARY KEY,
  trip INTEGER NOT NULL REFERENCES trips(id),
  kind TEXT NOT NULL CHECK(kind IN ('start', 'end', 'receipt')),
  object_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  original_name TEXT,
  sha TEXT NOT NULL,
  uploaded TEXT NOT NULL,
  captured TEXT,
  first_odo INTEGER,
  confidence REAL,
  reason TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  replaced_by INTEGER REFERENCES trip_photos(id)
);
CREATE INDEX IF NOT EXISTS idx_trip_photos_trip_kind ON trip_photos(trip, kind, active, id);
CREATE INDEX IF NOT EXISTS idx_trip_photos_sha ON trip_photos(sha);

CREATE TABLE IF NOT EXISTS ocr_results (
  id INTEGER PRIMARY KEY,
  photo_id INTEGER REFERENCES trip_photos(id),
  trip_id INTEGER REFERENCES trips(id),
  kind TEXT NOT NULL CHECK(kind IN ('start', 'end', 'receipt')),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL,
  odometer INTEGER,
  unit TEXT DEFAULT 'km',
  readable INTEGER NOT NULL DEFAULT 0,
  confidence REAL,
  evidence TEXT,
  reason TEXT,
  raw_json TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ocr_results_photo ON ocr_results(photo_id);
CREATE INDEX IF NOT EXISTS idx_ocr_results_trip ON ocr_results(trip_id, kind);

CREATE TABLE IF NOT EXISTS fuel_entries (
  id INTEGER PRIMARY KEY,
  trip_id INTEGER NOT NULL UNIQUE REFERENCES trips(id),
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  driver_id INTEGER NOT NULL REFERENCES users(id),
  liters REAL NOT NULL CHECK(liters > 0 AND liters <= 1000),
  amount INTEGER NOT NULL CHECK(amount >= 0 AND amount <= 100000000),
  card TEXT NOT NULL CHECK(card IN ('corporate', 'personal')),
  receipt_photo_id INTEGER REFERENCES trip_photos(id),
  ai_liters REAL,
  ai_amount INTEGER,
  ai_card TEXT,
  fueled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fuel_entries_vehicle ON fuel_entries(vehicle_id, fueled_at);

CREATE TABLE IF NOT EXISTS expense_rates (
  month TEXT PRIMARY KEY,
  rate INTEGER NOT NULL CHECK(rate > 0 AND rate <= 10000),
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  trip INTEGER PRIMARY KEY REFERENCES trips(id),
  rate INTEGER NOT NULL CHECK(rate > 0),
  extras INTEGER NOT NULL DEFAULT 0 CHECK(extras >= 0),
  fuel_amount INTEGER NOT NULL DEFAULT 0 CHECK(fuel_amount >= 0),
  total_amount INTEGER NOT NULL DEFAULT 0 CHECK(total_amount >= 0),
  document TEXT NOT NULL,
  waypoint TEXT,
  account TEXT NOT NULL,
  purpose TEXT NOT NULL,
  company TEXT NOT NULL,
  memo TEXT NOT NULL,
  toll INTEGER NOT NULL DEFAULT 0 CHECK(toll >= 0),
  parking INTEGER NOT NULL DEFAULT 0 CHECK(parking >= 0),
  daily INTEGER NOT NULL DEFAULT 0 CHECK(daily >= 0),
  holiday INTEGER NOT NULL DEFAULT 0 CHECK(holiday >= 0),
  other INTEGER NOT NULL DEFAULT 0 CHECK(other >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY,
  trip INTEGER REFERENCES trips(id),
  entity_type TEXT NOT NULL DEFAULT 'trip',
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor INTEGER NOT NULL REFERENCES users(id),
  prior TEXT,
  new TEXT,
  reason TEXT NOT NULL,
  ts TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_trip ON audit_logs(trip, id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS maintenance_rules (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  item_type TEXT NOT NULL,
  item_label TEXT NOT NULL,
  interval_km INTEGER NOT NULL CHECK(interval_km > 0),
  alert_before_km INTEGER NOT NULL DEFAULT 1000 CHECK(alert_before_km >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE(vehicle_id, item_type)
);

CREATE TABLE IF NOT EXISTS maintenance_records (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  item_type TEXT NOT NULL,
  item_label TEXT NOT NULL,
  service_date TEXT NOT NULL,
  odo_at_service INTEGER NOT NULL CHECK(odo_at_service >= 0),
  cost INTEGER NOT NULL DEFAULT 0 CHECK(cost >= 0),
  interval_km INTEGER NOT NULL CHECK(interval_km > 0),
  alert_before_km INTEGER NOT NULL DEFAULT 1000 CHECK(alert_before_km >= 0),
  memo TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_maint_records_vehicle_item ON maintenance_records(vehicle_id, item_type, service_date DESC, id DESC);
`;

export function openDatabase(dbPath = process.env.DB_PATH || 'data/app.db') {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    const absPath = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL');
  }
  db.exec('PRAGMA busy_timeout = 10000');
  initSchema(db);
  return db;
}

export function initSchema(db) {
  db.exec(SCHEMA_SQL);
  // Safe additive migration for existing SQLite databases created before issue_report existed
  const cols = db.prepare('PRAGMA table_info(trips)').all();
  if (!cols.some((c) => c.name === 'issue_report')) {
    db.exec("ALTER TABLE trips ADD COLUMN issue_report TEXT NOT NULL DEFAULT ''");
  }
}

export function seedDemoData(db) {
  const now = nowKst();
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount > 0) {
    return { seeded: false };
  }

  withTransaction(db, () => {
    const insertUser = db.prepare(
      'INSERT OR IGNORE INTO users(id, name, dept, role, employee_code, active) VALUES (?, ?, ?, ?, ?, 1)'
    );
    insertUser.run(1, '데모A', '개발팀', 'staff', 'EMP-001');
    insertUser.run(2, '데모B', '영업팀', 'staff', 'EMP-002');
    insertUser.run(3, '관리자', 'P&C팀', 'admin', 'EMP-003');
    insertUser.run(4, '데모C', '설계팀', 'staff', 'EMP-004');
    insertUser.run(5, '데모D', '운영팀', 'staff', 'EMP-005');

    const insertProject = db.prepare(
      'INSERT OR IGNORE INTO projects(id, name, code, active) VALUES (?, ?, ?, 1)'
    );
    insertProject.run(1, 'AX 설비 점검', 'AX-026');
    insertProject.run(2, '물류 자동화', 'AX-031');
    insertProject.run(3, 'AX 검사 시스템', 'AX-042');
    insertProject.run(4, '스마트팩토리 구축', 'SF-010');

    const insertVehicle = db.prepare(
      'INSERT OR IGNORE INTO vehicles(id, plate, model, owner, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)'
    );
    insertVehicle.run(1, '12가 3456', '카니발', null, now, now);
    insertVehicle.run(2, '78라 4567', '아반떼', 1, now, now);
    insertVehicle.run(3, '34나 7890', '그랜저', null, now, now);
    insertVehicle.run(4, '56다 1234', '쏘나타', null, now, now);

    // Default maintenance rules for seeded corporate vehicles
    const insertRule = db.prepare(
      'INSERT OR IGNORE INTO maintenance_rules(vehicle_id, item_type, item_label, interval_km, alert_before_km, active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
    );
    for (const vid of [1, 3, 4]) {
      insertRule.run(vid, 'engine_oil', '엔진오일', 10000, 1000, now);
      insertRule.run(vid, 'tire', '타이어', 40000, 2000, now);
    }

    // Default monthly rate for hackathon month
    db.prepare(
      'INSERT OR IGNORE INTO expense_rates(month, rate, updated_by, updated_at) VALUES (?, ?, ?, ?)'
    ).run('2026-12', 190, 3, now);
  });

  return { seeded: true };
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    throw err;
  }
}

export function queryAll(db, sql, ...params) {
  return db.prepare(sql).all(...params);
}

export function queryOne(db, sql, ...params) {
  return db.prepare(sql).get(...params) || null;
}
