import { withTransaction } from '../db.js';
import { requireAdmin } from '../middleware/auth.js';
import { AppError, assertCond } from '../utils/errors.js';
import { nowKst, parseDateOrThrow } from '../utils/time.js';

function getVehicleCurrentOdo(db, vehicleId) {
  const tripOdo = db
    .prepare(
      `SELECT MAX(odo2) AS max_odo
       FROM trips
       WHERE vehicle = ? AND state = 'done' AND odo2 IS NOT NULL`
    )
    .get(vehicleId)?.max_odo;

  const maintOdo = db
    .prepare(
      `SELECT MAX(odo_at_service) AS max_odo
       FROM maintenance_records
       WHERE vehicle_id = ?`
    )
    .get(vehicleId)?.max_odo;

  const vals = [tripOdo, maintOdo].filter((v) => v !== null && v !== undefined).map(Number);
  return vals.length > 0 ? Math.max(...vals) : 0;
}

function getCumulativeDistanceSince(db, vehicleId, lastServiceRecord) {
  const currentOdo = getVehicleCurrentOdo(db, vehicleId);
  if (lastServiceRecord) {
    // Primary: odometer difference since service; fallback: sum of km of done trips after service_date
    const odoDiff = Math.max(0, currentOdo - Number(lastServiceRecord.odo_at_service));
    const tripSum = Number(
      db
        .prepare(
          `SELECT coalesce(SUM(km), 0) AS total_km
           FROM trips
           WHERE vehicle = ? AND state = 'done' AND substr(stop, 1, 10) > ?`
        )
        .get(vehicleId, lastServiceRecord.service_date)?.total_km || 0
    );
    return {
      currentOdo,
      sinceLastKm: odoDiff > 0 ? odoDiff : tripSum,
      baseOdo: Number(lastServiceRecord.odo_at_service),
    };
  }

  const tripSum = Number(
    db
      .prepare("SELECT coalesce(SUM(km), 0) AS total_km FROM trips WHERE vehicle = ? AND state = 'done'")
      .get(vehicleId)?.total_km || 0
  );
  return {
    currentOdo,
    sinceLastKm: tripSum > 0 ? tripSum : currentOdo,
    baseOdo: 0,
  };
}

export function buildMaintenanceOverview(db, vehicleIdFilter = null) {
  const vehicles = vehicleIdFilter
    ? db.prepare('SELECT id, plate, model FROM vehicles WHERE active = 1 AND owner IS NULL AND id = ?').all(vehicleIdFilter)
    : db.prepare('SELECT id, plate, model FROM vehicles WHERE active = 1 AND owner IS NULL ORDER BY id').all();

  const alerts = [];
  const items = [];

  for (const v of vehicles) {
    const rules = db
      .prepare('SELECT * FROM maintenance_rules WHERE vehicle_id = ? AND active = 1 ORDER BY id')
      .all(v.id);

    const records = db
      .prepare(
        `SELECT * FROM maintenance_records
         WHERE vehicle_id = ?
         ORDER BY service_date DESC, id DESC`
      )
      .all(v.id);

    const currentOdo = getVehicleCurrentOdo(db, v.id);

    const ruleStatuses = rules.map((rule) => {
      const lastRecord = records.find((r) => r.item_type === rule.item_type) || null;
      const calc = getCumulativeDistanceSince(db, v.id, lastRecord);
      const nextDueOdo = calc.baseOdo + Number(rule.interval_km);
      const remainingKm = Number(rule.interval_km) - calc.sinceLastKm;

      let status = 'ok';
      if (remainingKm <= 0) {
        status = 'overdue';
      } else if (remainingKm <= Number(rule.alert_before_km)) {
        status = 'due_soon';
      }

      const entry = {
        vehicle_id: v.id,
        plate: v.plate,
        model: v.model,
        item_type: rule.item_type,
        item_label: rule.item_label,
        interval_km: Number(rule.interval_km),
        alert_before_km: Number(rule.alert_before_km),
        current_odo: calc.currentOdo,
        last_service_date: lastRecord ? lastRecord.service_date : null,
        last_service_odo: lastRecord ? Number(lastRecord.odo_at_service) : null,
        since_last_km: calc.sinceLastKm,
        next_due_odo: nextDueOdo,
        remaining_km: remainingKm,
        progress_pct: Math.min(100, Math.round((calc.sinceLastKm / Number(rule.interval_km)) * 1000) / 10),
        status,
      };

      if (status === 'overdue' || status === 'due_soon') {
        alerts.push({
          ...entry,
          message:
            status === 'overdue'
              ? `${v.model}(${v.plate}) ${rule.item_label} 교체 주기를 ${Math.abs(remainingKm)} km 초과했습니다.`
              : `${v.model}(${v.plate}) ${rule.item_label} 교체까지 ${remainingKm} km 남았습니다.`,
        });
      }

      return entry;
    });

    items.push({
      vehicle_id: v.id,
      plate: v.plate,
      model: v.model,
      current_odo: currentOdo,
      statuses: ruleStatuses,
      records,
    });
  }

  return { vehicles: items, alerts };
}

