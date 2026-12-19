import { Router } from 'express';
import { all, get, run } from '../db.js';
import {
  EXPENSE_ACCOUNTS,
  EXPENSE_COMPANIES,
  EXPENSE_TRIP_TYPES,
  normalizeAccount,
  normalizeTripType,
  toKstParts,
} from '../excel.js';

const router = Router();

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const EMPLOYEE_TRIP_SELECT = `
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

function parseNonNegativeInt(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value === 'boolean') return NaN;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return NaN;
  return num;
}

function getFuelRatePerKm() {
  const row = get("SELECT value FROM settings WHERE key = 'fuel_rate_per_km'");
  const parsed = row ? Number(row.value) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 190;
}

function enrichPersonalTrip(row, rate) {
  const distanceKm = Number(row.distance_km) || 0;
  const fuelAmount = distanceKm * rate;
  const toll = Number(row.toll) || 0;
  const parking = Number(row.parking) || 0;
  const perDiem = Number(row.per_diem) || 0;
  const holiday = Number(row.holiday) || 0;
  const etcAmount = Number(row.etc_amount) || 0;
  const rowTotal = fuelAmount + toll + parking + perDiem + holiday + etcAmount;

  return {
    ...row,
    fuel_amount: fuelAmount,
    row_total: rowTotal,
  };
}

// GET /api/employee/trips?actor_id=&month=YYYY-MM
router.get('/trips', (req, res) => {
  const actorId = parsePositiveInt(req.query.actor_id);
  if (actorId === null || Number.isNaN(actorId)) {
    return res.status(400).json({ error: '사용자 ID(actor_id)가 올바르지 않습니다.' });
  }

  const user = get('SELECT id, name, department FROM users WHERE id = ?', actorId);
  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  let month = null;
  if (req.query.month !== undefined && req.query.month !== '') {
    const rawMonth = String(req.query.month).trim();
    if (!MONTH_RE.test(rawMonth)) {
      return res.status(400).json({ error: '조회 월(month)은 YYYY-MM 형식이어야 합니다.' });
    }
    month = rawMonth;
  }

  const rate = getFuelRatePerKm();
  const rows = all(
    `${EMPLOYEE_TRIP_SELECT}
     WHERE t.user_id = ?
       AND v.kind = 'personal'
       AND t.arrive_final_km IS NOT NULL
       AND t.arrive_at IS NOT NULL`,
    actorId,
  );

  const filtered = rows
    .filter((row) => {
      if (!month) return true;
      const departKst = toKstParts(row.depart_at);
      return Boolean(departKst && departKst.monthStr === month);
    })
    .sort((a, b) => {
      const ta = Date.parse(a.depart_at || a.created_at || '') || 0;
      const tb = Date.parse(b.depart_at || b.created_at || '') || 0;
      if (ta !== tb) return ta - tb;
      return a.id - b.id;
    });

  const trips = filtered.map((row) => enrichPersonalTrip(row, rate));

  const totals = trips.reduce(
    (acc, t) => {
      acc.distance_km += Number(t.distance_km) || 0;
      acc.fuel_amount += t.fuel_amount;
      acc.toll += Number(t.toll) || 0;
      acc.parking += Number(t.parking) || 0;
      acc.per_diem += Number(t.per_diem) || 0;
      acc.holiday += Number(t.holiday) || 0;
      acc.etc_amount += Number(t.etc_amount) || 0;
      acc.total += t.row_total;
      return acc;
    },
    {
      distance_km: 0,
      fuel_amount: 0,
      toll: 0,
      parking: 0,
      per_diem: 0,
      holiday: 0,
      etc_amount: 0,
      total: 0,
    },
  );

  return res.json({
    actor_id: actorId,
    month,
    fuel_rate_per_km: rate,
    trips,
    totals,
    options: {
      accounts: EXPENSE_ACCOUNTS,
      trip_types: EXPENSE_TRIP_TYPES,
      companies: EXPENSE_COMPANIES,
    },
  });
});

// PUT /api/employee/trips/:id
router.put('/trips/:id', (req, res) => {
  const tripId = parsePositiveInt(req.params.id);
  if (tripId === null || Number.isNaN(tripId)) {
    return res.status(400).json({ error: '운행 ID가 올바르지 않습니다.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const actorId = parsePositiveInt(body.actor_id);
  if (actorId === null || Number.isNaN(actorId)) {
    return res.status(400).json({ error: '사용자 ID(actor_id)가 필요합니다.' });
  }

  const trip = get(`${EMPLOYEE_TRIP_SELECT} WHERE t.id = ?`, tripId);
  if (!trip) {
    return res.status(404).json({ error: '운행 기록을 찾을 수 없습니다.' });
  }

  if (trip.user_id !== actorId) {
    return res.status(403).json({ error: '본인의 개인차량 운행 기록만 수정할 수 있습니다.' });
  }

  if (trip.vehicle_kind !== 'personal') {
    return res.status(403).json({ error: '개인차량 운행 기록만 수정할 수 있습니다.' });
  }

  let account = trip.account;
  if (Object.hasOwn(body, 'account')) {
    const normalized = normalizeAccount(body.account);
    if (normalized === undefined) {
      return res.status(400).json({ error: '계정과목 값이 양식 목록에 없습니다.' });
    }
    account = normalized;
  }

  let tripType = trip.trip_type;
  if (Object.hasOwn(body, 'trip_type')) {
    const normalized = normalizeTripType(body.trip_type);
    if (normalized === undefined) {
      return res.status(400).json({ error: '외근/출장 구분 값이 올바르지 않습니다.' });
    }
    tripType = normalized;
  }

  let company = trip.company;
  if (Object.hasOwn(body, 'company')) {
    if (body.company === null || body.company === '') {
      company = null;
    } else if (typeof body.company === 'string') {
      company = body.company.trim() || null;
    } else {
      return res.status(400).json({ error: '업체명 형식이 올바르지 않습니다.' });
    }
  }

  let waypoint = trip.waypoint;
  if (Object.hasOwn(body, 'waypoint')) {
    if (body.waypoint === null || body.waypoint === '') {
      waypoint = null;
    } else if (typeof body.waypoint === 'string') {
      waypoint = body.waypoint.trim() || null;
    } else {
      return res.status(400).json({ error: '경유지 형식이 올바르지 않습니다.' });
    }
  }

  let memo = trip.memo;
  if (Object.hasOwn(body, 'memo')) {
    if (body.memo === null || body.memo === '') {
      memo = null;
    } else if (typeof body.memo === 'string') {
      memo = body.memo.trim() || null;
    } else {
      return res.status(400).json({ error: '적요 형식이 올바르지 않습니다.' });
    }
  }

  let workDocNo = trip.work_doc_no;
  if (Object.hasOwn(body, 'work_doc_no')) {
    if (body.work_doc_no === null || body.work_doc_no === '') {
      workDocNo = null;
    } else if (typeof body.work_doc_no === 'string') {
      workDocNo = body.work_doc_no.trim() || null;
    } else {
      return res.status(400).json({ error: '업무 문서번호 형식이 올바르지 않습니다.' });
    }
  }

  const amountFields = [
    ['toll', '통행요금'],
    ['parking', '주차요금'],
    ['per_diem', '일비'],
    ['holiday', '휴일 근무'],
    ['etc_amount', '기타 금액'],
  ];

  const amounts = {
    toll: trip.toll,
    parking: trip.parking,
    per_diem: trip.per_diem,
    holiday: trip.holiday,
    etc_amount: trip.etc_amount,
  };

  for (const [key, label] of amountFields) {
    if (Object.hasOwn(body, key)) {
      const parsed = parseNonNegativeInt(body[key]);
      if (Number.isNaN(parsed)) {
        return res.status(400).json({ error: `${label}은(는) 0 이상의 정수로 입력해 주세요.` });
      }
      amounts[key] = parsed;
    }
  }

  run(
    `UPDATE trips
     SET account = ?,
         trip_type = ?,
         company = ?,
         waypoint = ?,
         toll = ?,
         parking = ?,
         per_diem = ?,
         holiday = ?,
         etc_amount = ?,
         memo = ?,
         work_doc_no = ?
     WHERE id = ?`,
    account,
    tripType,
    company,
    waypoint,
    amounts.toll,
    amounts.parking,
    amounts.per_diem,
    amounts.holiday,
    amounts.etc_amount,
    memo,
    workDocNo,
    tripId,
  );

  const updated = get(`${EMPLOYEE_TRIP_SELECT} WHERE t.id = ?`, tripId);
  return res.json(enrichPersonalTrip(updated, getFuelRatePerKm()));
});

export default router;
