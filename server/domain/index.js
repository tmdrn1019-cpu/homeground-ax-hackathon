import express from 'express';
import { km } from '../../drive-kit/starter/rules.mjs';
import { withTransaction } from '../db.js';
import { requireAdmin, requireOwnerOrAdmin } from '../middleware/auth.js';
import { AppError, assertCond } from '../utils/errors.js';
import {
  addMinutesKst,
  diffMinutes,
  nowKst,
  parseDateOrThrow,
  toKstIso,
} from '../utils/time.js';
import {
  buildWarnings,
  getLatestActivePhoto,
  getPreviousArrivalOdo,
  getTripDetail,
  getTripOrThrow,
  parseDetails,
  splitFlags,
  validateTripCompletion,
} from '../repositories/tripRepository.js';

function parsePositiveInt(value, fieldName) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(400, 'INVALID_ID', `${fieldName} 값이 올바르지 않습니다.`);
  }
  return n;
}

function parseOdo(value, fieldName = 'odo') {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 99999999) {
    throw new AppError(422, 'ODO_INVALID', `${fieldName}는 0 이상의 정수(km)여야 합니다.`);
  }
  return value;
}

function requireNonEmptyString(value, fieldName) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError(422, 'INVALID_INPUT', `${fieldName}을(를) 입력해 주세요.`);
  }
  return value.trim();
}

function findReservationAlternatives(
  db,
  vehicleId,
  startIso,
  stopIso,
  excludeReservationId = -1,
  driverId = null
) {
  const durationMin = Math.max(30, diffMinutes(startIso, stopIso));

  // 1. Other active corporate vehicles free during [startIso, stopIso)
  const otherVehicles = db
    .prepare(
      `SELECT v.id, v.plate, v.model
       FROM vehicles v
       WHERE v.active = 1
         AND v.owner IS NULL
         AND v.id != ?
         AND NOT EXISTS (
           SELECT 1 FROM reservations r
           WHERE r.vehicle = v.id
             AND r.cancelled = 0
             AND r.start < ?
             AND r.stop > ?
         )
       ORDER BY v.id`
    )
    .all(vehicleId, stopIso, startIso);

  // 2. Nearest free slot where both the vehicle and (if given) the driver are free
  const blockingBookings =
    driverId !== null && driverId !== undefined
      ? db
          .prepare(
            `SELECT id, start, stop, driver, vehicle
             FROM reservations
             WHERE (vehicle = ? OR driver = ?)
               AND cancelled = 0
               AND id != ?
               AND stop > ?
             ORDER BY start ASC`
          )
          .all(vehicleId, driverId, excludeReservationId, startIso)
      : db
          .prepare(
            `SELECT id, start, stop, driver, vehicle
             FROM reservations
             WHERE vehicle = ?
               AND cancelled = 0
               AND id != ?
               AND stop > ?
             ORDER BY start ASC`
          )
          .all(vehicleId, excludeReservationId, startIso);

  let candidateStart = startIso;
  let candidateStop = addMinutesKst(candidateStart, durationMin);
  for (const b of blockingBookings) {
    if (b.start < candidateStop && b.stop > candidateStart) {
      candidateStart = b.stop;
      candidateStop = addMinutesKst(candidateStart, durationMin);
    } else if (b.start >= candidateStop) {
      break;
    }
  }

  const rawConflict =
    db
      .prepare(
        `SELECT r.id, r.start, r.stop, r.driver, r.vehicle,
                u.name AS driver_name, u.dept AS driver_dept,
                v.plate AS vehicle_plate, v.model AS vehicle_model
         FROM reservations r
         JOIN users u ON u.id = r.driver
         JOIN vehicles v ON v.id = r.vehicle
         WHERE r.vehicle = ?
           AND r.cancelled = 0
           AND r.id != ?
           AND r.start < ?
           AND r.stop > ?
         ORDER BY r.start ASC
         LIMIT 1`
      )
      .get(vehicleId, excludeReservationId, stopIso, startIso) || null;

  const conflict = rawConflict
    ? { ...rawConflict, driverName: rawConflict.driver_name }
    : null;

  return {
    conflict,
    nearestSlot: {
      vehicle: vehicleId,
      start: candidateStart,
      stop: candidateStop,
      durationMinutes: durationMin,
    },
    otherVehicles,
  };
}

