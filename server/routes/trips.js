import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import multer from 'multer';
import { all, get, run } from '../db.js';
import { tripFlags } from '../checks.js';
import { sha256 } from '../photo.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..', '..');
const uploadsDir = path.resolve(rootDir, 'uploads');

const PHOTO_PATH_RE = /^\/uploads\/([0-9a-f]{16})\.(jpg|jpeg|png|webp|heic|heif)$/i;
const PHOTO_HASH_RE = /^[0-9a-f]{64}$/i;
const ALLOWED_ODO_STATUS = new Set(['미확인', '확인 필요']);
const ALLOWED_TRIP_TYPES = new Set(['외근', '출장']);
const ALLOWED_CARDS = new Set(['법인', '개인']);

const MAX_RECEIPT_SIZE = 15 * 1024 * 1024;
const ALLOWED_MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function getReceiptExtension(mimeType) {
  const normalized = (mimeType || '').toLowerCase().split(';')[0].trim();
  return ALLOWED_MIME_EXT[normalized];
}

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RECEIPT_SIZE },
  fileFilter(_req, file, cb) {
    if (getReceiptExtension(file.mimetype)) {
      cb(null, true);
    } else {
      const err = new Error('JPG, PNG, WEBP, HEIC 영수증 사진만 올릴 수 있습니다.');
      err.status = 400;
      cb(err);
    }
  },
});

function uploadReceiptMiddleware(req, res, next) {
  receiptUpload.single('receipt')(req, res, (err) => {
    if (!err) return next();
    if (err.name === 'MulterError') {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? '영수증 파일 크기는 15MB 이하만 업로드할 수 있습니다.'
        : '영수증 업로드 요청이 올바르지 않습니다.';
      return res.status(400).json({ error: message });
    }
    return res.status(err.status || 400).json({
      error: err.message || '영수증 업로드 요청이 올바르지 않습니다.',
    });
  });
}

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return NaN;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return NaN;
  return num;
}

function parseNonNegativeInt(value, defaultValue = 0) {
  if (value === undefined || value === null || value === '') return defaultValue;
  if (typeof value === 'boolean') return NaN;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return NaN;
  return num;
}

function parseIsoDate(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return NaN;
  return trimmed;
}

function validatePhotoPayload(photo, label) {
  if (!photo || typeof photo !== 'object') {
    return { error: `${label} 계기판 사진을 등록해 주세요.` };
  }

  const photoPath = typeof photo.photo_path === 'string' ? photo.photo_path.trim() : '';
  if (!PHOTO_PATH_RE.test(photoPath)) {
    return { error: `${label} 사진 경로 형식이 올바르지 않습니다.` };
  }

  const filename = photoPath.slice('/uploads/'.length);
  const resolved = path.resolve(uploadsDir, filename);
  if (!resolved.startsWith(uploadsDir + path.sep)) {
    return { error: `${label} 사진 경로가 올바르지 않습니다.` };
  }

  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isFile()) {
    return { error: `${label} 사진 파일을 찾을 수 없습니다.` };
  }

  const photoHash = typeof photo.photo_hash === 'string' ? photo.photo_hash.trim().toLowerCase() : '';
  if (!PHOTO_HASH_RE.test(photoHash)) {
    return { error: `${label} 사진 해시 형식이 올바르지 않습니다.` };
  }

  const odoStatus = typeof photo.odo_status === 'string' ? photo.odo_status.trim() : '';
  if (!ALLOWED_ODO_STATUS.has(odoStatus)) {
    return { error: `${label} 계기판 상태는 '미확인' 또는 '확인 필요'만 허용됩니다.` };
  }

  let aiKm = null;
  if (photo.ai_km !== null && photo.ai_km !== undefined && photo.ai_km !== '') {
    const parsed = parsePositiveInt(photo.ai_km);
    if (Number.isNaN(parsed)) {
      return { error: `${label} AI 주행거리 값이 올바르지 않습니다.` };
    }
    aiKm = parsed;
  }

  let aiConfidence = null;
  if (photo.ai_confidence !== null && photo.ai_confidence !== undefined && photo.ai_confidence !== '') {
    const num = Number(photo.ai_confidence);
    if (typeof photo.ai_confidence === 'boolean' || !Number.isFinite(num) || num < 0 || num > 1) {
      return { error: `${label} AI 신뢰도 값이 올바르지 않습니다.` };
    }
    aiConfidence = num;
  }

  let photoTakenAt = null;
  if (photo.photo_taken_at !== null && photo.photo_taken_at !== undefined && photo.photo_taken_at !== '') {
    const parsedDate = parseIsoDate(photo.photo_taken_at);
    if (Number.isNaN(parsedDate)) {
      return { error: `${label} 사진 촬영 시각 형식이 올바르지 않습니다.` };
    }
    photoTakenAt = parsedDate;
  }

  let uploadedAt = null;
  if (photo.uploaded_at !== null && photo.uploaded_at !== undefined && photo.uploaded_at !== '') {
    const parsedDate = parseIsoDate(photo.uploaded_at);
    if (Number.isNaN(parsedDate)) {
      return { error: `${label} 업로드 시각 형식이 올바르지 않습니다.` };
    }
    uploadedAt = parsedDate;
  } else {
    uploadedAt = new Date().toISOString();
  }

  return {
    data: {
      photo_path: photoPath,
      photo_hash: photoHash,
      photo_taken_at: photoTakenAt,
      uploaded_at: uploadedAt,
      ai_km: aiKm,
      ai_confidence: aiConfidence,
      odo_status: odoStatus,
    },
  };
}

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

