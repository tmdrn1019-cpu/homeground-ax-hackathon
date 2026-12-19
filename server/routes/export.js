import { Router } from 'express';
import { all, get } from '../db.js';
import {
  EXPENSE_MAX_ROWS,
  generateExpenseBuffer,
  generateLogbookBuffer,
  getTodayKstParts,
  toKstParts,
} from '../excel.js';

const router = Router();

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ALLOWED_ADMIN_STATUS = new Set(['미확인', '확인']);
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const EXPORT_TRIP_SELECT = `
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

function setXlsxDownloadHeaders(res, fallbackAsciiName, utf8FileName) {
  const safeName = utf8FileName.replace(/[\r\n"\\/:*?<>|]/g, '_');
  const encoded = encodeURIComponent(safeName);
  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${fallbackAsciiName}"; filename*=UTF-8''${encoded}`,
  );
}

// GET /api/export/logbook?<관리자 운행 목록과 같은 필터>
router.get('/logbook', async (req, res, next) => {
  try {
    if (req.query.kind !== undefined && req.query.kind !== '') {
      const kind = String(req.query.kind).trim();
      if (kind !== 'corporate') {
        return res.status(400).json({ error: '법인차량 운행만 운행기록부로 내보낼 수 있습니다.' });
      }
    }

    const conditions = [
      "v.kind = 'corporate'",
      't.arrive_final_km IS NOT NULL',
      't.arrive_at IS NOT NULL',
    ];
    const params = [];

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

    const rows = all(
      `${EXPORT_TRIP_SELECT}
       WHERE ${conditions.join(' AND ')}
       ORDER BY t.vehicle_id ASC, t.depart_at ASC, t.id ASC`,
      ...params,
    );

    const filtered = rows.filter((row) => {
      if (!fromDate && !toDate) return true;
      const departKst = toKstParts(row.depart_at);
      if (!departKst) return false;
      if (fromDate && departKst.dateStr < fromDate) return false;
      if (toDate && departKst.dateStr > toDate) return false;
      return true;
    });

    if (filtered.length === 0) {
      return res.status(400).json({ error: '내보낼 운행이 없습니다.' });
    }

    const tripIds = filtered.map((r) => r.id);
    const placeholders = tripIds.map(() => '?').join(', ');
    const fuelRows = all(
      `SELECT * FROM fuel_logs WHERE trip_id IN (${placeholders}) ORDER BY id ASC`,
      ...tripIds,
    );
    const fuelByTrip = new Map();
    for (const f of fuelRows) {
      if (!fuelByTrip.has(f.trip_id)) fuelByTrip.set(f.trip_id, []);
      fuelByTrip.get(f.trip_id).push(f);
    }

    const tripsWithFuel = filtered.map((row) => ({
      ...row,
      fuel_logs: fuelByTrip.get(row.id) || [],
    }));

    const buffer = await generateLogbookBuffer(tripsWithFuel);

    const uniquePlates = [...new Set(tripsWithFuel.map((t) => t.vehicle_plate))];
    const plateLabel = uniquePlates.length === 1 ? uniquePlates[0] : '전체';

    let periodLabel = getTodayKstParts().monthStr;
    if (fromDate && toDate) {
      periodLabel = fromDate.slice(0, 7) === toDate.slice(0, 7)
        ? fromDate.slice(0, 7)
        : `${fromDate}_${toDate}`;
    } else if (fromDate) {
      periodLabel = fromDate.slice(0, 7);
    } else if (toDate) {
      periodLabel = toDate.slice(0, 7);
    }

    setXlsxDownloadHeaders(res, 'logbook.xlsx', `운행기록부_${plateLabel}_${periodLabel}.xlsx`);
    return res.send(buffer);
  } catch (err) {
    if (err?.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

// GET /api/export/expense?actor_id=&month=YYYY-MM (관리자는 user_id=로 다른 직원 것도)
router.get('/expense', async (req, res, next) => {
  try {
    const rawUserId = req.query.user_id !== undefined && req.query.user_id !== ''
      ? req.query.user_id
      : req.query.actor_id;

    const targetUserId = parsePositiveInt(rawUserId);
    if (targetUserId === null || Number.isNaN(targetUserId)) {
      return res.status(400).json({ error: '사용자 ID(actor_id 또는 user_id)가 필요합니다.' });
    }

    const user = get('SELECT id, name, department FROM users WHERE id = ?', targetUserId);
    if (!user) {
      return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
    }

    let month = getTodayKstParts().monthStr;
    if (req.query.month !== undefined && req.query.month !== '') {
      const rawMonth = String(req.query.month).trim();
      if (!MONTH_RE.test(rawMonth)) {
        return res.status(400).json({ error: '조회 월(month)은 YYYY-MM 형식이어야 합니다.' });
      }
      month = rawMonth;
    }

    const rows = all(
      `${EXPORT_TRIP_SELECT}
       WHERE t.user_id = ?
         AND v.kind = 'personal'
         AND t.arrive_final_km IS NOT NULL
         AND t.arrive_at IS NOT NULL`,
      targetUserId,
    );

    const filtered = rows
      .filter((row) => {
        const departKst = toKstParts(row.depart_at);
        return Boolean(departKst && departKst.monthStr === month);
      })
      .sort((a, b) => {
        const ta = Date.parse(a.depart_at || a.created_at || '') || 0;
        const tb = Date.parse(b.depart_at || b.created_at || '') || 0;
        if (ta !== tb) return ta - tb;
        return a.id - b.id;
      });

    if (filtered.length === 0) {
      return res.status(400).json({ error: '내보낼 운행이 없습니다.' });
    }

    if (filtered.length > EXPENSE_MAX_ROWS) {
      return res.status(400).json({
        error: `한 달 운행 건수가 ${EXPENSE_MAX_ROWS}건을 초과하여 정산서 양식으로 내보낼 수 없습니다.`,
      });
    }

    const buffer = await generateExpenseBuffer({
      user,
      trips: filtered,
      fuelRatePerKm: getFuelRatePerKm(),
    });

    setXlsxDownloadHeaders(res, 'expense.xlsx', `개인경비_${user.name}_${month}.xlsx`);
    return res.send(buffer);
  } catch (err) {
    if (err?.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

export default router;
