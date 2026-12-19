import { Router } from 'express';
import { all, db, get, run } from '../db.js';

const router = Router();

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const PAST_TOLERANCE_MS = 10 * 60 * 1000;
const NEXT_FREE_HORIZON_MS = 7 * 24 * 60 * 60 * 1000;

const ISO_WITH_OFFSET_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|z|([+-])(\d{2}):?(\d{2}))$/;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ALLOWED_STATUS_FILTERS = new Set(['active', 'cancelled', 'all']);

const RESERVATION_SELECT = `
  SELECT
    r.id,
    r.vehicle_id,
    r.user_id,
    r.project_id,
    r.destination,
    r.start_at,
    r.end_at,
    r.status,
    r.created_at,
    v.plate AS vehicle_plate,
    v.model AS vehicle_model,
    v.kind AS vehicle_kind,
    u.name AS user_name,
    u.department AS user_department,
    p.code AS project_code,
    p.name AS project_name
  FROM reservations r
  JOIN vehicles v ON v.id = r.vehicle_id
  JOIN users u ON u.id = r.user_id
  LEFT JOIN projects p ON p.id = r.project_id
`;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year
    && check.getUTCMonth() === month - 1
    && check.getUTCDate() === day
  );
}

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return NaN;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return NaN;
  return num;
}

function parseIsoWithOffset(value) {
  if (value === undefined || value === null || value === '') {
    return { empty: true };
  }
  if (typeof value !== 'string') {
    return { error: true };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { empty: true };
  }

  const match = ISO_WITH_OFFSET_RE.exec(trimmed);
  if (!match) {
    return { error: true };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  if (!isValidCalendarDate(year, month, day)) return { error: true };
  if (hour > 23 || minute > 59 || second > 59) return { error: true };

  if (match[9]) {
    const offH = Number(match[10]);
    const offM = Number(match[11]);
    if (offH > 23 || offM > 59) return { error: true };
  }

  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return { error: true };

  return { iso: new Date(ms).toISOString(), ms };
}

function parseFilterDateOrIso(value, boundary) {
  if (value === undefined || value === null || value === '') {
    return { empty: true };
  }
  if (typeof value !== 'string') {
    return { error: true };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { empty: true };
  }

  const dateMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return { error: true };

    const startOfDayMs = Date.parse(`${trimmed}T00:00:00.000+09:00`);
    const ms = boundary === 'to'
      ? startOfDayMs + 24 * 60 * 60 * 1000
      : startOfDayMs;
    return { iso: new Date(ms).toISOString(), ms };
  }

  return parseIsoWithOffset(trimmed);
}

function formatKstRange(startIso, endIso) {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return `${startIso}~${endIso}`;
  }

  const s = new Date(startMs + KST_OFFSET_MS);
  const e = new Date(endMs + KST_OFFSET_MS);

  const sDate = `${pad2(s.getUTCMonth() + 1)}/${pad2(s.getUTCDate())}`;
  const eDate = `${pad2(e.getUTCMonth() + 1)}/${pad2(e.getUTCDate())}`;
  const sTime = `${pad2(s.getUTCHours())}:${pad2(s.getUTCMinutes())}`;
  const eTime = `${pad2(e.getUTCHours())}:${pad2(e.getUTCMinutes())}`;

  if (
    s.getUTCFullYear() === e.getUTCFullYear()
    && s.getUTCMonth() === e.getUTCMonth()
    && s.getUTCDate() === e.getUTCDate()
  ) {
    return `${sDate} ${sTime}~${eTime}`;
  }
  return `${sDate} ${sTime}~${eDate} ${eTime}`;
}

function getReservationById(id) {
  return get(`${RESERVATION_SELECT} WHERE r.id = ?`, id);
}

function withImmediateTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    if (result && result.rollback) {
      db.exec('ROLLBACK');
    } else {
      db.exec('COMMIT');
    }
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore if already rolled back
    }
    throw err;
  }
}