function formatMaintenanceRecord(r) {
  return {
    ...r,
    // T2 Desktop compatibility aliases
    vehicle: Number(r.vehicle_id),
    date: r.service_date,
    item: r.item_label,
    odo: Number(r.odo_at_service),
    interval: Number(r.interval_km),
    notice: Number(r.alert_before_km),
  };
}

export function registerMaintenanceRoutes(router, { db }) {
  // Returns flat array of maintenance records (compatible with T2 Desktop Maintenance.jsx)
  // Pass ?format=overview or call GET /maintenance/overview for nested vehicle/alert summary.
  router.get('/maintenance', (req, res) => {
    const vehicleId = req.query.vehicle ? Number(req.query.vehicle) : null;
    if (vehicleId !== null && (!Number.isSafeInteger(vehicleId) || vehicleId <= 0)) {
      throw new AppError(400, 'INVALID_ID', '유효하지 않은 차량 ID입니다.');
    }
    if (req.query.format === 'overview') {
      return res.json(buildMaintenanceOverview(db, vehicleId));
    }
    const rows = vehicleId
      ? db
          .prepare('SELECT * FROM maintenance_records WHERE vehicle_id = ? ORDER BY service_date DESC, id DESC')
          .all(vehicleId)
      : db.prepare('SELECT * FROM maintenance_records ORDER BY service_date DESC, id DESC').all();
    return res.json(rows.map(formatMaintenanceRecord));
  });

  router.get('/maintenance/overview', (req, res) => {
    const vehicleId = req.query.vehicle ? Number(req.query.vehicle) : null;
    if (vehicleId !== null && (!Number.isSafeInteger(vehicleId) || vehicleId <= 0)) {
      throw new AppError(400, 'INVALID_ID', '유효하지 않은 차량 ID입니다.');
    }
    res.json(buildMaintenanceOverview(db, vehicleId));
  });

  router.get('/maintenance/alerts', (req, res) => {
    const vehicleId = req.query.vehicle ? Number(req.query.vehicle) : null;
    const overview = buildMaintenanceOverview(db, vehicleId);
    res.json({ alerts: overview.alerts, count: overview.alerts.length });
  });

  router.post('/maintenance', (req, res) => {
    const actor = req.actor;
    requireAdmin(actor);
    const body = req.body || {};

    const vehicleId = Number(body.vehicle_id ?? body.vehicle);
    assertCond(Number.isSafeInteger(vehicleId) && vehicleId > 0, 422, 'INVALID_VEHICLE', '유효한 법인차량을 선택하세요.');
    const vehicle = db.prepare('SELECT id FROM vehicles WHERE id = ? AND owner IS NULL').get(vehicleId);
    assertCond(vehicle, 404, 'NOT_FOUND', '법인차량을 찾을 수 없습니다.');

    const rawLabel = typeof body.item_label === 'string' && body.item_label.trim()
      ? body.item_label.trim()
      : typeof body.item === 'string' && body.item.trim()
        ? body.item.trim()
        : '';
    const itemType =
      typeof body.item_type === 'string' && body.item_type.trim()
        ? body.item_type.trim()
        : rawLabel === '타이어'
          ? 'tire'
          : rawLabel === '엔진오일'
            ? 'engine_oil'
            : rawLabel || 'engine_oil';
    const itemLabel =
      rawLabel ||
      (itemType === 'tire' ? '타이어' : itemType === 'engine_oil' ? '엔진오일' : itemType);

    const serviceDate = parseDateOrThrow(body.service_date || body.date || nowKst().slice(0, 10), 'service_date');
    const rawOdo = body.odo_at_service ?? body.odo;
    const odoAtService =
      rawOdo !== undefined && rawOdo !== null ? Number(rawOdo) : getVehicleCurrentOdo(db, vehicleId);
    assertCond(Number.isSafeInteger(odoAtService) && odoAtService >= 0, 422, 'ODO_INVALID', '정비 시점 누적거리가 올바르지 않습니다.');

    const cost = body.cost !== undefined ? Number(body.cost) : 0;
    assertCond(Number.isSafeInteger(cost) && cost >= 0, 422, 'INVALID_AMOUNT', '정비 비용이 올바르지 않습니다.');

    const rawInterval = body.interval_km ?? body.interval;
    const intervalKm = rawInterval !== undefined ? Number(rawInterval) : itemType === 'tire' ? 40000 : 10000;
    assertCond(Number.isSafeInteger(intervalKm) && intervalKm > 0, 422, 'INVALID_INTERVAL', '교환 주기는 1 km 이상이어야 합니다.');

    const rawNotice = body.alert_before_km ?? body.notice;
    const alertBeforeKm = rawNotice !== undefined ? Number(rawNotice) : 1000;
    assertCond(Number.isSafeInteger(alertBeforeKm) && alertBeforeKm >= 0, 422, 'INVALID_INTERVAL', '사전 알림 거리가 올바르지 않습니다.');

    const memo = typeof body.memo === 'string' ? body.memo.trim() : '';
    const now = nowKst();

    const record = withTransaction(db, () => {
      const info = db
        .prepare(
          `INSERT INTO maintenance_records
             (vehicle_id, item_type, item_label, service_date, odo_at_service, cost, interval_km, alert_before_km, memo, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(vehicleId, itemType, itemLabel, serviceDate, odoAtService, cost, intervalKm, alertBeforeKm, memo, actor.id, now);

      db.prepare(
        `INSERT INTO maintenance_rules(vehicle_id, item_type, item_label, interval_km, alert_before_km, active, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(vehicle_id, item_type) DO UPDATE SET
           item_label = excluded.item_label,
           interval_km = excluded.interval_km,
           alert_before_km = excluded.alert_before_km,
           active = 1,
           updated_at = excluded.updated_at`
      ).run(vehicleId, itemType, itemLabel, intervalKm, alertBeforeKm, now);

      return db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(info.lastInsertRowid);
    });

    const formatted = formatMaintenanceRecord(record);
    const overview = buildMaintenanceOverview(db, vehicleId);
    res.json({ ...formatted, record: formatted, status: overview.vehicles[0] || null });
  });

  router.put('/maintenance/rules', (req, res) => {
    const actor = req.actor;
    requireAdmin(actor);
    const body = req.body || {};

    const vehicleId = Number(body.vehicle_id ?? body.vehicle);
    assertCond(Number.isSafeInteger(vehicleId) && vehicleId > 0, 422, 'INVALID_VEHICLE', '유효한 법인차량을 선택하세요.');
    const vehicle = db.prepare('SELECT id FROM vehicles WHERE id = ? AND owner IS NULL').get(vehicleId);
    assertCond(vehicle, 404, 'NOT_FOUND', '법인차량을 찾을 수 없습니다.');

    const itemType = typeof body.item_type === 'string' && body.item_type.trim() ? body.item_type.trim() : 'engine_oil';
    const itemLabel = typeof body.item_label === 'string' && body.item_label.trim() ? body.item_label.trim() : itemType;
    const intervalKm = Number(body.interval_km);
    const alertBeforeKm = Number(body.alert_before_km ?? 1000);
    assertCond(Number.isSafeInteger(intervalKm) && intervalKm > 0, 422, 'INVALID_INTERVAL', '교환 주기는 1 km 이상이어야 합니다.');
    assertCond(Number.isSafeInteger(alertBeforeKm) && alertBeforeKm >= 0, 422, 'INVALID_INTERVAL', '사전 알림 거리가 올바르지 않습니다.');

    const now = nowKst();
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO maintenance_rules(vehicle_id, item_type, item_label, interval_km, alert_before_km, active, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(vehicle_id, item_type) DO UPDATE SET
           item_label = excluded.item_label,
           interval_km = excluded.interval_km,
           alert_before_km = excluded.alert_before_km,
           active = 1,
           updated_at = excluded.updated_at`
      ).run(vehicleId, itemType, itemLabel, intervalKm, alertBeforeKm, now);
    });

    res.json(buildMaintenanceOverview(db, vehicleId));
  });
}