export function createRouter({ db, providers }) {
  const router = express.Router();

  // ---------------- Users, Org Chart, Projects & Expense Categories (Providers / ERP) ----------------
  router.get('/users', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const rows = providers.org.listUsers(q);
    res.json(rows);
  });

  router.get('/org-chart', async (_req, res, next) => {
    try {
      const tree = await providers.org.getOrgChart();
      res.json(tree);
    } catch (err) {
      next(err);
    }
  });

  router.get('/projects', async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const limit = req.query.limit ? Number(req.query.limit) : 10;
      const rows = await providers.projects.listProjects(q, req.actor?.id || null, limit);
      res.json(rows);
    } catch (err) {
      next(err);
    }
  });

  router.get('/expense-categories', async (_req, res, next) => {
    try {
      const categories = await providers.expenseCategories.list();
      res.json(categories);
    } catch (err) {
      next(err);
    }
  });

  router.post('/erp/sync', async (req, res, next) => {
    try {
      requireAdmin(req.actor);
      const status = await providers.syncFromErp({ force: true });
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  // ---------------- Vehicles (W-04, M-01) ----------------
  router.get('/vehicles', (req, res) => {
    const actor = req.actor;
    const includeInactive = req.query.includeInactive === '1' && actor.role === 'admin';
    const isAdmin = actor.role === 'admin' ? 1 : 0;

    const rows = db
      .prepare(
        `SELECT v.id, v.plate, v.model, v.owner, v.active, v.created_at, v.updated_at,
                u.name AS owner_name,
                (SELECT t.odo2 FROM trips t WHERE t.vehicle = v.id AND t.state = 'done' AND t.odo2 IS NOT NULL ORDER BY t.stop DESC, t.id DESC LIMIT 1) AS last_odo,
                (SELECT COUNT(*) FROM trips t WHERE t.vehicle = v.id AND t.state = 'running') AS is_running
         FROM vehicles v
         LEFT JOIN users u ON u.id = v.owner
         WHERE (? = 1 OR v.active = 1)
           AND (v.owner IS NULL OR v.owner = ? OR ? = 1)
         ORDER BY (v.owner IS NOT NULL), v.id`
      )
      .all(includeInactive ? 1 : 0, actor.id, isAdmin)
      .map((v) => ({
        ...v,
        personal: v.owner !== null,
        is_running: Number(v.is_running) > 0,
      }));

    res.json(rows);
  });

  router.post('/vehicles', (req, res) => {
    const actor = req.actor;
    const body = req.body || {};
    const plate = requireNonEmptyString(body.plate, '차량번호');
    const model = requireNonEmptyString(body.model, '차종');
    const personal = Boolean(body.personal);

    if (!personal) {
      requireAdmin(actor);
    }

    const now = nowKst();
    const owner = personal ? actor.id : null;

    const result = withTransaction(db, () => {
      const info = db
        .prepare('INSERT INTO vehicles(plate, model, owner, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
        .run(plate, model, owner, now, now);
      const vehicleId = Number(info.lastInsertRowid);

      // Auto-register default maintenance rules for new corporate vehicles
      if (!personal) {
        const insRule = db.prepare(
          'INSERT OR IGNORE INTO maintenance_rules(vehicle_id, item_type, item_label, interval_km, alert_before_km, active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
        );
        insRule.run(vehicleId, 'engine_oil', '엔진오일', 10000, 1000, now);
        insRule.run(vehicleId, 'tire', '타이어', 40000, 2000, now);
      }

      return db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
    });

    res.json({ ...result, personal: result.owner !== null });
  });

  router.put('/vehicles/:id', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'vehicle id');
    const body = req.body || {};
    const plate = requireNonEmptyString(body.plate, '차량번호');
    const model = requireNonEmptyString(body.model, '차종');
    const personal = Boolean(body.personal);

    const existing = db.prepare('SELECT * FROM vehicles WHERE id = ? AND active = 1').get(id);
    assertCond(existing, 404, 'NOT_FOUND', '차량을 찾을 수 없습니다.');

    if (existing.owner === null) {
      requireAdmin(actor);
      assertCond(!personal, 422, 'INVALID_CAR', '법인차량을 개인차량으로 변경할 수 없습니다.');
    } else {
      requireOwnerOrAdmin(actor, existing.owner);
    }

    const now = nowKst();
    const updated = withTransaction(db, () => {
      db.prepare('UPDATE vehicles SET plate = ?, model = ?, updated_at = ? WHERE id = ?').run(plate, model, now, id);
      return db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
    });

    res.json({ ...updated, personal: updated.owner !== null });
  });

  router.delete('/vehicles/:id', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'vehicle id');

    const existing = db.prepare('SELECT * FROM vehicles WHERE id = ? AND active = 1').get(id);
    assertCond(existing, 404, 'NOT_FOUND', '차량을 찾을 수 없습니다.');

    if (existing.owner === null) {
      requireAdmin(actor);
    } else {
      requireOwnerOrAdmin(actor, existing.owner);
    }

    const now = nowKst();
    withTransaction(db, () => {
      const busy = db
        .prepare(
          `SELECT 1 FROM reservations WHERE vehicle = ? AND cancelled = 0 AND stop > ?
           UNION
           SELECT 1 FROM trips WHERE vehicle = ? AND state != 'done'`
        )
        .get(id, now, id);
      assertCond(!busy, 409, 'BUSY', '예정된 예약 또는 진행 중인 운행이 있어 차량을 삭제할 수 없습니다.');

      // Soft delete preserves all historical trips
      db.prepare('UPDATE vehicles SET active = 0, updated_at = ? WHERE id = ?').run(now, id);
    });

    res.json({ id, active: 0, archived: true });
  });

  // ---------------- Reservations (M-05, W-03, W-06) ----------------
  router.get('/reservations', (req, res) => {
    const actor = req.actor;
    const isAdmin = actor.role === 'admin' ? 1 : 0;
    const vehicleId = req.query.vehicle ? parsePositiveInt(req.query.vehicle, 'vehicle') : null;
    const driverId = req.query.driver ? parsePositiveInt(req.query.driver, 'driver') : null;
    const includeCancelled = req.query.includeCancelled === '1' || req.query.includeCancelled === 'true';
    const date = typeof req.query.date === 'string' && req.query.date ? parseDateOrThrow(req.query.date, 'date') : null;
    const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : null;
    const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : null;

    const where = ['1 = 1'];
    const params = [actor.id, isAdmin];

    if (vehicleId !== null) {
      where.push('r.vehicle = ?');
      params.push(vehicleId);
    }
    if (driverId !== null) {
      where.push('r.driver = ?');
      params.push(driverId);
    }
    if (!includeCancelled && req.query.includeCancelled !== undefined) {
      where.push('r.cancelled = 0');
    }
    if (date) {
      where.push('substr(r.start, 1, 10) <= ? AND substr(r.stop, 1, 10) >= ?');
      params.push(date, date);
    }
    if (from) {
      where.push('r.stop > ?');
      params.push(from);
    }
    if (to) {
      where.push('r.start < ?');
      params.push(to);
    }

    const rows = db
      .prepare(
        `SELECT r.id, r.vehicle, r.driver, r.start, r.stop, r.cancelled, r.project,
                CASE WHEN r.driver = ? OR ? = 1 THEN r.destination ELSE NULL END AS destination,
                v.plate, v.model,
                u.name AS driver_name, u.dept AS driver_dept,
                p.name AS project_name, p.code AS project_code,
                (SELECT t.id FROM trips t WHERE t.reservation = r.id LIMIT 1) AS trip_id
         FROM reservations r
         JOIN vehicles v ON v.id = r.vehicle
         JOIN users u ON u.id = r.driver
         JOIN projects p ON p.id = r.project
         WHERE ${where.join(' AND ')}
         ORDER BY r.start ASC, r.id ASC`
      )
      .all(...params);

    res.json(rows);
  });

  router.get('/reservations/availability', (req, res) => {
    const date = typeof req.query.date === 'string' && req.query.date
      ? parseDateOrThrow(req.query.date, 'date')
      : nowKst().slice(0, 10);
    const vehicleId = req.query.vehicle ? parsePositiveInt(req.query.vehicle, 'vehicle') : null;
    const startIso = typeof req.query.start === 'string' && req.query.start ? toKstIso(req.query.start, 'start') : null;
    const stopIso = typeof req.query.stop === 'string' && req.query.stop ? toKstIso(req.query.stop, 'stop') : null;

    if (startIso && stopIso) {
      assertCond(startIso < stopIso, 422, 'TIME', '종료 시각은 시작 시각보다 뒤여야 합니다.');
    }

    const corpVehicles = db
      .prepare('SELECT id, plate, model FROM vehicles WHERE active = 1 AND owner IS NULL ORDER BY id')
      .all();

    const dayStart = `${date}T00:00:00+09:00`;
    const dayStop = `${date}T23:59:59+09:00`;
    const bookings = db
      .prepare(
        `SELECT r.id, r.vehicle, r.driver, r.start, r.stop, u.name AS driver_name
         FROM reservations r
         JOIN users u ON u.id = r.driver
         WHERE r.cancelled = 0 AND r.start < ? AND r.stop > ?
         ORDER BY r.start ASC`
      )
      .all(dayStop, dayStart);

    const vehicles = corpVehicles.map((v) => {
      const vBookings = bookings.filter((b) => Number(b.vehicle) === Number(v.id));
      const availableForRequested =
        startIso && stopIso
          ? !vBookings.some((b) => b.start < stopIso && b.stop > startIso)
          : true;
      return {
        ...v,
        available: availableForRequested,
        bookings: vBookings,
      };
    });

    let alternatives = null;
    if (vehicleId && startIso && stopIso) {
      alternatives = findReservationAlternatives(db, vehicleId, startIso, stopIso);
    }

    res.json({
      date,
      requested: startIso && stopIso ? { vehicle: vehicleId, start: startIso, stop: stopIso } : null,
      vehicles,
      alternatives,
    });
  });

  function saveReservation(req, res, reservationId = null) {
    const actor = req.actor;
    const body = req.body || {};

    const vehicleId = parsePositiveInt(body.vehicle, 'vehicle');
    const projectId = parsePositiveInt(body.project, 'project');
    const destination = requireNonEmptyString(body.destination, '목적지');
    const startIso = toKstIso(body.start, 'start');
    const stopIso = toKstIso(body.stop, 'stop');
    assertCond(startIso < stopIso, 422, 'TIME', '종료 시각은 시작 시각보다 뒤여야 합니다.');

    const now = nowKst();

    const saved = withTransaction(db, () => {
      let driverId = actor.id;
      if (reservationId !== null) {
        const existing = db
          .prepare('SELECT * FROM reservations WHERE id = ? AND cancelled = 0')
          .get(reservationId);
        assertCond(existing, 404, 'NOT_FOUND', '예약을 찾을 수 없습니다.');
        requireOwnerOrAdmin(actor, existing.driver);

        const linkedTrip = db.prepare('SELECT id FROM trips WHERE reservation = ?').get(reservationId);
        assertCond(!linkedTrip, 409, 'IN_USE', '이미 운행이 시작된 예약은 변경할 수 없습니다.');
        driverId = existing.driver;
      }

      if (body.driver !== undefined && body.driver !== null) {
        const targetDriver = parsePositiveInt(body.driver, 'driver');
        requireOwnerOrAdmin(actor, targetDriver);
        const userExists = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(targetDriver);
        assertCond(userExists, 404, 'USER_NOT_FOUND', '예약자를 찾을 수 없습니다.');
        driverId = targetDriver;
      }

      const vehicle = db
        .prepare('SELECT id FROM vehicles WHERE id = ? AND active = 1 AND owner IS NULL')
        .get(vehicleId);
      assertCond(vehicle, 404, 'NOT_FOUND', '예약 가능한 법인차량을 찾을 수 없습니다.');

      const project = db.prepare('SELECT id FROM projects WHERE id = ? AND active = 1').get(projectId);
      assertCond(project, 404, 'PROJECT_NOT_FOUND', '프로젝트를 찾을 수 없습니다.');

      const driverOverlap = db.prepare(
        `SELECT r.id, r.start, r.stop, r.driver, r.vehicle,
                u.name AS driver_name, u.dept AS driver_dept,
                v.plate AS vehicle_plate, v.model AS vehicle_model
         FROM reservations r
         JOIN users u ON u.id = r.driver
         JOIN vehicles v ON v.id = r.vehicle
         WHERE r.cancelled = 0 AND r.driver = ?
           AND r.start < ? AND r.stop > ? AND r.id != ?
         ORDER BY r.start ASC
         LIMIT 1`
      ).get(driverId, stopIso, startIso, reservationId ?? -1);
      if (driverOverlap) {
        const alternatives = findReservationAlternatives(
          db,
          vehicleId,
          startIso,
          stopIso,
          reservationId ?? -1,
          driverId
        );
        const conflict = { ...driverOverlap, driverName: driverOverlap.driver_name };
        throw new AppError(409, 'DRIVER_BUSY', '이미 예약한 시간입니다. 다른 시간대를 선택해 주세요.', {
          alternatives: {
            conflict,
            nearestSlot: alternatives.nearestSlot,
            otherVehicles: [],
          },
          conflict,
          alternativeSlot: alternatives.nearestSlot,
          alternativeVehicles: [],
        });
      }

      const overlap = db
        .prepare(
          `SELECT id FROM reservations
           WHERE cancelled = 0
             AND vehicle = ?
             AND start < ?
             AND stop > ?
             AND id != ?
           LIMIT 1`
        )
        .get(vehicleId, stopIso, startIso, reservationId ?? -1);

      if (overlap) {
        const alternatives = findReservationAlternatives(
          db,
          vehicleId,
          startIso,
          stopIso,
          reservationId ?? -1,
          driverId
        );
        throw new AppError(409, 'SLOT_TAKEN', '선택한 시간대에 이미 다른 예약이 있습니다.', {
          alternatives,
          conflict: alternatives.conflict,
          alternativeSlot: alternatives.nearestSlot,
          alternativeVehicles: alternatives.otherVehicles,
        });
      }

      let id = reservationId;
      if (reservationId === null) {
        const info = db
          .prepare(
            `INSERT INTO reservations(vehicle, driver, start, stop, project, destination, cancelled, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
          )
          .run(vehicleId, driverId, startIso, stopIso, projectId, destination, now, now);
        id = Number(info.lastInsertRowid);
      } else {
        db.prepare(
          `UPDATE reservations
           SET vehicle = ?, driver = ?, start = ?, stop = ?, project = ?, destination = ?, updated_at = ?
           WHERE id = ?`
        ).run(vehicleId, driverId, startIso, stopIso, projectId, destination, now, id);
      }

      return db
        .prepare(
          `SELECT r.*, v.plate, v.model, u.name AS driver_name, u.dept AS driver_dept, p.name AS project_name
           FROM reservations r
           JOIN vehicles v ON v.id = r.vehicle
           JOIN users u ON u.id = r.driver
           JOIN projects p ON p.id = r.project
           WHERE r.id = ?`
        )
        .get(id);
    });

    res.json(saved);
  }

  router.post('/reservations', (req, res) => saveReservation(req, res, null));

  router.put('/reservations/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'reservation id');
    saveReservation(req, res, id);
  });

  router.delete('/reservations/:id', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'reservation id');
    const now = nowKst();

    withTransaction(db, () => {
      const existing = db.prepare('SELECT * FROM reservations WHERE id = ? AND cancelled = 0').get(id);
      assertCond(existing, 404, 'NOT_FOUND', '취소할 예약을 찾을 수 없습니다.');
      requireOwnerOrAdmin(actor, existing.driver);

      const linkedTrip = db.prepare('SELECT id FROM trips WHERE reservation = ?').get(id);
      assertCond(!linkedTrip, 409, 'IN_USE', '이미 운행에 연결된 예약은 취소할 수 없습니다.');

      db.prepare('UPDATE reservations SET cancelled = 1, updated_at = ? WHERE id = ?').run(now, id);
    });

    res.json({ id, cancelled: true });
  });

  // ---------------- Trips (M-02, W-02, W-05) ----------------
  router.post('/trips', (req, res) => {
    const actor = req.actor;
    const body = req.body || {};

    const vehicleId = parsePositiveInt(body.vehicle, 'vehicle');
    const projectId = parsePositiveInt(body.project, 'project');
    const origin = requireNonEmptyString(body.origin, '출발지');
    const destination = requireNonEmptyString(body.destination, '목적지');
    const reservationId =
      body.reservation !== undefined && body.reservation !== null
        ? parsePositiveInt(body.reservation, 'reservation')
        : null;

    const now = nowKst();

    const tripId = withTransaction(db, () => {
      const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ? AND active = 1').get(vehicleId);
      assertCond(vehicle, 404, 'NOT_FOUND', '차량을 찾을 수 없습니다.');
      if (vehicle.owner !== null) {
        assertCond(Number(vehicle.owner) === Number(actor.id), 403, 'FORBIDDEN', '본인의 개인차량만 사용할 수 있습니다.');
      }

      const project = db.prepare('SELECT id FROM projects WHERE id = ? AND active = 1').get(projectId);
      assertCond(project, 404, 'PROJECT_NOT_FOUND', '프로젝트를 찾을 수 없습니다.');

      if (reservationId !== null) {
        const r = db
          .prepare('SELECT id FROM reservations WHERE id = ? AND driver = ? AND vehicle = ? AND cancelled = 0')
          .get(reservationId, actor.id, vehicleId);
        assertCond(r, 404, 'RESERVATION_NOT_FOUND', '유효한 예약을 찾을 수 없습니다.');
      }

      const info = db
        .prepare(
          `INSERT INTO trips(driver, vehicle, project, reservation, origin, destination, state, review, flags, details, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'draft', 'pending', '', '{}', 1, ?, ?)`
        )
        .run(actor.id, vehicleId, projectId, reservationId, origin, destination, now, now);

      return Number(info.lastInsertRowid);
    });

    res.json(getTripDetail(db, actor, tripId));
  });

  router.get('/trips', (req, res) => {
    const actor = req.actor;
    const vehicleId = req.query.vehicle ? parsePositiveInt(req.query.vehicle, 'vehicle') : null;
    let driverId = req.query.driver ? parsePositiveInt(req.query.driver, 'driver') : null;
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const from = typeof req.query.from === 'string' && req.query.from.trim() ? parseDateOrThrow(req.query.from.trim(), 'from') : '';
    const to = typeof req.query.to === 'string' && req.query.to.trim() ? parseDateOrThrow(req.query.to.trim(), 'to') : '';
    const kind = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
    const review = typeof req.query.review === 'string' ? req.query.review.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const flaggedOnly = req.query.flagged === '1' || req.query.flagged === 'true';

    if (driverId !== null) {
      requireOwnerOrAdmin(actor, driverId);
    }
    if (actor.role !== 'admin') {
      driverId = actor.id;
    }

    const where = ['1 = 1'];
    const params = [];

    if (driverId !== null) {
      where.push('t.driver = ?');
      params.push(driverId);
    }
    if (vehicleId !== null) {
      where.push('t.vehicle = ?');
      params.push(vehicleId);
    }
    if (month) {
      where.push("substr(coalesce(t.start, t.created_at), 1, length(?)) = ?");
      params.push(month, month);
    }
    if (from) {
      where.push("substr(coalesce(t.start, t.created_at), 1, 10) >= ?");
      params.push(from);
    }
    if (to) {
      where.push("substr(coalesce(t.start, t.created_at), 1, 10) <= ?");
      params.push(to);
    }
    if (kind === 'corporate') {
      where.push('v.owner IS NULL');
    } else if (kind === 'personal') {
      where.push('v.owner IS NOT NULL');
    }
    if (review) {
      where.push('t.review = ?');
      params.push(review);
    }
    if (state) {
      where.push('t.state = ?');
      params.push(state);
    }
    if (flaggedOnly) {
      where.push("t.flags != ''");
    }

    // Order: for admin lists, prioritize flagged/attention & unreviewed first when requested, default newest first
    const orderBy =
      req.query.sort === 'review'
        ? "CASE WHEN t.flags != '' THEN 0 ELSE 1 END, CASE t.review WHEN 'attention' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, t.id DESC"
        : 't.id DESC';

    const rows = db
      .prepare(
        `SELECT t.*,
                v.owner AS personal_owner, v.plate, v.model,
                u.name AS driver_name, u.dept AS driver_dept,
                p.name AS project_name, p.code AS project_code,
                f.liters AS fuel_liters, f.amount AS fuel_amount, f.card AS fuel_card,
                e.rate AS expense_rate, e.extras AS expense_extras, e.total_amount AS expense_total, e.document AS expense_document
         FROM trips t
         JOIN vehicles v ON v.id = t.vehicle
         JOIN users u ON u.id = t.driver
         JOIN projects p ON p.id = t.project
         LEFT JOIN fuel_entries f ON f.trip_id = t.id
         LEFT JOIN expenses e ON e.trip = t.id
         WHERE ${where.join(' AND ')}
         ORDER BY ${orderBy}`
      )
      .all(...params)
      .map((r) => {
        const flagsList = splitFlags(r.flags);
        return {
          ...r,
          is_personal: r.personal_owner !== null,
          details: parseDetails(r.details),
          flags_list: flagsList,
          has_flags: flagsList.length > 0,
          warnings: buildWarnings(r),
        };
      });

    res.json(rows);
  });

  router.get('/trips/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'trip id');
    res.json(getTripDetail(db, req.actor, id));
  });

  router.patch('/trips/:id/details', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'trip id');
    const body = req.body || {};
    const now = nowKst();

    withTransaction(db, () => {
      const t = getTripOrThrow(db, actor, id);
      assertCond(t.state === 'draft' || t.state === 'running', 409, 'STATE', '완료된 운행은 이 경로로 수정할 수 없습니다.');

      const origin = body.origin !== undefined ? requireNonEmptyString(body.origin, '출발지') : t.origin;
      const destination = body.destination !== undefined ? requireNonEmptyString(body.destination, '목적지') : t.destination;
      let projectId = t.project;
      if (body.project !== undefined) {
        projectId = parsePositiveInt(body.project, 'project');
        const p = db.prepare('SELECT id FROM projects WHERE id = ? AND active = 1').get(projectId);
        assertCond(p, 404, 'PROJECT_NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
      }

      db.prepare(
        'UPDATE trips SET origin = ?, destination = ?, project = ?, version = version + 1, updated_at = ? WHERE id = ?'
      ).run(origin, destination, projectId, now, id);
    });

    res.json(getTripDetail(db, actor, id));
  });

  router.post('/trips/:id/start', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'trip id');
    const body = req.body || {};
    const startIso = toKstIso(body.at, 'at');
    const odo = parseOdo(body.odo, 'odo');
    const manualConfirmed = Boolean(body.manualConfirmed || body.acknowledge);
    const now = nowKst();

    withTransaction(db, () => {
      const t = getTripOrThrow(db, actor, id);
      assertCond(t.state === 'draft', 409, 'STATE', '초안 상태의 운행만 시작할 수 있습니다.');

      const startPhoto = getLatestActivePhoto(db, id, 'start');
      assertCond(startPhoto, 422, 'PHOTO_REQUIRED', '출발 계기판 사진을 먼저 등록해 주세요.');

      if (
        startPhoto.first_odo !== null &&
        startPhoto.confidence !== null &&
        Number(startPhoto.confidence) < 0.8 &&
        !manualConfirmed
      ) {
        throw new AppError(
          422,
          'LOW_CONFIDENCE_ACK_REQUIRED',
          'AI 인식 신뢰도가 낮습니다. 계기판을 재촬영하거나 누적거리를 직접 입력·확인해 주세요.',
          { confidence: Number(startPhoto.confidence), first_odo: Number(startPhoto.first_odo) }
        );
      }

      const busyVehicle = db
        .prepare("SELECT id FROM trips WHERE vehicle = ? AND state = 'running' AND id != ?")
        .get(t.vehicle, id);
      assertCond(!busyVehicle, 409, 'VEHICLE_BUSY', '해당 차량은 이미 운행 중입니다.');

      const busyDriver = db
        .prepare("SELECT id FROM trips WHERE driver = ? AND state = 'running' AND id != ?")
        .get(t.driver, id);
      assertCond(!busyDriver, 409, 'DRIVER_BUSY', '이미 진행 중인 운행이 있습니다.');

      const prevArrival = !t.is_personal ? getPreviousArrivalOdo(db, t.vehicle, id) : null;
      const initialFlags = [];
      if (prevArrival !== null && prevArrival !== odo) {
        initialFlags.push('CONTINUITY_MISMATCH');
      }

      db.prepare(
        `UPDATE trips
         SET start = ?, odo1 = ?, prev_arrival_odo = ?, flags = ?, state = 'running', version = version + 1, updated_at = ?
         WHERE id = ?`
      ).run(startIso, odo, prevArrival, initialFlags.join(','), now, id);
    });

    res.json(getTripDetail(db, actor, id));
  });

  router.post('/trips/:id/finish', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'trip id');
    const body = req.body || {};
    const stopIso = toKstIso(body.at, 'at');
    const odo2 = parseOdo(body.odo, 'odo');
    const acknowledge = Boolean(body.acknowledge);
    const manualConfirmed = Boolean(body.manualConfirmed || body.acknowledge);
    const rawIssue = body.issueReport ?? body.issue_report ?? '';
    const issueReport = typeof rawIssue === 'string' ? rawIssue.trim().slice(0, 1000) : '';
    const now = nowKst();

    withTransaction(db, () => {
      const t = getTripOrThrow(db, actor, id);
      assertCond(t.state === 'running', 409, 'STATE', '운행 중인 기록만 종료할 수 있습니다.');

      // Validate distance via shared starter rule after time check
      if (t.start > stopIso) {
        throw new AppError(422, 'REVERSED', '도착 시각이 출발 시각보다 빠를 수 없습니다.', {
          field: 'stop',
          start: t.start,
          stop: stopIso,
        });
      }
      try {
        km(t.odo1, odo2);
      } catch {
        throw new AppError(422, 'REVERSED', '도착 누적거리가 출발 누적거리보다 작을 수 없습니다.', {
          field: 'odo2',
          odo1: t.odo1,
          odo2,
        });
      }

      const tripWithIssue = { ...t, issue_report: issueReport || t.issue_report || '' };
      const { flags, endPhoto } = validateTripCompletion(db, tripWithIssue, t.start, stopIso, t.odo1, odo2);
      if (
        endPhoto.first_odo !== null &&
        endPhoto.confidence !== null &&
        Number(endPhoto.confidence) < 0.8 &&
        !manualConfirmed
      ) {
        throw new AppError(
          422,
          'LOW_CONFIDENCE_ACK_REQUIRED',
          'AI 인식 신뢰도가 낮습니다. 계기판을 재촬영하거나 누적거리를 직접 입력·확인해 주세요.',
          { confidence: Number(endPhoto.confidence), first_odo: Number(endPhoto.first_odo), flags }
        );
      }
      const needsAck = flags.includes('ZERO') || flags.includes('SAME_PHOTO');
      if (needsAck && !acknowledge) {
        throw new AppError(422, 'ACK_REQUIRED', '0 km 운행 또는 동일 사진이 감지되었습니다. 확인 후 다시 제출해 주세요.', {
          flags,
        });
      }

      const destination =
        typeof body.destination === 'string' && body.destination.trim()
          ? body.destination.trim()
          : t.destination;

      db.prepare(
        `UPDATE trips
         SET stop = ?, odo2 = ?, destination = ?, issue_report = ?, flags = ?, state = 'done', version = version + 1, updated_at = ?
         WHERE id = ?`
      ).run(stopIso, odo2, destination, tripWithIssue.issue_report, flags.join(','), now, id);
    });

    res.json(getTripDetail(db, actor, id));
  });

  // ---------------- Admin Review & Audit (W-05) ----------------
  router.patch('/trips/:id/review', (req, res) => {
    const actor = req.actor;
    requireAdmin(actor);
    const id = parsePositiveInt(req.params.id, 'trip id');
    const body = req.body || {};

    const version = parsePositiveInt(body.version, 'version');
    const reviewStatus = body.review;
    assertCond(
      ['checked', 'attention', 'pending'].includes(reviewStatus),
      422,
      'INVALID_REVIEW',
      'review 상태는 checked, attention, pending 중 하나여야 합니다.'
    );
    const reason = requireNonEmptyString(body.reason, '변경 사유');
    const now = nowKst();

    withTransaction(db, () => {
      const priorTrip = getTripOrThrow(db, actor, id);
      assertCond(
        priorTrip.state === 'done' && Number(priorTrip.version) === version,
        409,
        'STALE',
        '다른 사용자가 이미 수정했거나 완료되지 않은 운행입니다. 새로고침 후 다시 시도하세요.'
      );

      const newStart = body.start !== undefined && body.start !== null ? toKstIso(body.start, 'start') : priorTrip.start;
      const newStop = body.stop !== undefined && body.stop !== null ? toKstIso(body.stop, 'stop') : priorTrip.stop;
      assertCond(
        newStart.slice(0, 7) === priorTrip.start.slice(0, 7),
        422,
        'MONTH_CHANGE',
        '정산 월이 변경되도록 출발 월을 수정할 수 없습니다.'
      );

      const newOdo1 = body.odo1 !== undefined && body.odo1 !== null ? parseOdo(body.odo1, 'odo1') : priorTrip.odo1;
      const newOdo2 = body.odo2 !== undefined && body.odo2 !== null ? parseOdo(body.odo2, 'odo2') : priorTrip.odo2;
      const newDestination =
        typeof body.destination === 'string' && body.destination.trim()
          ? body.destination.trim()
          : priorTrip.destination;

      const { flags } = validateTripCompletion(db, priorTrip, newStart, newStop, newOdo1, newOdo2);

      db.prepare(
        `UPDATE trips
         SET start = ?, stop = ?, odo1 = ?, odo2 = ?, destination = ?, review = ?, flags = ?, version = version + 1, updated_at = ?
         WHERE id = ?`
      ).run(newStart, newStop, newOdo1, newOdo2, newDestination, reviewStatus, flags.join(','), now, id);

      const updatedTrip = getTripOrThrow(db, actor, id);

      // Update personal expense fuel/total snapshot if distance changed after expense creation
      const exp = db.prepare('SELECT * FROM expenses WHERE trip = ?').get(id);
      if (exp) {
        const fuelAmount = Number(exp.rate) * Number(updatedTrip.km);
        const totalAmount = fuelAmount + Number(exp.extras);
        db.prepare('UPDATE expenses SET fuel_amount = ?, total_amount = ?, updated_at = ? WHERE trip = ?').run(
          fuelAmount,
          totalAmount,
          now,
          id
        );
      }

      db.prepare(
        `INSERT INTO audit_logs(trip, entity_type, entity_id, action, actor, prior, new, reason, ts)
         VALUES (?, 'trip', ?, 'review', ?, ?, ?, ?, ?)`
      ).run(id, id, actor.id, JSON.stringify(priorTrip), JSON.stringify(updatedTrip), reason, now);
    });

    res.json(getTripDetail(db, actor, id));
  });

  router.post('/reviews/batch', (req, res) => {
    const actor = req.actor;
    requireAdmin(actor);
    const body = req.body || {};
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : '이상 없음 일괄 확인';
    const requestedIds = Array.isArray(body.tripIds) ? body.tripIds.map((x) => parsePositiveInt(x, 'tripId')) : null;
    const now = nowKst();

    const summary = withTransaction(db, () => {
      let candidates;
      if (requestedIds && requestedIds.length > 0) {
        const placeholders = requestedIds.map(() => '?').join(',');
        candidates = db.prepare(`SELECT * FROM trips WHERE id IN (${placeholders})`).all(...requestedIds);
      } else {
        candidates = db
          .prepare("SELECT * FROM trips WHERE state = 'done' AND review = 'pending' AND flags = ''")
          .all();
      }

      const confirmed = [];
      const skipped = [];

      for (const row of candidates) {
        if (row.state !== 'done') {
          skipped.push({ id: row.id, reason: 'NOT_DONE' });
          continue;
        }
        if (row.flags && row.flags.trim() !== '') {
          skipped.push({ id: row.id, reason: 'HAS_FLAGS', flags: splitFlags(row.flags) });
          continue;
        }
        if (row.review === 'checked') {
          skipped.push({ id: row.id, reason: 'ALREADY_CHECKED' });
          continue;
        }

        const prior = getTripOrThrow(db, actor, row.id);
        db.prepare("UPDATE trips SET review = 'checked', version = version + 1, updated_at = ? WHERE id = ?").run(
          now,
          row.id
        );
        const updated = getTripOrThrow(db, actor, row.id);
        db.prepare(
          `INSERT INTO audit_logs(trip, entity_type, entity_id, action, actor, prior, new, reason, ts)
           VALUES (?, 'trip', ?, 'batch_review', ?, ?, ?, ?, ?)`
        ).run(row.id, row.id, actor.id, JSON.stringify(prior), JSON.stringify(updated), reason, now);
        confirmed.push(row.id);
      }

      return { confirmed, skipped, count: confirmed.length };
    });

    res.json(summary);
  });

  return router;
}
