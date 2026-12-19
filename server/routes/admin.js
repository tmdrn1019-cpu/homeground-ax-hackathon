import { Router } from 'express';
import { all, db, get, run } from '../db.js';
import { tripFlags } from '../checks.js';
import { getTodayKstParts, toKstParts } from '../excel.js';

const router = Router();

const ALLOWED_KINDS = new Set(['corporate', 'personal']);
const ALLOWED_ADMIN_STATUS = new Set(['미확인', '확인']);
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const TRIP_SELECT = `
  SELECT
    t.*,
    u.name AS user_name,
    u.department AS user_department,
    v.plate AS vehicle_plate,
    v.model AS vehicle_model,
    v.kind AS vehicle_kind,
    p.code AS project_code,
    p.name AS project_name
  FROM trips t
  JOIN users u ON u.id = t.user_id
  JOIN vehicles v ON v.id = t.vehicle_id
  LEFT JOIN projects p ON p.id = t.project_id
`;

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return NaN;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return NaN;
  return num;
}

function parseIsoDate(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return NaN;
  return trimmed;
}

function parseKstDateParam(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return NaN;
  const trimmed = value.trim();
  const m = DATE_RE.exec(trimmed);
  if (!m) return NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (
    check.getUTCFullYear() !== y
    || check.getUTCMonth() + 1 !== mo
    || check.getUTCDate() !== d
  ) {
    return NaN;
  }
  return trimmed;
}

function getFuelRatePerKm() {
  const row = get("SELECT value FROM settings WHERE key = 'fuel_rate_per_km'");
  const parsed = row ? Number(row.value) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 190;
}

function getTripById(id) {
  return get(`${TRIP_SELECT} WHERE t.id = ?`, id);
}

function findPrevArriveKm(trip) {
  if (!trip || trip.vehicle_kind !== 'corporate') return null;
  const rows = all(
    `SELECT id, depart_at, arrive_at, arrive_final_km, created_at
     FROM trips
     WHERE vehicle_id = ? AND id != ? AND arrive_final_km IS NOT NULL`,
    trip.vehicle_id,
    trip.id,
  );

  const currTime = Date.parse(trip.depart_at || trip.created_at || '');
  const hasCurrTime = !Number.isNaN(currTime);

  let best = null;
  let bestTime = -Infinity;

  for (const row of rows) {
    const rowTime = Date.parse(row.arrive_at || row.depart_at || row.created_at || '');
    const hasRowTime = !Number.isNaN(rowTime);

    let isPrior = false;
    if (hasCurrTime && hasRowTime) {
      isPrior = rowTime < currTime || (rowTime === currTime && row.id < trip.id);
    } else {
      isPrior = row.id < trip.id;
    }
    if (!isPrior) continue;

    const effTime = hasRowTime ? rowTime : -Infinity;
    if (!best || effTime > bestTime || (effTime === bestTime && row.id > best.id)) {
      best = row;
      bestTime = effTime;
    }
  }

  return best ? best.arrive_final_km : null;
}

function hydrateAdminTrip(row, includeDetails = false) {
  if (!row) return null;
  const flags = tripFlags(row);
  const item = {
    ...row,
    flags,
  };
  if (includeDetails) {
    item.fuel_logs = all(
      'SELECT * FROM fuel_logs WHERE trip_id = ? ORDER BY id ASC',
      row.id,
    );
    item.prev_arrive_final_km = findPrevArriveKm(row);
  }
  return item;
}

function getSortTimestamp(row) {
  const ms = Date.parse(row.depart_at || row.created_at || '');
  return Number.isNaN(ms) ? 0 : ms;
}

// GET /api/admin/summary
router.get('/summary', (_req, res) => {
  const todayStr = getTodayKstParts().dateStr;
  const rows = all(TRIP_SELECT);

  let unconfirmedCount = 0;
  let flaggedCount = 0;
  let todayCount = 0;

  for (const row of rows) {
    const isUnconfirmed = row.admin_status === '미확인';
    if (isUnconfirmed) {
      unconfirmedCount += 1;
      if (tripFlags(row).length > 0) {
        flaggedCount += 1;
      }
    }
    const kst = toKstParts(row.depart_at || row.created_at);
    if (kst && kst.dateStr === todayStr) {
      todayCount += 1;
    }
  }

  return res.json({
    unconfirmed_count: unconfirmedCount,
    flagged_count: flaggedCount,
    today_count: todayCount,
  });
});

