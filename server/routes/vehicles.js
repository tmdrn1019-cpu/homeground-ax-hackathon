import { Router } from 'express';
import { all, get, run } from '../db.js';

const router = Router();

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return NaN;
  return num;
}

function parseTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return -Infinity;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? -Infinity : ms;
}

function buildLastOdoMap(vehicleIds) {
  const map = new Map();
  if (vehicleIds.length === 0) return map;

  const placeholders = vehicleIds.map(() => '?').join(', ');
  const rows = all(
    `SELECT id, vehicle_id, arrive_at, depart_at, created_at, arrive_final_km
     FROM trips
     WHERE vehicle_id IN (${placeholders}) AND arrive_final_km IS NOT NULL`,
    ...vehicleIds,
  );

  for (const row of rows) {
    const time = parseTimestamp(row.arrive_at || row.depart_at || row.created_at);
    const prev = map.get(row.vehicle_id);
    if (!prev || time > prev.time || (time === prev.time && row.id > prev.id)) {
      map.set(row.vehicle_id, { time, id: row.id, km: row.arrive_final_km });
    }
  }

  return map;
}

router.get('/', (req, res) => {
  const userId = parsePositiveInt(req.query.user_id);
  if (Number.isNaN(userId)) {
    return res.status(400).json({ error: '사용자 ID가 올바르지 않습니다.' });
  }

  const vehicles = userId !== null
    ? all(
      `SELECT id, plate, model, kind, owner_user_id
       FROM vehicles
       WHERE kind = 'corporate' OR (kind = 'personal' AND owner_user_id = ?)
       ORDER BY CASE kind WHEN 'corporate' THEN 0 ELSE 1 END, id ASC`,
      userId,
    )
    : all(
      `SELECT id, plate, model, kind, owner_user_id
       FROM vehicles
       WHERE kind = 'corporate'
       ORDER BY id ASC`,
    );

  const lastOdoMap = buildLastOdoMap(vehicles.map((v) => v.id));

  const result = vehicles.map((v) => ({
    ...v,
    last_odo_km: lastOdoMap.has(v.id) ? lastOdoMap.get(v.id).km : null,
  }));

  return res.json(result);
});

router.post('/', (req, res) => {
  const rawPlate = typeof req.body?.plate === 'string' ? req.body.plate : '';
  const plate = rawPlate.replace(/\s+/g, '');
  if (!plate) {
    return res.status(400).json({ error: '차량번호를 입력해 주세요.' });
  }

  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const ownerUserId = parsePositiveInt(req.body?.owner_user_id);
  if (ownerUserId === null || Number.isNaN(ownerUserId)) {
    return res.status(400).json({ error: '소유자 사용자 ID가 올바르지 않습니다.' });
  }

  const owner = get('SELECT id FROM users WHERE id = ?', ownerUserId);
  if (!owner) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const existing = get(
    "SELECT id FROM vehicles WHERE REPLACE(plate, ' ', '') = ?",
    plate,
  );
  if (existing) {
    return res.status(409).json({ error: '이미 등록된 차량번호입니다.' });
  }

  try {
    const info = run(
      `INSERT INTO vehicles (plate, model, kind, owner_user_id)
       VALUES (?, ?, 'personal', ?)`,
      plate,
      model,
      ownerUserId,
    );

    const created = get(
      'SELECT id, plate, model, kind, owner_user_id FROM vehicles WHERE id = ?',
      Number(info.lastInsertRowid),
    );
    return res.status(201).json({
      ...created,
      last_odo_km: null,
    });
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE')) {
      return res.status(409).json({ error: '이미 등록된 차량번호입니다.' });
    }
    throw err;
  }
});

export default router;
