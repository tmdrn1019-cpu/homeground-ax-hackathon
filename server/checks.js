import { all, get } from './db.js';

const CONFIDENCE_THRESHOLD = 0.7;
const BIG_JUMP_MIN_KM = 300;
const BIG_JUMP_MULTIPLIER = 3;
const RECENT_TRIPS_FOR_AVG = 10;

function parseTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function formatKm(km) {
  return Number(km).toLocaleString('ko-KR');
}

function getVehicleKind(trip) {
  if (trip.vehicle_kind) return trip.vehicle_kind;
  if (!trip.vehicle_id) return null;
  const row = get('SELECT kind FROM vehicles WHERE id = ?', trip.vehicle_id);
  return row ? row.kind : null;
}

function findPreviousCompletedTrip(trip) {
  if (!trip.vehicle_id) return null;
  const rows = all(
    `SELECT id, depart_at, arrive_at, arrive_final_km, created_at
     FROM trips
     WHERE vehicle_id = ? AND arrive_final_km IS NOT NULL`,
    trip.vehicle_id,
  );

  const currTime = parseTimestamp(trip.depart_at || trip.created_at);
  const currId = typeof trip.id === 'number' ? trip.id : Number.MAX_SAFE_INTEGER;

  let best = null;
  let bestTime = -Infinity;

  for (const row of rows) {
    if (row.id === trip.id) continue;
    const rowTime = parseTimestamp(row.arrive_at || row.depart_at || row.created_at);

    let isPrior = false;
    if (currTime !== null && rowTime !== null) {
      isPrior = rowTime < currTime || (rowTime === currTime && row.id < currId);
    } else {
      isPrior = row.id < currId;
    }

    if (!isPrior) continue;

    const effectiveTime = rowTime ?? -Infinity;
    if (
      !best
      || effectiveTime > bestTime
      || (effectiveTime === bestTime && row.id > best.id)
    ) {
      best = row;
      bestTime = effectiveTime;
    }
  }

  return best;
}

function hasDuplicatePhoto(trip) {
  const hashes = [];
  if (trip.depart_photo_hash) hashes.push(trip.depart_photo_hash);
  if (trip.arrive_photo_hash) hashes.push(trip.arrive_photo_hash);
  if (hashes.length === 0) return false;

  if (
    trip.depart_photo_hash
    && trip.arrive_photo_hash
    && trip.depart_photo_hash === trip.arrive_photo_hash
  ) {
    return true;
  }

  const tripId = typeof trip.id === 'number' ? trip.id : -1;
  const uniqueHashes = [...new Set(hashes)];
  const placeholders = uniqueHashes.map(() => '?').join(', ');

  const hit = get(
    `SELECT id FROM trips
     WHERE id != ?
       AND (depart_photo_hash IN (${placeholders}) OR arrive_photo_hash IN (${placeholders}))
     LIMIT 1`,
    tripId,
    ...uniqueHashes,
    ...uniqueHashes,
  );

  return Boolean(hit);
}

/**
 * Computes warning flags for a trip without mutating the database.
 * Shared by T2 (mobile) and T4 (admin).
 * @param {object} trip
 * @returns {Array<{ code: string, message: string }>}
 */
export function tripFlags(trip) {
  if (!trip) return [];
  const flags = [];

  const hasArrived = trip.arrive_final_km != null || trip.arrive_photo_path != null || trip.arrive_at != null;

  // 1. low_confidence
  const departLow = trip.depart_odo_status === '확인 필요'
    || (typeof trip.depart_ai_confidence === 'number' && trip.depart_ai_confidence < CONFIDENCE_THRESHOLD);
  const arriveLow = hasArrived && (
    trip.arrive_odo_status === '확인 필요'
    || (typeof trip.arrive_ai_confidence === 'number' && trip.arrive_ai_confidence < CONFIDENCE_THRESHOLD)
  );

  if (departLow || arriveLow) {
    const scope = departLow && arriveLow ? '출발·도착' : (departLow ? '출발' : '도착');
    flags.push({
      code: 'low_confidence',
      message: `${scope} 계기판 AI 인식을 확인해 주세요.`,
    });
  }

  // 2. ai_changed
  const changedParts = [];
  if (
    typeof trip.depart_ai_km === 'number'
    && typeof trip.depart_final_km === 'number'
    && trip.depart_ai_km !== trip.depart_final_km
  ) {
    changedParts.push(`출발 AI ${formatKm(trip.depart_ai_km)} km → 입력 ${formatKm(trip.depart_final_km)} km`);
  }
  if (
    hasArrived
    && typeof trip.arrive_ai_km === 'number'
    && typeof trip.arrive_final_km === 'number'
    && trip.arrive_ai_km !== trip.arrive_final_km
  ) {
    changedParts.push(`도착 AI ${formatKm(trip.arrive_ai_km)} km → 입력 ${formatKm(trip.arrive_final_km)} km`);
  }
  if (changedParts.length > 0) {
    flags.push({
      code: 'ai_changed',
      message: `AI 인식값 수정됨 (${changedParts.join(', ')})`,
    });
  }

  // 3. odo_gap (corporate vehicles only)
  if (getVehicleKind(trip) === 'corporate' && typeof trip.depart_final_km === 'number') {
    const prevTrip = findPreviousCompletedTrip(trip);
    if (prevTrip && prevTrip.arrive_final_km !== trip.depart_final_km) {
      flags.push({
        code: 'odo_gap',
        message: `기록 누락 가능 (직전 도착 ${formatKm(prevTrip.arrive_final_km)} km / 이번 출발 ${formatKm(trip.depart_final_km)} km)`,
      });
    }
  }

  // 4. big_jump
  if (typeof trip.distance_km === 'number' && trip.distance_km > 0 && trip.vehicle_id) {
    const tripId = typeof trip.id === 'number' ? trip.id : -1;
    const recent = all(
      `SELECT distance_km FROM trips
       WHERE vehicle_id = ? AND id != ? AND distance_km IS NOT NULL
       ORDER BY id DESC
       LIMIT ?`,
      trip.vehicle_id,
      tripId,
      RECENT_TRIPS_FOR_AVG,
    );
    const avg = recent.length > 0
      ? recent.reduce((sum, row) => sum + Number(row.distance_km), 0) / recent.length
      : 0;
    const threshold = Math.max(BIG_JUMP_MIN_KM, avg * BIG_JUMP_MULTIPLIER);
    if (trip.distance_km > threshold) {
      flags.push({
        code: 'big_jump',
        message: `평소보다 주행거리가 큽니다 (${formatKm(trip.distance_km)} km, 기준 ${formatKm(Math.round(threshold))} km 초과)`,
      });
    }
  }

  // 5. duplicate_photo
  if (hasDuplicatePhoto(trip)) {
    flags.push({
      code: 'duplicate_photo',
      message: '다른 운행에서 이미 사용한 계기판 사진입니다.',
    });
  }

  // 6. zero_distance
  if (trip.distance_km === 0) {
    flags.push({
      code: 'zero_distance',
      message: '주행거리가 0 km입니다. 계기판 값을 확인해 주세요.',
    });
  }

  return flags;
}