// GET /api/admin/trips
router.get('/trips', (req, res) => {
  const conditions = [];
  const params = [];

  if (req.query.kind !== undefined && req.query.kind !== '') {
    const kind = String(req.query.kind).trim();
    if (!ALLOWED_KINDS.has(kind)) {
      return res.status(400).json({ error: "차량 구분(kind)은 'corporate' 또는 'personal'만 허용됩니다." });
    }
    conditions.push('v.kind = ?');
    params.push(kind);
  }

  if (req.query.vehicle_id !== undefined && req.query.vehicle_id !== '') {
    const vehicleId = parsePositiveInt(req.query.vehicle_id);
    if (Number.isNaN(vehicleId)) {
      return res.status(400).json({ error: '차량 ID가 올바르지 않습니다.' });
    }
    conditions.push('t.vehicle_id = ?');
    params.push(vehicleId);
  }

  if (req.query.user_id !== undefined && req.query.user_id !== '') {
    const userId = parsePositiveInt(req.query.user_id);
    if (Number.isNaN(userId)) {
      return res.status(400).json({ error: '사용자 ID가 올바르지 않습니다.' });
    }
    conditions.push('t.user_id = ?');
    params.push(userId);
  }

  if (req.query.admin_status !== undefined && req.query.admin_status !== '') {
    const adminStatus = String(req.query.admin_status).trim();
    if (!ALLOWED_ADMIN_STATUS.has(adminStatus)) {
      return res.status(400).json({ error: "확인 상태는 '미확인' 또는 '확인'만 허용됩니다." });
    }
    conditions.push('t.admin_status = ?');
    params.push(adminStatus);
  }

  const fromDate = parseKstDateParam(req.query.from);
  if (Number.isNaN(fromDate)) {
    return res.status(400).json({ error: '시작 날짜(from)는 YYYY-MM-DD 형식이어야 합니다.' });
  }
  const toDate = parseKstDateParam(req.query.to);
  if (Number.isNaN(toDate)) {
    return res.status(400).json({ error: '종료 날짜(to)는 YYYY-MM-DD 형식이어야 합니다.' });
  }
  if (fromDate && toDate && fromDate > toDate) {
    return res.status(400).json({ error: '조회 시작 날짜가 종료 날짜보다 늦습니다.' });
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = all(`${TRIP_SELECT} ${whereClause}`, ...params);

  const filtered = rows.filter((row) => {
    if (!fromDate && !toDate) return true;
    const departKst = toKstParts(row.depart_at);
    if (!departKst) return false;
    if (fromDate && departKst.dateStr < fromDate) return false;
    if (toDate && departKst.dateStr > toDate) return false;
    return true;
  });

  const hydrated = filtered.map((row) => hydrateAdminTrip(row, false));

  hydrated.sort((a, b) => {
    const aFlagged = a.flags.length > 0 ? 0 : 1;
    const bFlagged = b.flags.length > 0 ? 0 : 1;
    if (aFlagged !== bFlagged) return aFlagged - bFlagged;

    const timeDiff = getSortTimestamp(b) - getSortTimestamp(a);
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });

  return res.json(hydrated);
});

// POST /api/admin/trips/confirm-bulk
router.post('/trips/confirm-bulk', (req, res) => {
  const rawIds = req.body?.ids;
  if (!Array.isArray(rawIds)) {
    return res.status(400).json({ error: '확인할 운행 ID 배열(ids)을 전달해 주세요.' });
  }

  const confirmed = [];
  const skipped = [];
  const seen = new Set();

  for (const rawId of rawIds) {
    const id = parsePositiveInt(rawId);
    if (id === null || Number.isNaN(id)) {
      skipped.push({ id: rawId, reason: '운행 ID가 올바르지 않습니다.' });
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);

    const trip = getTripById(id);
    if (!trip) {
      skipped.push({ id, reason: '운행 기록을 찾을 수 없습니다.' });
      continue;
    }

    if (trip.arrive_final_km === null || trip.arrive_at === null) {
      skipped.push({ id, reason: '도착 처리되지 않은 운행입니다.' });
      continue;
    }

    if (trip.arrive_final_km < trip.depart_final_km) {
      skipped.push({ id, reason: '도착 주행거리가 출발 주행거리보다 작습니다.' });
      continue;
    }

    const flags = tripFlags(trip);
    if (flags.length > 0) {
      skipped.push({
        id,
        reason: flags.map((f) => f.message).join(' / '),
      });
      continue;
    }

    run(
      `UPDATE trips
       SET admin_status = '확인',
           depart_odo_status = '확인',
           arrive_odo_status = '확인'
       WHERE id = ?`,
      id,
    );
    confirmed.push(id);
  }

  return res.json({ confirmed, skipped });
});

// GET /api/admin/trips/:id
router.get('/trips/:id', (req, res) => {
  const tripId = parsePositiveInt(req.params.id);
  if (tripId === null || Number.isNaN(tripId)) {
    return res.status(400).json({ error: '운행 ID가 올바르지 않습니다.' });
  }

  const row = getTripById(tripId);
  if (!row) {
    return res.status(404).json({ error: '운행 기록을 찾을 수 없습니다.' });
  }

  return res.json(hydrateAdminTrip(row, true));
});

// PUT /api/admin/trips/:id
router.put('/trips/:id', (req, res) => {
  const tripId = parsePositiveInt(req.params.id);
  if (tripId === null || Number.isNaN(tripId)) {
    return res.status(400).json({ error: '운행 ID가 올바르지 않습니다.' });
  }

  const existing = getTripById(tripId);
  if (!existing) {
    return res.status(404).json({ error: '운행 기록을 찾을 수 없습니다.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};

  let departFinalKm = existing.depart_final_km;
  if (Object.hasOwn(body, 'depart_final_km')) {
    const parsed = parsePositiveInt(body.depart_final_km);
    if (parsed === null || Number.isNaN(parsed)) {
      return res.status(400).json({ error: '출발 주행거리는 1 이상의 정수로 입력해 주세요.' });
    }
    departFinalKm = parsed;
  }

  let arriveFinalKm = existing.arrive_final_km;
  if (Object.hasOwn(body, 'arrive_final_km')) {
    const parsed = parsePositiveInt(body.arrive_final_km);
    if (parsed === null || Number.isNaN(parsed)) {
      return res.status(400).json({ error: '도착 주행거리는 1 이상의 정수로 입력해 주세요.' });
    }
    arriveFinalKm = parsed;
  }

  let distanceKm = existing.distance_km;
  if (arriveFinalKm !== null && departFinalKm !== null) {
    if (arriveFinalKm < departFinalKm) {
      return res.status(400).json({ error: '도착 주행거리가 출발 주행거리보다 작습니다.' });
    }
    distanceKm = arriveFinalKm - departFinalKm;
  }

  let departAt = existing.depart_at;
  if (Object.hasOwn(body, 'depart_at')) {
    const parsed = parseIsoDate(body.depart_at);
    if (parsed === null || Number.isNaN(parsed)) {
      return res.status(400).json({ error: '출발 일시 형식이 올바르지 않습니다.' });
    }
    departAt = parsed;
  }

  let arriveAt = existing.arrive_at;
  if (Object.hasOwn(body, 'arrive_at')) {
    const parsed = parseIsoDate(body.arrive_at);
    if (parsed === null || Number.isNaN(parsed)) {
      return res.status(400).json({ error: '도착 일시 형식이 올바르지 않습니다.' });
    }
    arriveAt = parsed;
  }

  if (departAt && arriveAt) {
    const departMs = Date.parse(departAt);
    const arriveMs = Date.parse(arriveAt);
    if (!Number.isNaN(departMs) && !Number.isNaN(arriveMs) && arriveMs < departMs) {
      return res.status(400).json({ error: '도착 시각이 출발 시각보다 이릅니다.' });
    }
  }

  let departPlace = existing.depart_place;
  if (Object.hasOwn(body, 'depart_place')) {
    const trimmed = typeof body.depart_place === 'string' ? body.depart_place.trim() : '';
    if (!trimmed) {
      return res.status(400).json({ error: '출발지를 입력해 주세요.' });
    }
    departPlace = trimmed;
  }

  let destination = existing.destination;
  if (Object.hasOwn(body, 'destination')) {
    const trimmed = typeof body.destination === 'string' ? body.destination.trim() : '';
    if (!trimmed) {
      return res.status(400).json({ error: '목적지를 입력해 주세요.' });
    }
    destination = trimmed;
  }

  let waypoint = existing.waypoint;
  if (Object.hasOwn(body, 'waypoint')) {
    if (body.waypoint === null || body.waypoint === '') {
      waypoint = null;
    } else if (typeof body.waypoint === 'string') {
      waypoint = body.waypoint.trim() || null;
    } else {
      return res.status(400).json({ error: '경유지 형식이 올바르지 않습니다.' });
    }
  }

  let projectId = existing.project_id;
  if (Object.hasOwn(body, 'project_id')) {
    const parsed = parsePositiveInt(body.project_id);
    if (parsed === null || Number.isNaN(parsed)) {
      return res.status(400).json({ error: '프로젝트 ID가 올바르지 않습니다.' });
    }
    const project = get('SELECT id FROM projects WHERE id = ?', parsed);
    if (!project) {
      return res.status(404).json({ error: '프로젝트를 찾을 수 없습니다.' });
    }
    projectId = parsed;
  }

  let memo = existing.memo;
  if (Object.hasOwn(body, 'memo')) {
    if (body.memo === null || body.memo === '') {
      memo = null;
    } else if (typeof body.memo === 'string') {
      memo = body.memo.trim() || null;
    } else {
      return res.status(400).json({ error: '비고 형식이 올바르지 않습니다.' });
    }
  }

  // 최초 AI 값(depart_ai_km, arrive_ai_km) 및 사진 정보는 절대 수정하지 않는다.
  run(
    `UPDATE trips
     SET depart_final_km = ?,
         arrive_final_km = ?,
         distance_km = ?,
         depart_at = ?,
         arrive_at = ?,
         depart_place = ?,
         destination = ?,
         waypoint = ?,
         project_id = ?,
         memo = ?
     WHERE id = ?`,
    departFinalKm,
    arriveFinalKm,
    distanceKm,
    departAt,
    arriveAt,
    departPlace,
    destination,
    waypoint,
    projectId,
    memo,
    tripId,
  );

  const updated = getTripById(tripId);
  return res.json(hydrateAdminTrip(updated, true));
});

// POST /api/admin/trips/:id/confirm
router.post('/trips/:id/confirm', (req, res) => {
  const tripId = parsePositiveInt(req.params.id);
  if (tripId === null || Number.isNaN(tripId)) {
    return res.status(400).json({ error: '운행 ID가 올바르지 않습니다.' });
  }

  const trip = getTripById(tripId);
  if (!trip) {
    return res.status(404).json({ error: '운행 기록을 찾을 수 없습니다.' });
  }

  if (trip.arrive_final_km === null || trip.arrive_at === null) {
    return res.status(409).json({ error: '도착하지 않은 운행은 확인할 수 없습니다.' });
  }

  if (trip.arrive_final_km < trip.depart_final_km) {
    return res.status(400).json({ error: '도착 주행거리가 출발 주행거리보다 작습니다.' });
  }

  run(
    `UPDATE trips
     SET admin_status = '확인',
         depart_odo_status = '확인',
         arrive_odo_status = '확인'
     WHERE id = ?`,
    tripId,
  );

  const updated = getTripById(tripId);
  return res.json(hydrateAdminTrip(updated, true));
});

// GET /api/admin/vehicles
router.get('/vehicles', (_req, res) => {
  const vehicles = all(
    `SELECT
       v.id,
       v.plate,
       v.model,
       v.kind,
       v.owner_user_id,
       u.name AS owner_name,
       u.department AS owner_department
     FROM vehicles v
     LEFT JOIN users u ON u.id = v.owner_user_id
     ORDER BY CASE v.kind WHEN 'corporate' THEN 0 ELSE 1 END, v.id ASC`,
  );
  return res.json(vehicles);
});

// POST /api/admin/vehicles
router.post('/vehicles', (req, res) => {
  const rawPlate = typeof req.body?.plate === 'string' ? req.body.plate : '';
  const plate = rawPlate.replace(/\s+/g, '');
  if (!plate) {
    return res.status(400).json({ error: '차량번호를 입력해 주세요.' });
  }

  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  if (!model) {
    return res.status(400).json({ error: '차종을 입력해 주세요.' });
  }

  const kind = req.body?.kind === undefined || req.body?.kind === null || req.body?.kind === ''
    ? 'corporate'
    : String(req.body.kind).trim();
  if (!ALLOWED_KINDS.has(kind)) {
    return res.status(400).json({ error: "차량 구분은 'corporate' 또는 'personal'만 허용됩니다." });
  }

  let ownerUserId = null;
  if (kind === 'personal') {
    const parsedOwner = parsePositiveInt(req.body?.owner_user_id);
    if (parsedOwner === null || Number.isNaN(parsedOwner)) {
      return res.status(400).json({ error: '개인차량 소유자 ID를 입력해 주세요.' });
    }
    const owner = get('SELECT id FROM users WHERE id = ?', parsedOwner);
    if (!owner) {
      return res.status(404).json({ error: '소유자 사용자를 찾을 수 없습니다.' });
    }
    ownerUserId = parsedOwner;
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
      'INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES (?, ?, ?, ?)',
      plate,
      model,
      kind,
      ownerUserId,
    );
    const created = get(
      `SELECT v.id, v.plate, v.model, v.kind, v.owner_user_id,
              u.name AS owner_name, u.department AS owner_department
       FROM vehicles v
       LEFT JOIN users u ON u.id = v.owner_user_id
       WHERE v.id = ?`,
      Number(info.lastInsertRowid),
    );
    return res.status(201).json(created);
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE')) {
      return res.status(409).json({ error: '이미 등록된 차량번호입니다.' });
    }
    throw err;
  }
});

// PUT /api/admin/vehicles/:id
router.put('/vehicles/:id', (req, res) => {
  const vehicleId = parsePositiveInt(req.params.id);
  if (vehicleId === null || Number.isNaN(vehicleId)) {
    return res.status(400).json({ error: '차량 ID가 올바르지 않습니다.' });
  }

  const existing = get('SELECT id FROM vehicles WHERE id = ?', vehicleId);
  if (!existing) {
    return res.status(404).json({ error: '차량을 찾을 수 없습니다.' });
  }

  const rawPlate = typeof req.body?.plate === 'string' ? req.body.plate : '';
  const plate = rawPlate.replace(/\s+/g, '');
  if (!plate) {
    return res.status(400).json({ error: '차량번호를 입력해 주세요.' });
  }

  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  if (!model) {
    return res.status(400).json({ error: '차종을 입력해 주세요.' });
  }

  const duplicate = get(
    "SELECT id FROM vehicles WHERE REPLACE(plate, ' ', '') = ? AND id != ?",
    plate,
    vehicleId,
  );
  if (duplicate) {
    return res.status(409).json({ error: '이미 등록된 차량번호입니다.' });
  }

  try {
    run(
      'UPDATE vehicles SET plate = ?, model = ? WHERE id = ?',
      plate,
      model,
      vehicleId,
    );
    const updated = get(
      `SELECT v.id, v.plate, v.model, v.kind, v.owner_user_id,
              u.name AS owner_name, u.department AS owner_department
       FROM vehicles v
       LEFT JOIN users u ON u.id = v.owner_user_id
       WHERE v.id = ?`,
      vehicleId,
    );
    return res.json(updated);
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE')) {
      return res.status(409).json({ error: '이미 등록된 차량번호입니다.' });
    }
    throw err;
  }
});

// DELETE /api/admin/vehicles/:id
router.delete('/vehicles/:id', (req, res) => {
  const vehicleId = parsePositiveInt(req.params.id);
  if (vehicleId === null || Number.isNaN(vehicleId)) {
    return res.status(400).json({ error: '차량 ID가 올바르지 않습니다.' });
  }

  const existing = get('SELECT id FROM vehicles WHERE id = ?', vehicleId);
  if (!existing) {
    return res.status(404).json({ error: '차량을 찾을 수 없습니다.' });
  }

  const hasTrip = get('SELECT id FROM trips WHERE vehicle_id = ? LIMIT 1', vehicleId);
  if (hasTrip) {
    return res.status(409).json({ error: '운행 기록이 있는 차량은 삭제할 수 없습니다.' });
  }

  const hasActiveReservation = get(
    "SELECT id FROM reservations WHERE vehicle_id = ? AND status = 'active' LIMIT 1",
    vehicleId,
  );
  if (hasActiveReservation) {
    return res.status(409).json({ error: '예약 또는 운행 기록이 있는 차량은 삭제할 수 없습니다.' });
  }

  db.exec('BEGIN');
  try {
    run("DELETE FROM reservations WHERE vehicle_id = ? AND status = 'cancelled'", vehicleId);
    run('DELETE FROM maintenance WHERE vehicle_id = ?', vehicleId);
    run('DELETE FROM vehicles WHERE id = ?', vehicleId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return res.json({ ok: true, id: vehicleId });
});

// GET /api/admin/settings
router.get('/settings', (_req, res) => {
  return res.json({ fuel_rate_per_km: getFuelRatePerKm() });
});

// PUT /api/admin/settings
router.put('/settings', (req, res) => {
  const rate = parsePositiveInt(req.body?.fuel_rate_per_km);
  if (rate === null || Number.isNaN(rate)) {
    return res.status(400).json({ error: '유류 단가는 1 이상의 정수로 입력해 주세요.' });
  }

  run(
    `INSERT INTO settings (key, value) VALUES ('fuel_rate_per_km', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    String(rate),
  );

  return res.json({ fuel_rate_per_km: rate });
});

export default router;