function findConflictAndSuggestions(vehicle, startMs, endMs, excludeId = null) {
  const rows = all(
    `SELECT r.id, r.start_at, r.end_at, r.user_id, u.name AS user_name
     FROM reservations r
     JOIN users u ON u.id = r.user_id
     WHERE r.vehicle_id = ? AND r.status = 'active'
     ORDER BY r.start_at ASC, r.id ASC`,
    vehicle.id,
  )
    .filter((row) => excludeId === null || row.id !== excludeId)
    .map((row) => ({
      ...row,
      startMs: Date.parse(row.start_at),
      endMs: Date.parse(row.end_at),
    }))
    .filter((row) => !Number.isNaN(row.startMs) && !Number.isNaN(row.endMs))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id - b.id);

  const overlaps = rows.filter((row) => startMs < row.endMs && endMs > row.startMs);
  if (overlaps.length === 0) {
    return null;
  }

  const primaryConflict = overlaps[0];

  // Find earliest free slot of identical duration starting at or after startMs within 7 days
  const durationMs = endMs - startMs;
  const horizonMs = startMs + NEXT_FREE_HORIZON_MS;
  const relevantBusy = rows.filter((row) => row.endMs > startMs);

  let candidateStart = startMs;
  for (const busy of relevantBusy) {
    if (busy.startMs >= candidateStart + durationMs) {
      break;
    }
    if (busy.endMs > candidateStart) {
      candidateStart = busy.endMs;
    }
    if (candidateStart > horizonMs) {
      break;
    }
  }

  const nextFree = candidateStart <= horizonMs
    ? {
      start_at: new Date(candidateStart).toISOString(),
      end_at: new Date(candidateStart + durationMs).toISOString(),
    }
    : null;

  // Find other corporate vehicles free during [startMs, endMs]
  const otherVehicles = all(
    `SELECT id, plate, model
     FROM vehicles
     WHERE kind = 'corporate' AND id != ?
     ORDER BY id ASC`,
    vehicle.id,
  );

  const otherActiveRows = otherVehicles.length > 0
    ? all(
      `SELECT r.id, r.vehicle_id, r.start_at, r.end_at
       FROM reservations r
       JOIN vehicles v ON v.id = r.vehicle_id
       WHERE v.kind = 'corporate' AND r.vehicle_id != ? AND r.status = 'active'`,
      vehicle.id,
    )
    : [];

  const busyVehicleIds = new Set();
  for (const row of otherActiveRows) {
    if (excludeId !== null && row.id === excludeId) continue;
    const rStart = Date.parse(row.start_at);
    const rEnd = Date.parse(row.end_at);
    if (Number.isNaN(rStart) || Number.isNaN(rEnd)) continue;
    if (startMs < rEnd && endMs > rStart) {
      busyVehicleIds.add(row.vehicle_id);
    }
  }

  const freeVehicles = otherVehicles.filter((v) => !busyVehicleIds.has(v.id));

  const rangeText = formatKstRange(primaryConflict.start_at, primaryConflict.end_at);
  const errorMessage = `${vehicle.plate} 차량은 ${rangeText}에 이미 예약되어 있습니다 (예약자 ${primaryConflict.user_name}).`;

  return {
    error: errorMessage,
    conflict: {
      id: primaryConflict.id,
      start_at: primaryConflict.start_at,
      end_at: primaryConflict.end_at,
      user_name: primaryConflict.user_name,
    },
    suggestions: {
      next_free: nextFree,
      free_vehicles: freeVehicles,
    },
  };
}

