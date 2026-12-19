import { AppError } from '../utils/errors.js';
import { requireOwnerOrAdmin } from '../middleware/auth.js';

export const FLAG_DESCRIPTIONS = {
  ZERO: '운행 거리가 0 km입니다. 정상 운행 여부를 확인하세요.',
  SAME_PHOTO: '출발과 도착에 동일한 사진이 등록되었습니다.',
  MANUAL: 'AI 판독에 실패하여 수동 입력된 값이 포함되어 있습니다.',
  EDITED: 'AI 최초 인식값과 사용자가 확정한 값이 다릅니다.',
  LOW_CONFIDENCE: 'AI 인식 신뢰도가 낮아 원본 대조가 필요합니다.',
  CONTINUITY_MISMATCH: '직전 운행 도착 누적거리와 출발 누적거리가 일치하지 않습니다(기록 누락 가능).',
  LARGE_JUMP: '단일 운행 거리가 비정상적으로 큽니다(500 km 초과).',
  EXIF_MISSING: '개인차량 사진의 EXIF 촬영 시각이 미확인 상태입니다.',
  ISSUE_REPORTED: '운전자가 반납 시 차량 문제사항을 보고했습니다.',
};

export function parseDetails(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function splitFlags(flagStr) {
  if (!flagStr) return [];
  return String(flagStr)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function buildWarnings(tripRow, photos = []) {
  const flags = splitFlags(tripRow.flags);
  const warnings = flags.map((code) => ({
    code,
    message: FLAG_DESCRIPTIONS[code] || code,
  }));

  const startPhoto = [...photos].reverse().find((p) => p.kind === 'start' && p.active !== 0);
  const endPhoto = [...photos].reverse().find((p) => p.kind === 'end' && p.active !== 0);

  if (
    tripRow.prev_arrival_odo !== null &&
    tripRow.prev_arrival_odo !== undefined &&
    tripRow.odo1 !== null &&
    tripRow.odo1 !== undefined &&
    Number(tripRow.prev_arrival_odo) !== Number(tripRow.odo1)
  ) {
    const existing = warnings.find((w) => w.code === 'CONTINUITY_MISMATCH');
    const detailMsg = `직전 반납 누적거리(${tripRow.prev_arrival_odo} km)와 출발 누적거리(${tripRow.odo1} km)가 다릅니다.`;
    if (existing) {
      existing.message = detailMsg;
      existing.prev_arrival_odo = Number(tripRow.prev_arrival_odo);
      existing.odo1 = Number(tripRow.odo1);
    }
  }

  if (startPhoto && startPhoto.first_odo !== null && tripRow.odo1 !== null && Number(startPhoto.first_odo) !== Number(tripRow.odo1)) {
    const existing = warnings.find((w) => w.code === 'EDITED');
    if (existing) {
      existing.start_ai_odo = Number(startPhoto.first_odo);
      existing.start_final_odo = Number(tripRow.odo1);
    }
  }
  if (endPhoto && endPhoto.first_odo !== null && tripRow.odo2 !== null && Number(endPhoto.first_odo) !== Number(tripRow.odo2)) {
    const existing = warnings.find((w) => w.code === 'EDITED');
    if (existing) {
      existing.end_ai_odo = Number(endPhoto.first_odo);
      existing.end_final_odo = Number(tripRow.odo2);
    }
  }

  if (tripRow.issue_report && String(tripRow.issue_report).trim()) {
    const issueText = String(tripRow.issue_report).trim();
    const existing = warnings.find((w) => w.code === 'ISSUE_REPORTED');
    if (existing) {
      existing.message = `반납 시 차량 문제사항 보고: ${issueText}`;
      existing.issue_report = issueText;
    } else {
      warnings.push({
        code: 'ISSUE_REPORTED',
        message: `반납 시 차량 문제사항 보고: ${issueText}`,
        issue_report: issueText,
      });
    }
  }

  return warnings;
}

export function getLatestActivePhoto(db, tripId, kind) {
  return (
    db
      .prepare(
        `SELECT id, trip, kind, object_key, mime_type, file_size, original_name,
                sha, uploaded, captured, first_odo, confidence, reason, active, replaced_by
         FROM trip_photos
         WHERE trip = ? AND kind = ? AND active = 1
         ORDER BY id DESC
         LIMIT 1`
      )
      .get(tripId, kind) || null
  );
}

export function getPreviousArrivalOdo(db, vehicleId, excludeTripId = -1) {
  const row = db
    .prepare(
      `SELECT odo2
       FROM trips
       WHERE vehicle = ? AND state = 'done' AND id != ? AND odo2 IS NOT NULL
       ORDER BY stop DESC, id DESC
       LIMIT 1`
    )
    .get(vehicleId, excludeTripId);
  return row ? Number(row.odo2) : null;
}

export function getTripOrThrow(db, actor, tripId) {
  const row = db
    .prepare(
      `SELECT t.*,
              u.name AS driver_name,
              u.dept AS driver_dept,
              v.plate AS plate,
              v.model AS model,
              v.owner AS personal_owner,
              p.name AS project_name,
              p.code AS project_code
       FROM trips t
       JOIN users u ON u.id = t.driver
       JOIN vehicles v ON v.id = t.vehicle
       JOIN projects p ON p.id = t.project
       WHERE t.id = ?`
    )
    .get(tripId);

  if (!row) {
    throw new AppError(404, 'NOT_FOUND', '운행 기록을 찾을 수 없습니다.');
  }
  requireOwnerOrAdmin(actor, row.driver);

  return {
    ...row,
    is_personal: row.personal_owner !== null,
    details: parseDetails(row.details),
    flags_list: splitFlags(row.flags),
  };
}

export function getTripDetail(db, actor, tripId) {
  const trip = getTripOrThrow(db, actor, tripId);
  const photos = db
    .prepare(
      `SELECT tp.id, tp.trip, tp.kind, tp.mime_type, tp.file_size, tp.original_name,
              tp.sha, tp.uploaded, tp.captured, tp.first_odo, tp.confidence, tp.reason,
              tp.active, tp.replaced_by,
              o.provider AS ocr_provider, o.model AS ocr_model, o.status AS ocr_status,
              o.evidence AS ocr_evidence, o.latency_ms AS ocr_latency_ms
       FROM trip_photos tp
       LEFT JOIN ocr_results o ON o.id = (
         SELECT id FROM ocr_results WHERE photo_id = tp.id ORDER BY id DESC LIMIT 1
       )
       WHERE tp.trip = ?
       ORDER BY tp.id ASC`
    )
    .all(tripId)
    .map((p) => ({
      ...p,
      captured_status: trip.is_personal ? (p.captured ? 'verified' : '미확인') : null,
      url: `/api/photos/${p.id}`,
    }));

  const edits = db
    .prepare(
      `SELECT a.id, a.trip, a.entity_type, a.entity_id, a.action, a.actor,
              u.name AS actor_name, u.dept AS actor_dept,
              a.prior, a.new, a.reason, a.ts
       FROM audit_logs a
       JOIN users u ON u.id = a.actor
       WHERE a.trip = ?
       ORDER BY a.id ASC`
    )
    .all(tripId);

  const fuel =
    db
      .prepare(
        `SELECT id, trip_id, vehicle_id, driver_id, liters, amount, card,
                receipt_photo_id, ai_liters, ai_amount, ai_card, fueled_at, created_at, updated_at
         FROM fuel_entries
         WHERE trip_id = ?`
      )
      .get(tripId) || null;

  const expenseRows = db
    .prepare(
      `SELECT trip, rate, extras, fuel_amount, total_amount,
              (rate * coalesce(?, 0) + extras) AS total,
              document, waypoint, account, purpose, company, memo,
              toll, parking, daily, holiday, other, created_at, updated_at
       FROM expenses
       WHERE trip = ?`
    )
    .all(trip.km ?? 0, tripId);

  const startPhoto = [...photos].reverse().find((p) => p.kind === 'start' && p.active === 1) || null;
  const endPhoto = [...photos].reverse().find((p) => p.kind === 'end' && p.active === 1) || null;

  return {
    ...trip,
    photos,
    edits,
    fuel,
    expenses: expenseRows,
    expense: expenseRows[0] || null,
    ai_summary: {
      start_first_odo: startPhoto ? startPhoto.first_odo : null,
      start_final_odo: trip.odo1,
      start_confidence: startPhoto ? startPhoto.confidence : null,
      end_first_odo: endPhoto ? endPhoto.first_odo : null,
      end_final_odo: trip.odo2,
      end_confidence: endPhoto ? endPhoto.confidence : null,
    },
    warnings: buildWarnings(trip, photos),
  };
}

export function validateTripCompletion(db, tripRow, startIso, stopIso, odo1, odo2) {
  if (startIso > stopIso) {
    throw new AppError(422, 'REVERSED', '도착 시각이 출발 시각보다 빠를 수 없습니다.', {
      field: 'stop',
      start: startIso,
      stop: stopIso,
    });
  }
  if (odo1 > odo2) {
    throw new AppError(422, 'REVERSED', '도착 누적거리가 출발 누적거리보다 작을 수 없습니다.', {
      field: 'odo2',
      odo1,
      odo2,
    });
  }

  const conflict = db
    .prepare(
      `SELECT t.id, t.driver, t.vehicle, t.start, t.stop, t.odo1, t.odo2, t.km,
              u.name AS driver_name, v.plate, v.model
       FROM trips t
       JOIN users u ON u.id = t.driver
       JOIN vehicles v ON v.id = t.vehicle
       WHERE t.id != ?
         AND (t.vehicle = ? OR t.driver = ?)
         AND t.state = 'done'
         AND t.start < ?
         AND t.stop > ?
       LIMIT 1`
    )
    .get(tripRow.id, tripRow.vehicle, tripRow.driver, stopIso, startIso);

  if (conflict) {
    throw new AppError(409, 'DUPLICATE_TRIP', '같은 차량 또는 운전자의 중복된 운행 기록이 존재합니다.', {
      conflictTrip: conflict,
    });
  }

  const startPhoto = getLatestActivePhoto(db, tripRow.id, 'start');
  const endPhoto = getLatestActivePhoto(db, tripRow.id, 'end');
  if (!startPhoto || !endPhoto) {
    throw new AppError(422, 'PHOTO_REQUIRED', '출발 및 도착 계기판 사진이 모두 필요합니다.');
  }

  const flags = [];
  const distance = odo2 - odo1;

  if (distance === 0) flags.push('ZERO');
  if (startPhoto.sha === endPhoto.sha) flags.push('SAME_PHOTO');
  if (startPhoto.first_odo === null || endPhoto.first_odo === null) flags.push('MANUAL');
  if (
    (startPhoto.first_odo !== null && Number(startPhoto.first_odo) !== Number(odo1)) ||
    (endPhoto.first_odo !== null && Number(endPhoto.first_odo) !== Number(odo2))
  ) {
    flags.push('EDITED');
  }
  if (
    (startPhoto.confidence !== null && Number(startPhoto.confidence) < 0.8) ||
    (endPhoto.confidence !== null && Number(endPhoto.confidence) < 0.8)
  ) {
    flags.push('LOW_CONFIDENCE');
  }
  if (
    !tripRow.is_personal &&
    tripRow.prev_arrival_odo !== null &&
    tripRow.prev_arrival_odo !== undefined &&
    Number(tripRow.prev_arrival_odo) !== Number(odo1)
  ) {
    flags.push('CONTINUITY_MISMATCH');
  }
  if (distance > 500) {
    flags.push('LARGE_JUMP');
  }
  if (tripRow.is_personal && (!startPhoto.captured || !endPhoto.captured)) {
    flags.push('EXIF_MISSING');
  }
  if (tripRow.issue_report && String(tripRow.issue_report).trim()) {
    flags.push('ISSUE_REPORTED');
  }

  return { flags, startPhoto, endPhoto, distance };
}

/**
 * Read-only query: list completed trips that are not yet confirmed by admin (review != 'checked').
 */
export function listPendingReviewTrips(db, { month = null, vehicleId = null } = {}) {
  const where = ["t.state = 'done'", "t.review != 'checked'"];
  const params = [];

  if (month) {
    where.push('substr(t.start, 1, 7) = ?');
    params.push(month);
  }
  if (vehicleId != null) {
    where.push('t.vehicle = ?');
    params.push(Number(vehicleId));
  }

  return db
    .prepare(
      `SELECT t.id, t.driver, t.vehicle, t.project, t.reservation,
              t.origin, t.destination, t.state, t.start, t.stop,
              t.odo1, t.odo2, t.km, t.review, t.flags, t.prev_arrival_odo,
              v.plate, v.model, v.owner AS personal_owner
       FROM trips t
       JOIN vehicles v ON v.id = t.vehicle
       WHERE ${where.join(' AND ')}
       ORDER BY t.start DESC, t.id DESC`
    )
    .all(...params)
    .map((row) => ({
      ...row,
      is_personal: row.personal_owner !== null,
      flags_list: splitFlags(row.flags),
    }));
}

function shiftDateYmd(ymd, deltaDays) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

/**
 * Read-only cross-check query for a single trip:
 * - adjacent previous/next completed trips on the same vehicle (ODO continuity)
 * - linked reservation and overlapping reservations on the same vehicle
 * - nearby maintenance records (±3 days)
 * - active photos and duplicate SHA hash matches within the same trip or across other trips
 * Returns null if trip does not exist (never throws 404).
 */
export function getTripInvestigationData(db, tripId) {
  const row = db
    .prepare(
      `SELECT t.*,
              v.plate, v.model, v.owner AS personal_owner,
              p.name AS project_name, p.code AS project_code
       FROM trips t
       JOIN vehicles v ON v.id = t.vehicle
       LEFT JOIN projects p ON p.id = t.project
       WHERE t.id = ?`
    )
    .get(Number(tripId));

  if (!row) return null;

  const trip = {
    ...row,
    is_personal: row.personal_owner !== null,
    details: parseDetails(row.details),
    flags_list: splitFlags(row.flags),
  };

  const prevTrip = trip.start
    ? db
        .prepare(
          `SELECT id, vehicle, start, stop, odo1, odo2, km, review
           FROM trips
           WHERE vehicle = ? AND state = 'done' AND id != ?
             AND (
               (stop IS NOT NULL AND stop < ?)
               OR (stop IS NOT NULL AND stop = ? AND id < ?)
               OR (stop IS NULL AND start IS NOT NULL AND start < ?)
             )
           ORDER BY coalesce(stop, start) DESC, id DESC
           LIMIT 1`
        )
        .get(trip.vehicle, trip.id, trip.start, trip.start, trip.id, trip.start) || null
    : db
        .prepare(
          `SELECT id, vehicle, start, stop, odo1, odo2, km, review
           FROM trips
           WHERE vehicle = ? AND state = 'done' AND id < ?
           ORDER BY id DESC
           LIMIT 1`
        )
        .get(trip.vehicle, trip.id) || null;

  const nextTrip = trip.stop || trip.start
    ? db
        .prepare(
          `SELECT id, vehicle, start, stop, odo1, odo2, km, review
           FROM trips
           WHERE vehicle = ? AND state = 'done' AND id != ?
             AND (
               (start IS NOT NULL AND start > ?)
               OR (start IS NOT NULL AND start = ? AND id > ?)
             )
           ORDER BY start ASC, id ASC
           LIMIT 1`
        )
        .get(trip.vehicle, trip.id, trip.stop || trip.start, trip.stop || trip.start, trip.id) || null
    : db
        .prepare(
          `SELECT id, vehicle, start, stop, odo1, odo2, km, review
           FROM trips
           WHERE vehicle = ? AND state = 'done' AND id > ?
           ORDER BY id ASC
           LIMIT 1`
        )
        .get(trip.vehicle, trip.id) || null;

  const linkedReservation = trip.reservation != null
    ? db
        .prepare(
          `SELECT id, vehicle, driver, start, stop, project, destination, cancelled
           FROM reservations
           WHERE id = ?`
        )
        .get(trip.reservation) || null
    : null;

  const overlappingReservations = trip.start && trip.stop
    ? db
        .prepare(
          `SELECT id, vehicle, driver, start, stop, project, destination, cancelled
           FROM reservations
           WHERE vehicle = ?
             AND cancelled = 0
             AND id != coalesce(?, -1)
             AND start < ?
             AND stop > ?
           ORDER BY start ASC, id ASC`
        )
        .all(trip.vehicle, trip.reservation ?? null, trip.stop, trip.start)
    : [];

  const tripYmd = (trip.start || '').slice(0, 10);
  const fromDate = shiftDateYmd(tripYmd, -3);
  const toDate = shiftDateYmd((trip.stop || trip.start || '').slice(0, 10), 3);
  const nearbyMaintenance = fromDate && toDate
    ? db
        .prepare(
          `SELECT id, vehicle_id, item_type, item_label, service_date, odo_at_service, cost, interval_km, memo
           FROM maintenance_records
           WHERE vehicle_id = ?
             AND service_date >= ?
             AND service_date <= ?
           ORDER BY service_date ASC, id ASC`
        )
        .all(trip.vehicle, fromDate, toDate)
    : [];

  const photos = db
    .prepare(
      `SELECT id, trip, kind, sha, uploaded, captured, first_odo, confidence, reason, active
       FROM trip_photos
       WHERE trip = ? AND active = 1
       ORDER BY id ASC`
    )
    .all(trip.id);

  const uniqueShas = [...new Set(photos.map((p) => p.sha).filter(Boolean))];
  const duplicatePhotosAcrossTrips = uniqueShas.length > 0
    ? db
        .prepare(
          `SELECT id, trip, kind, sha, uploaded
           FROM trip_photos
           WHERE active = 1
             AND trip != ?
             AND sha IN (${uniqueShas.map(() => '?').join(', ')})
           ORDER BY trip ASC, id ASC`
        )
        .all(trip.id, ...uniqueShas)
    : [];

  return {
    trip,
    prevTrip,
    nextTrip,
    linkedReservation,
    overlappingReservations,
    nearbyMaintenance,
    photos,
    duplicatePhotosAcrossTrips,
    warnings: buildWarnings(trip, photos),
  };
}
