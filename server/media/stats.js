import { requireAdmin } from '../middleware/auth.js';
import { AppError } from '../utils/errors.js';
import { parseDateOrThrow, parseMonthOrThrow } from '../utils/time.js';

export function registerStatsRoutes(router, { db }) {
  router.get('/stats', (req, res) => {
    requireAdmin(req.actor);

    const month = typeof req.query.month === 'string' && req.query.month.trim() ? parseMonthOrThrow(req.query.month.trim()) : null;
    const from = typeof req.query.from === 'string' && req.query.from.trim() ? parseDateOrThrow(req.query.from.trim(), 'from') : null;
    const to = typeof req.query.to === 'string' && req.query.to.trim() ? parseDateOrThrow(req.query.to.trim(), 'to') : null;
    const vehicleId = req.query.vehicle ? Number(req.query.vehicle) : null;

    if (vehicleId !== null && (!Number.isSafeInteger(vehicleId) || vehicleId <= 0)) {
      throw new AppError(400, 'INVALID_ID', '유효하지 않은 차량 ID입니다.');
    }

    const where = ["t.state = 'done'", 'v.owner IS NULL'];
    const params = [];

    if (month) {
      where.push('substr(t.start, 1, 7) = ?');
      params.push(month);
    }
    if (from) {
      where.push('substr(t.start, 1, 10) >= ?');
      params.push(from);
    }
    if (to) {
      where.push('substr(t.start, 1, 10) <= ?');
      params.push(to);
    }
    if (vehicleId !== null) {
      where.push('t.vehicle = ?');
      params.push(vehicleId);
    }

    const trips = db
      .prepare(
        `SELECT t.id, t.vehicle, t.driver, t.start, t.stop, t.km, t.destination,
                v.plate, v.model,
                u.name AS driver_name, u.dept AS driver_dept,
                f.liters AS fuel_liters, f.amount AS fuel_amount, f.card AS fuel_card,
                f.receipt_photo_id
         FROM trips t
         JOIN vehicles v ON v.id = t.vehicle
         JOIN users u ON u.id = t.driver
         LEFT JOIN fuel_entries f ON f.trip_id = t.id
         WHERE ${where.join(' AND ')}
         ORDER BY t.start DESC, t.id DESC`
      )
      .all(...params);

    const vehicleMap = new Map();
    const userMap = new Map();
    const totals = {
      trip_count: 0,
      total_km: 0,
      fuel_liters: 0,
      fuel_amount: 0,
      corporate_card_amount: 0,
      corporate_card_liters: 0,
      corporate_card_count: 0,
      personal_card_amount: 0,
      personal_card_liters: 0,
      personal_card_count: 0,
    };

    for (const row of trips) {
      const dist = Number(row.km || 0);
      const liters = Number(row.fuel_liters || 0);
      const fuelAmt = Number(row.fuel_amount || 0);

      totals.trip_count += 1;
      totals.total_km += dist;
      totals.fuel_liters = Number((totals.fuel_liters + liters).toFixed(2));
      totals.fuel_amount += fuelAmt;

      if (row.fuel_card === 'corporate') {
        totals.corporate_card_amount += fuelAmt;
        totals.corporate_card_liters = Number((totals.corporate_card_liters + liters).toFixed(2));
        totals.corporate_card_count += 1;
      } else if (row.fuel_card === 'personal') {
        totals.personal_card_amount += fuelAmt;
        totals.personal_card_liters = Number((totals.personal_card_liters + liters).toFixed(2));
        totals.personal_card_count += 1;
      }

      if (!vehicleMap.has(row.vehicle)) {
        vehicleMap.set(row.vehicle, {
          vehicle_id: row.vehicle,
          plate: row.plate,
          model: row.model,
          trip_count: 0,
          total_km: 0,
          first_used: row.start,
          last_used: row.stop,
          users: new Map(),
          fuel_liters: 0,
          fuel_amount: 0,
          card_split: {
            corporate: { count: 0, liters: 0, amount: 0 },
            personal: { count: 0, liters: 0, amount: 0 },
          },
          fuel_records: [],
        });
      }

      const vEntry = vehicleMap.get(row.vehicle);
      vEntry.trip_count += 1;
      vEntry.total_km += dist;
      if (row.start && (!vEntry.first_used || row.start < vEntry.first_used)) vEntry.first_used = row.start;
      if (row.stop && (!vEntry.last_used || row.stop > vEntry.last_used)) vEntry.last_used = row.stop;

      if (!vEntry.users.has(row.driver)) {
        vEntry.users.set(row.driver, {
          driver_id: row.driver,
          name: row.driver_name,
          dept: row.driver_dept,
          trip_count: 0,
          total_km: 0,
        });
      }
      const vu = vEntry.users.get(row.driver);
      vu.trip_count += 1;
      vu.total_km += dist;

      if (row.fuel_card) {
        vEntry.fuel_liters = Number((vEntry.fuel_liters + liters).toFixed(2));
        vEntry.fuel_amount += fuelAmt;
        const cardBucket = vEntry.card_split[row.fuel_card];
        if (cardBucket) {
          cardBucket.count += 1;
          cardBucket.liters = Number((cardBucket.liters + liters).toFixed(2));
          cardBucket.amount += fuelAmt;
        }
        vEntry.fuel_records.push({
          trip_id: row.id,
          date: row.start ? row.start.slice(0, 10) : null,
          driver_id: row.driver,
          driver_name: row.driver_name,
          liters,
          amount: fuelAmt,
          card: row.fuel_card,
          receipt_photo_id: row.receipt_photo_id,
        });
      }

      if (!userMap.has(row.driver)) {
        userMap.set(row.driver, {
          driver_id: row.driver,
          name: row.driver_name,
          dept: row.driver_dept,
          trip_count: 0,
          total_km: 0,
          fuel_amount: 0,
        });
      }
      const uEntry = userMap.get(row.driver);
      uEntry.trip_count += 1;
      uEntry.total_km += dist;
      uEntry.fuel_amount += fuelAmt;
    }

    const byVehicle = [...vehicleMap.values()].map((v) => ({
      ...v,
      users: [...v.users.values()].sort((a, b) => b.total_km - a.total_km),
    }));

    const byUser = [...userMap.values()].sort((a, b) => b.total_km - a.total_km);

    res.json({
      filter: { month, from, to, vehicle: vehicleId },
      totals,
      by_vehicle: byVehicle,
      by_user: byUser,
    });
  });
}