// GET /api/reservations/availability?start_at=&end_at=&exclude_id=
router.get('/availability', (req, res) => {
  const startParsed = parseIsoWithOffset(req.query.start_at);
  if (startParsed.empty) {
    return res.status(400).json({ error: '시작 시각(start_at)을 입력해 주세요.' });
  }
  if (startParsed.error) {
    return res.status(400).json({ error: '시작 시각은 시간대 오프셋 또는 Z를 포함한 올바른 ISO 형식이어야 합니다.' });
  }

  const endParsed = parseIsoWithOffset(req.query.end_at);
  if (endParsed.empty) {
    return res.status(400).json({ error: '종료 시각(end_at)을 입력해 주세요.' });
  }
  if (endParsed.error) {
    return res.status(400).json({ error: '종료 시각은 시간대 오프셋 또는 Z를 포함한 올바른 ISO 형식이어야 합니다.' });
  }

  if (startParsed.ms >= endParsed.ms) {
    return res.status(400).json({ error: '종료 시각이 시작 시각보다 빠르거나 같습니다.' });
  }

  const excludeId = parsePositiveInt(req.query.exclude_id);
  if (Number.isNaN(excludeId)) {
    return res.status(400).json({ error: '제외할 예약 ID(exclude_id)가 올바르지 않습니다.' });
  }

  const vehicles = all(
    `SELECT id, plate, model, kind
     FROM vehicles
     WHERE kind = 'corporate'
     ORDER BY id ASC`,
  );

  const activeRows = all(
    `SELECT
       r.id,
       r.vehicle_id,
       r.user_id,
       r.destination,
       r.start_at,
       r.end_at,
       u.name AS user_name,
       p.name AS project_name
     FROM reservations r
     JOIN vehicles v ON v.id = r.vehicle_id
     JOIN users u ON u.id = r.user_id
     LEFT JOIN projects p ON p.id = r.project_id
     WHERE v.kind = 'corporate' AND r.status = 'active'
     ORDER BY r.start_at ASC, r.id ASC`,
  );

  const conflictsByVehicle = new Map();
  for (const row of activeRows) {
    if (excludeId !== null && row.id === excludeId) continue;
    const rStart = Date.parse(row.start_at);
    const rEnd = Date.parse(row.end_at);
    if (Number.isNaN(rStart) || Number.isNaN(rEnd)) continue;
    if (startParsed.ms < rEnd && endParsed.ms > rStart) {
      if (!conflictsByVehicle.has(row.vehicle_id)) {
        conflictsByVehicle.set(row.vehicle_id, []);
      }
      conflictsByVehicle.get(row.vehicle_id).push({
        id: row.id,
        start_at: row.start_at,
        end_at: row.end_at,
        user_id: row.user_id,
        user_name: row.user_name,
        destination: row.destination,
        project_name: row.project_name,
      });
    }
  }

  const result = vehicles.map((v) => {
    const conflicts = conflictsByVehicle.get(v.id) || [];
    return {
      id: v.id,
      plate: v.plate,
      model: v.model,
      free: conflicts.length === 0,
      conflicts,
    };
  });

  return res.json(result);
});

// GET /api/reservations?vehicle_id=&user_id=&from=&to=&status=
router.get('/', (req, res) => {
  const vehicleId = parsePositiveInt(req.query.vehicle_id);
  if (Number.isNaN(vehicleId)) {
    return res.status(400).json({ error: '차량 ID가 올바르지 않습니다.' });
  }

  const userId = parsePositiveInt(req.query.user_id);
  if (Number.isNaN(userId)) {
    return res.status(400).json({ error: '사용자 ID가 올바르지 않습니다.' });
  }

  const rawStatus = req.query.status === undefined || req.query.status === ''
    ? 'active'
    : String(req.query.status).trim();
  if (!ALLOWED_STATUS_FILTERS.has(rawStatus)) {
    return res.status(400).json({ error: "예약 상태는 'active', 'cancelled', 'all' 중 하나여야 합니다." });
  }

  const fromParsed = parseFilterDateOrIso(req.query.from, 'from');
  if (fromParsed.error) {
    return res.status(400).json({ error: '조회 시작 시각(from) 형식이 올바르지 않습니다.' });
  }

  const toParsed = parseFilterDateOrIso(req.query.to, 'to');
  if (toParsed.error) {
    return res.status(400).json({ error: '조회 종료 시각(to) 형식이 올바르지 않습니다.' });
  }

  const where = [];
  const params = [];

  if (rawStatus !== 'all') {
    where.push('r.status = ?');
    params.push(rawStatus);
  }
  if (vehicleId !== null) {
    where.push('r.vehicle_id = ?');
    params.push(vehicleId);
  }
  if (userId !== null) {
    where.push('r.user_id = ?');
    params.push(userId);
  }

  const sql = `${RESERVATION_SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY r.start_at ASC, r.id ASC`;
  let rows = all(sql, ...params);

  if (!fromParsed.empty || !toParsed.empty) {
    rows = rows.filter((row) => {
      const rStart = Date.parse(row.start_at);
      const rEnd = Date.parse(row.end_at);
      if (Number.isNaN(rStart) || Number.isNaN(rEnd)) return false;
      if (!fromParsed.empty && rEnd <= fromParsed.ms) return false;
      if (!toParsed.empty && rStart >= toParsed.ms) return false;
      return true;
    });
  }

  return res.json(rows);
});