function getTripById(id) {
  return get(`${TRIP_SELECT} WHERE t.id = ?`, id);
}

function hydrateTrip(row, includeFuelLogs = false) {
  if (!row) return null;
  const result = {
    ...row,
    flags: tripFlags(row),
  };
  if (includeFuelLogs) {
    result.fuel_logs = all(
      'SELECT * FROM fuel_logs WHERE trip_id = ? ORDER BY id ASC',
      row.id,
    );
  }
  return result;
}

function getFuelRatePerKm() {
  const row = get("SELECT value FROM settings WHERE key = 'fuel_rate_per_km'");
  const parsed = row ? Number(row.value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 190;
}

function getKstDateString(ms) {
  const kst = new Date(ms + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 10);
}

const router = Router();

// GET /api/trips/context?user_id=
router.get('/context', (req, res) => {
  const userId = parsePositiveInt(req.query.user_id);
  if (userId === null || Number.isNaN(userId)) {
    return res.status(400).json({ error: '사용자 ID가 올바르지 않습니다.' });
  }

  const user = get('SELECT id FROM users WHERE id = ?', userId);
  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const activeRow = get(
    `${TRIP_SELECT}
     WHERE t.user_id = ? AND t.arrive_at IS NULL AND t.arrive_final_km IS NULL
     ORDER BY t.id DESC
     LIMIT 1`,
    userId,
  );
  const activeTrip = activeRow ? hydrateTrip(activeRow, true) : null;

  const nowMs = Date.now();
  const todayKst = getKstDateString(nowMs);

  const activeReservations = all(
    `SELECT
       r.*,
       v.plate AS vehicle_plate,
       v.model AS vehicle_model,
       v.kind AS vehicle_kind,
       p.code AS project_code,
       p.name AS project_name
     FROM reservations r
     JOIN vehicles v ON v.id = r.vehicle_id
     LEFT JOIN projects p ON p.id = r.project_id
     WHERE r.user_id = ? AND r.status = 'active'
     ORDER BY r.start_at ASC, r.id ASC`,
    userId,
  );

  let reservationNow = null;
  let todayReservation = null;

  for (const r of activeReservations) {
    const startMs = Date.parse(r.start_at);
    const endMs = Date.parse(r.end_at);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;

    if (!reservationNow && startMs <= nowMs && nowMs <= endMs) {
      reservationNow = r;
    }

    const startDay = getKstDateString(startMs);
    const endDay = getKstDateString(endMs);
    if (!todayReservation && startDay <= todayKst && todayKst <= endDay) {
      todayReservation = r;
    }
  }

  const lastTrip = get(
    `SELECT vehicle_id, project_id, destination
     FROM trips
     WHERE user_id = ?
     ORDER BY id DESC
     LIMIT 1`,
    userId,
  );

  const defaultVehicleId = reservationNow?.vehicle_id
    ?? todayReservation?.vehicle_id
    ?? lastTrip?.vehicle_id
    ?? null;
  const defaultProjectId = lastTrip?.project_id ?? null;
  const lastDestination = typeof lastTrip?.destination === 'string' ? lastTrip.destination.trim() : '';
  const defaultDepartPlace = lastDestination || '사무실';

  const recentRows = all(
    `${TRIP_SELECT}
     WHERE t.user_id = ?
     ORDER BY t.id DESC
     LIMIT 5`,
    userId,
  );
  const recentTrips = recentRows.map((row) => hydrateTrip(row, false));

  return res.json({
    active_trip: activeTrip,
    reservation_now: reservationNow,
    defaults: {
      vehicle_id: defaultVehicleId,
      project_id: defaultProjectId,
      depart_place: defaultDepartPlace,
    },
    fuel_rate_per_km: getFuelRatePerKm(),
    recent_trips: recentTrips,
  });
});

// GET /api/trips?user_id=&limit=10
router.get('/', (req, res) => {
  const userId = parsePositiveInt(req.query.user_id);
  if (Number.isNaN(userId)) {
    return res.status(400).json({ error: '사용자 ID가 올바르지 않습니다.' });
  }

  let limit = 10;
  if (req.query.limit !== undefined && req.query.limit !== '') {
    const parsedLimit = parsePositiveInt(req.query.limit);
    if (Number.isNaN(parsedLimit) || parsedLimit > 200) {
      return res.status(400).json({ error: '조회 개수(limit)가 올바르지 않습니다.' });
    }
    limit = parsedLimit;
  }

  const rows = userId !== null
    ? all(`${TRIP_SELECT} WHERE t.user_id = ? ORDER BY t.id DESC LIMIT ?`, userId, limit)
    : all(`${TRIP_SELECT} ORDER BY t.id DESC LIMIT ?`, limit);

  return res.json(rows.map((row) => hydrateTrip(row, false)));
});

// GET /api/trips/:id
router.get('/:id', (req, res) => {
  const tripId = parsePositiveInt(req.params.id);
  if (tripId === null || Number.isNaN(tripId)) {
    return res.status(400).json({ error: '운행 ID가 올바르지 않습니다.' });
  }

  const row = getTripById(tripId);
  if (!row) {
    return res.status(404).json({ error: '운행 기록을 찾을 수 없습니다.' });
  }

  return res.json(hydrateTrip(row, true));
});

// POST /api/trips (출발)
router.post('/', (req, res) => {
  const userId = parsePositiveInt(req.body?.user_id);
  if (userId === null || Number.isNaN(userId)) {
    return res.status(400).json({ error: '사용자를 선택해 주세요.' });
  }

  const vehicleId = parsePositiveInt(req.body?.vehicle_id);
  if (vehicleId === null || Number.isNaN(vehicleId)) {
    return res.status(400).json({ error: '차량을 선택해 주세요.' });
  }

  const projectId = parsePositiveInt(req.body?.project_id);
  if (projectId === null || Number.isNaN(projectId)) {
    return res.status(400).json({ error: '프로젝트를 선택해 주세요.' });
  }

  const departFinalKm = parsePositiveInt(req.body?.depart_final_km);
  if (departFinalKm === null || Number.isNaN(departFinalKm)) {
    return res.status(400).json({ error: '출발 주행거리는 1 이상의 정수로 입력해 주세요.' });
  }

  const photoResult = validatePhotoPayload(req.body?.depart_photo, '출발');
  if (photoResult.error) {
    return res.status(400).json({ error: photoResult.error });
  }
  const photo = photoResult.data;

  let departAt = photo.photo_taken_at || photo.uploaded_at || new Date().toISOString();
  if (req.body?.depart_at !== undefined && req.body?.depart_at !== null && req.body?.depart_at !== '') {
    const parsedDepartAt = parseIsoDate(req.body.depart_at);
    if (Number.isNaN(parsedDepartAt)) {
      return res.status(400).json({ error: '출발 일시 형식이 올바르지 않습니다.' });
    }
    departAt = parsedDepartAt;
  }

  const departPlace = typeof req.body?.depart_place === 'string' && req.body.depart_place.trim()
    ? req.body.depart_place.trim()
    : '사무실';

  const destination = typeof req.body?.destination === 'string' && req.body.destination.trim()
    ? req.body.destination.trim()
    : null;

  const user = get('SELECT id FROM users WHERE id = ?', userId);
  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const vehicle = get('SELECT id FROM vehicles WHERE id = ?', vehicleId);
  if (!vehicle) {
    return res.status(404).json({ error: '차량을 찾을 수 없습니다.' });
  }

  const project = get('SELECT id FROM projects WHERE id = ?', projectId);
  if (!project) {
    return res.status(404).json({ error: '프로젝트를 찾을 수 없습니다.' });
  }

  const activeUserTrip = get(
    'SELECT id FROM trips WHERE user_id = ? AND arrive_at IS NULL AND arrive_final_km IS NULL LIMIT 1',
    userId,
  );
  if (activeUserTrip) {
    return res.status(409).json({ error: '진행 중인 운행이 있습니다.' });
  }

  const activeVehicleTrip = get(
    'SELECT id FROM trips WHERE vehicle_id = ? AND arrive_at IS NULL AND arrive_final_km IS NULL LIMIT 1',
    vehicleId,
  );
  if (activeVehicleTrip) {
    return res.status(409).json({ error: '이 차량은 운행 중입니다.' });
  }

  const info = run(
    `INSERT INTO trips (
       user_id, vehicle_id, project_id,
       depart_at, depart_place, destination,
       depart_photo_path, depart_photo_hash, depart_photo_taken_at, depart_uploaded_at,
       depart_ai_km, depart_ai_confidence, depart_final_km, depart_odo_status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId,
    vehicleId,
    projectId,
    departAt,
    departPlace,
    destination,
    photo.photo_path,
    photo.photo_hash,
    photo.photo_taken_at,
    photo.uploaded_at,
    photo.ai_km,
    photo.ai_confidence,
    departFinalKm,
    photo.odo_status,
  );

  const created = getTripById(Number(info.lastInsertRowid));
  return res.status(201).json(hydrateTrip(created, true));
});

// PUT /api/trips/:id/arrive (도착)
router.put('/:id/arrive', (req, res) => {
  const tripId = parsePositiveInt(req.params.id);
  if (tripId === null || Number.isNaN(tripId)) {
    return res.status(400).json({ error: '운행 ID가 올바르지 않습니다.' });
  }

  const trip = getTripById(tripId);
  if (!trip) {
    return res.status(404).json({ error: '운행 기록을 찾을 수 없습니다.' });
  }

  if (trip.arrive_at !== null || trip.arrive_final_km !== null) {
    return res.status(409).json({ error: '이미 도착 처리된 운행입니다.' });
  }

  const destination = typeof req.body?.destination === 'string' ? req.body.destination.trim() : '';
  if (!destination) {
    return res.status(400).json({ error: '목적지를 입력해 주세요.' });
  }

  const arriveFinalKm = parsePositiveInt(req.body?.arrive_final_km);
  if (arriveFinalKm === null || Number.isNaN(arriveFinalKm)) {
    return res.status(400).json({ error: '도착 주행거리는 1 이상의 정수로 입력해 주세요.' });
  }

  const photoResult = validatePhotoPayload(req.body?.arrive_photo, '도착');
  if (photoResult.error) {
    return res.status(400).json({ error: photoResult.error });
  }
  const photo = photoResult.data;

  const distanceKm = arriveFinalKm - trip.depart_final_km;
  if (distanceKm < 0) {
    return res.status(400).json({ error: '도착 주행거리가 출발보다 작습니다.' });
  }

  if (trip.depart_photo_hash && photo.photo_hash === trip.depart_photo_hash.toLowerCase()) {
    return res.status(400).json({ error: '출발 사진과 같은 사진입니다.' });
  }

  let arriveAt = photo.photo_taken_at || photo.uploaded_at || new Date().toISOString();
  if (req.body?.arrive_at !== undefined && req.body?.arrive_at !== null && req.body?.arrive_at !== '') {
    const parsedArriveAt = parseIsoDate(req.body.arrive_at);
    if (Number.isNaN(parsedArriveAt)) {
      return res.status(400).json({ error: '도착 일시 형식이 올바르지 않습니다.' });
    }
    arriveAt = parsedArriveAt;
  }

  const departMs = Date.parse(trip.depart_at);
  const arriveMs = Date.parse(arriveAt);
  if (!Number.isNaN(departMs) && !Number.isNaN(arriveMs) && arriveMs < departMs) {
    return res.status(400).json({ error: '도착 시각이 출발보다 이릅니다.' });
  }

  let waypoint = null;
  let workDocNo = null;
  let tripType = null;
  let company = null;
  let toll = 0;
  let parking = 0;

  if (trip.vehicle_kind === 'personal') {
    waypoint = typeof req.body?.waypoint === 'string' && req.body.waypoint.trim()
      ? req.body.waypoint.trim()
      : null;
    workDocNo = typeof req.body?.work_doc_no === 'string' && req.body.work_doc_no.trim()
      ? req.body.work_doc_no.trim()
      : null;
    company = typeof req.body?.company === 'string' && req.body.company.trim()
      ? req.body.company.trim()
      : null;

    if (req.body?.trip_type !== undefined && req.body?.trip_type !== null && req.body?.trip_type !== '') {
      const rawType = typeof req.body.trip_type === 'string' ? req.body.trip_type.trim() : '';
      if (!ALLOWED_TRIP_TYPES.has(rawType)) {
        return res.status(400).json({ error: "운행 구분은 '외근' 또는 '출장'만 선택할 수 있습니다." });
      }
      tripType = rawType;
    }

    const parsedToll = parseNonNegativeInt(req.body?.toll, 0);
    if (Number.isNaN(parsedToll)) {
      return res.status(400).json({ error: '통행료는 0 이상의 정수로 입력해 주세요.' });
    }
    toll = parsedToll;

    const parsedParking = parseNonNegativeInt(req.body?.parking, 0);
    if (Number.isNaN(parsedParking)) {
      return res.status(400).json({ error: '주차료는 0 이상의 정수로 입력해 주세요.' });
    }
    parking = parsedParking;
  }

  run(
    `UPDATE trips
     SET destination = ?,
         arrive_at = ?,
         arrive_photo_path = ?,
         arrive_photo_hash = ?,
         arrive_photo_taken_at = ?,
         arrive_uploaded_at = ?,
         arrive_ai_km = ?,
         arrive_ai_confidence = ?,
         arrive_final_km = ?,
         arrive_odo_status = ?,
         distance_km = ?,
         waypoint = ?,
         work_doc_no = ?,
         trip_type = ?,
         company = ?,
         toll = ?,
         parking = ?
     WHERE id = ?`,
    destination,
    arriveAt,
    photo.photo_path,
    photo.photo_hash,
    photo.photo_taken_at,
    photo.uploaded_at,
    photo.ai_km,
    photo.ai_confidence,
    arriveFinalKm,
    photo.odo_status,
    distanceKm,
    waypoint,
    workDocNo,
    tripType,
    company,
    toll,
    parking,
    tripId,
  );

  const updated = getTripById(tripId);
  return res.json(hydrateTrip(updated, true));
});

// POST /api/trips/:id/fuel (multipart/form-data)
router.post('/:id/fuel', uploadReceiptMiddleware, async (req, res, next) => {
  try {
    const tripId = parsePositiveInt(req.params.id);
    if (tripId === null || Number.isNaN(tripId)) {
      return res.status(400).json({ error: '운행 ID가 올바르지 않습니다.' });
    }

    const trip = get('SELECT id FROM trips WHERE id = ?', tripId);
    if (!trip) {
      return res.status(404).json({ error: '운행 기록을 찾을 수 없습니다.' });
    }

    const rawLiters = req.body?.liters;
    const liters = rawLiters !== undefined && rawLiters !== null && String(rawLiters).trim() !== ''
      ? Number(rawLiters)
      : NaN;
    if (!Number.isFinite(liters) || liters <= 0) {
      return res.status(400).json({ error: '주유량(L)은 0보다 큰 숫자로 입력해 주세요.' });
    }

    const amount = parsePositiveInt(req.body?.amount);
    if (amount === null || Number.isNaN(amount)) {
      return res.status(400).json({ error: '주유 금액은 1 이상의 정수로 입력해 주세요.' });
    }

    const card = typeof req.body?.card === 'string' ? req.body.card.trim() : '';
    if (!ALLOWED_CARDS.has(card)) {
      return res.status(400).json({ error: "결제 카드 구분은 '법인' 또는 '개인'을 선택해 주세요." });
    }

    let receiptPath = null;
    if (req.file && req.file.buffer && req.file.buffer.length > 0) {
      const hash = sha256(req.file.buffer);
      const ext = getReceiptExtension(req.file.mimetype);
      const filename = `${hash.slice(0, 16)}.${ext}`;
      const filePath = path.join(uploadsDir, filename);

      await fs.promises.mkdir(uploadsDir, { recursive: true });
      try {
        await fs.promises.writeFile(filePath, req.file.buffer, { flag: 'wx' });
      } catch (err) {
        if (err?.code !== 'EEXIST') throw err;
      }
      receiptPath = `/uploads/${filename}`;
    }

    const info = run(
      `INSERT INTO fuel_logs (trip_id, liters, amount, card, receipt_path)
       VALUES (?, ?, ?, ?, ?)`,
      tripId,
      liters,
      amount,
      card,
      receiptPath,
    );

    const created = get('SELECT * FROM fuel_logs WHERE id = ?', Number(info.lastInsertRowid));
    return res.status(201).json(created);
  } catch (err) {
    return next(err);
  }
});

export default router;