// POST /api/reservations
router.post('/', (req, res) => {
  const actorId = parsePositiveInt(req.body?.actor_id);
  if (actorId === null || Number.isNaN(actorId)) {
    return res.status(400).json({ error: '예약자(actor_id)를 선택해 주세요.' });
  }

  const vehicleId = parsePositiveInt(req.body?.vehicle_id);
  if (vehicleId === null || Number.isNaN(vehicleId)) {
    return res.status(400).json({ error: '차량을 선택해 주세요.' });
  }

  const projectId = parsePositiveInt(req.body?.project_id);
  if (projectId === null || Number.isNaN(projectId)) {
    return res.status(400).json({ error: '프로젝트를 선택해 주세요.' });
  }

  const destination = typeof req.body?.destination === 'string' ? req.body.destination.trim() : '';
  if (!destination) {
    return res.status(400).json({ error: '목적지를 입력해 주세요.' });
  }

  const startParsed = parseIsoWithOffset(req.body?.start_at);
  if (startParsed.empty) {
    return res.status(400).json({ error: '시작 시각을 입력해 주세요.' });
  }
  if (startParsed.error) {
    return res.status(400).json({ error: '시작 시각은 시간대 오프셋 또는 Z를 포함한 올바른 ISO 형식이어야 합니다.' });
  }

  const endParsed = parseIsoWithOffset(req.body?.end_at);
  if (endParsed.empty) {
    return res.status(400).json({ error: '종료 시각을 입력해 주세요.' });
  }
  if (endParsed.error) {
    return res.status(400).json({ error: '종료 시각은 시간대 오프셋 또는 Z를 포함한 올바른 ISO 형식이어야 합니다.' });
  }

  if (startParsed.ms >= endParsed.ms) {
    return res.status(400).json({ error: '종료 시각이 시작 시각보다 빠르거나 같습니다.' });
  }

  if (startParsed.ms < Date.now() - PAST_TOLERANCE_MS) {
    return res.status(400).json({ error: '시작 시각은 현재 시각보다 10분 넘게 과거일 수 없습니다.' });
  }

  const actor = get('SELECT id, name, department, role FROM users WHERE id = ?', actorId);
  if (!actor) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const vehicle = get('SELECT id, plate, model, kind FROM vehicles WHERE id = ?', vehicleId);
  if (!vehicle) {
    return res.status(404).json({ error: '차량을 찾을 수 없습니다.' });
  }
  if (vehicle.kind !== 'corporate') {
    return res.status(400).json({ error: '법인차량만 예약할 수 있습니다.' });
  }

  const project = get('SELECT id, code, name FROM projects WHERE id = ?', projectId);
  if (!project) {
    return res.status(404).json({ error: '프로젝트를 찾을 수 없습니다.' });
  }

  const txResult = withImmediateTransaction(() => {
    const conflictPayload = findConflictAndSuggestions(vehicle, startParsed.ms, endParsed.ms, null);
    if (conflictPayload) {
      return { rollback: true, status: 409, body: conflictPayload };
    }

    const info = run(
      `INSERT INTO reservations (vehicle_id, user_id, project_id, destination, start_at, end_at, status)
       VALUES (?, ?, ?, ?, ?, ?, 'active')`,
      vehicleId,
      actorId,
      projectId,
      destination,
      startParsed.iso,
      endParsed.iso,
    );

    const created = getReservationById(Number(info.lastInsertRowid));
    return { rollback: false, status: 201, body: created };
  });

  return res.status(txResult.status).json(txResult.body);
});

// PUT /api/reservations/:id
router.put('/:id', (req, res) => {
  const reservationId = parsePositiveInt(req.params.id);
  if (reservationId === null || Number.isNaN(reservationId)) {
    return res.status(400).json({ error: '예약 ID가 올바르지 않습니다.' });
  }

  const actorId = parsePositiveInt(req.body?.actor_id);
  if (actorId === null || Number.isNaN(actorId)) {
    return res.status(400).json({ error: '사용자(actor_id)를 확인해 주세요.' });
  }

  const actor = get('SELECT id, name, department, role FROM users WHERE id = ?', actorId);
  if (!actor) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const existing = get('SELECT * FROM reservations WHERE id = ?', reservationId);
  if (!existing) {
    return res.status(404).json({ error: '예약을 찾을 수 없습니다.' });
  }

  if (existing.user_id !== actor.id) {
    return res.status(403).json({ error: '본인 예약만 변경할 수 있습니다.' });
  }

  if (existing.status === 'cancelled') {
    return res.status(409).json({ error: '취소된 예약은 변경할 수 없습니다.' });
  }

  let nextVehicleId = existing.vehicle_id;
  if (req.body?.vehicle_id !== undefined) {
    const parsedVehicleId = parsePositiveInt(req.body.vehicle_id);
    if (parsedVehicleId === null || Number.isNaN(parsedVehicleId)) {
      return res.status(400).json({ error: '차량을 선택해 주세요.' });
    }
    nextVehicleId = parsedVehicleId;
  }

  let nextProjectId = existing.project_id;
  if (req.body?.project_id !== undefined) {
    const parsedProjectId = parsePositiveInt(req.body.project_id);
    if (parsedProjectId === null || Number.isNaN(parsedProjectId)) {
      return res.status(400).json({ error: '프로젝트를 선택해 주세요.' });
    }
    nextProjectId = parsedProjectId;
  }

  let nextDestination = existing.destination;
  if (req.body?.destination !== undefined) {
    const trimmedDest = typeof req.body.destination === 'string' ? req.body.destination.trim() : '';
    if (!trimmedDest) {
      return res.status(400).json({ error: '목적지를 입력해 주세요.' });
    }
    nextDestination = trimmedDest;
  }

  let nextStartIso = existing.start_at;
  let nextStartMs = Date.parse(existing.start_at);
  let startChanged = false;
  if (req.body?.start_at !== undefined) {
    const startParsed = parseIsoWithOffset(req.body.start_at);
    if (startParsed.empty) {
      return res.status(400).json({ error: '시작 시각을 입력해 주세요.' });
    }
    if (startParsed.error) {
      return res.status(400).json({ error: '시작 시각은 시간대 오프셋 또는 Z를 포함한 올바른 ISO 형식이어야 합니다.' });
    }
    startChanged = startParsed.iso !== existing.start_at;
    nextStartIso = startParsed.iso;
    nextStartMs = startParsed.ms;
  }

  let nextEndIso = existing.end_at;
  let nextEndMs = Date.parse(existing.end_at);
  if (req.body?.end_at !== undefined) {
    const endParsed = parseIsoWithOffset(req.body.end_at);
    if (endParsed.empty) {
      return res.status(400).json({ error: '종료 시각을 입력해 주세요.' });
    }
    if (endParsed.error) {
      return res.status(400).json({ error: '종료 시각은 시간대 오프셋 또는 Z를 포함한 올바른 ISO 형식이어야 합니다.' });
    }
    nextEndIso = endParsed.iso;
    nextEndMs = endParsed.ms;
  }

  if (Number.isNaN(nextStartMs) || Number.isNaN(nextEndMs) || nextStartMs >= nextEndMs) {
    return res.status(400).json({ error: '종료 시각이 시작 시각보다 빠르거나 같습니다.' });
  }

  if (startChanged && nextStartMs < Date.now() - PAST_TOLERANCE_MS) {
    return res.status(400).json({ error: '시작 시각은 현재 시각보다 10분 넘게 과거일 수 없습니다.' });
  }

  const vehicle = get('SELECT id, plate, model, kind FROM vehicles WHERE id = ?', nextVehicleId);
  if (!vehicle) {
    return res.status(404).json({ error: '차량을 찾을 수 없습니다.' });
  }
  if (vehicle.kind !== 'corporate') {
    return res.status(400).json({ error: '법인차량만 예약할 수 있습니다.' });
  }

  const project = get('SELECT id, code, name FROM projects WHERE id = ?', nextProjectId);
  if (!project) {
    return res.status(404).json({ error: '프로젝트를 찾을 수 없습니다.' });
  }

  const txResult = withImmediateTransaction(() => {
    const current = get('SELECT status FROM reservations WHERE id = ?', reservationId);
    if (!current) {
      return { rollback: true, status: 404, body: { error: '예약을 찾을 수 없습니다.' } };
    }
    if (current.status === 'cancelled') {
      return { rollback: true, status: 409, body: { error: '취소된 예약은 변경할 수 없습니다.' } };
    }

    const conflictPayload = findConflictAndSuggestions(vehicle, nextStartMs, nextEndMs, reservationId);
    if (conflictPayload) {
      return { rollback: true, status: 409, body: conflictPayload };
    }

    run(
      `UPDATE reservations
       SET vehicle_id = ?, project_id = ?, destination = ?, start_at = ?, end_at = ?
       WHERE id = ?`,
      nextVehicleId,
      nextProjectId,
      nextDestination,
      nextStartIso,
      nextEndIso,
      reservationId,
    );

    const updated = getReservationById(reservationId);
    return { rollback: false, status: 200, body: updated };
  });

  return res.status(txResult.status).json(txResult.body);
});

// DELETE /api/reservations/:id?actor_id=
router.delete('/:id', (req, res) => {
  const reservationId = parsePositiveInt(req.params.id);
  if (reservationId === null || Number.isNaN(reservationId)) {
    return res.status(400).json({ error: '예약 ID가 올바르지 않습니다.' });
  }

  const rawActorId = req.query.actor_id !== undefined && req.query.actor_id !== ''
    ? req.query.actor_id
    : req.body?.actor_id;
  const actorId = parsePositiveInt(rawActorId);
  if (actorId === null || Number.isNaN(actorId)) {
    return res.status(400).json({ error: '사용자(actor_id)를 확인해 주세요.' });
  }

  const actor = get('SELECT id, name, department, role FROM users WHERE id = ?', actorId);
  if (!actor) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const existing = get('SELECT * FROM reservations WHERE id = ?', reservationId);
  if (!existing) {
    return res.status(404).json({ error: '예약을 찾을 수 없습니다.' });
  }

  if (actor.role !== 'admin' && existing.user_id !== actor.id) {
    return res.status(403).json({ error: '본인 예약 또는 관리자만 취소할 수 있습니다.' });
  }

  if (existing.status === 'cancelled') {
    return res.status(409).json({ error: '이미 취소된 예약입니다.' });
  }

  const txResult = withImmediateTransaction(() => {
    const info = run(
      "UPDATE reservations SET status = 'cancelled' WHERE id = ? AND status = 'active'",
      reservationId,
    );
    if (info.changes === 0) {
      return { rollback: true, status: 409, body: { error: '이미 취소된 예약입니다.' } };
    }
    const updated = getReservationById(reservationId);
    return { rollback: false, status: 200, body: updated };
  });

  return res.status(txResult.status).json(txResult.body);
});

export default router;
