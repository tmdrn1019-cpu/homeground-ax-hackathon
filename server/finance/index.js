import express from 'express';
import { expense as calcExpense } from '../../drive-kit/starter/rules.mjs';
import { withTransaction } from '../db.js';
import { requireAdmin, requireOwnerOrAdmin } from '../middleware/auth.js';
import { getTripDetail, getTripOrThrow, parseDetails } from '../repositories/tripRepository.js';
import { AppError, assertCond } from '../utils/errors.js';
import { nowKst, parseDateOrThrow, parseMonthOrThrow } from '../utils/time.js';
import { generateCorporateWorkbook, generatePersonalWorkbook } from './excel.js';
import { createFuelPriceService } from '../services/fuelPrices.js';
import { createFinanceAgentService } from '../services/financeAgent.js';

function parsePositiveInt(value, fieldName) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(400, 'INVALID_ID', `${fieldName} 값이 올바르지 않습니다.`);
  }
  return n;
}

function parseMoney(value, fieldName) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 100000000) {
    throw new AppError(422, 'INVALID_AMOUNT', `${fieldName}은(는) 0 이상 1억 이하의 정수여야 합니다.`);
  }
  return value;
}

function requireText(value, fieldName) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError(422, 'INVALID_INPUT', `${fieldName}을(를) 입력해 주세요.`);
  }
  return value.trim();
}

export function createRouter({ db, templatesDir = process.env.TEMPLATES_DIR, fuelPrices, financeAgent, llmConfig } = {}) {
  const router = express.Router();
  const fuelPriceSvc = fuelPrices || createFuelPriceService();
  const financeAgentSvc = financeAgent || createFinanceAgentService({ db, fuelPrices: fuelPriceSvc, configOverride: llmConfig || {} });

  // ---------------- Finance AI Agent Chat (Read-only) ----------------
  router.post('/agent/finance/chat', async (req, res, next) => {
    try {
      requireAdmin(req.actor);
      const result = await financeAgentSvc.chat(req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // ---------------- Real-time Fuel Prices (Opinet Open API) ----------------
  router.get('/fuel-prices', async (req, res, next) => {
    try {
      const sido = typeof req.query.sido === 'string' ? req.query.sido.trim() : '00';
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const data = await fuelPriceSvc.getFuelPrices({ sido, refresh });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.post('/fuel-prices/opinet-key', async (req, res, next) => {
    try {
      requireAdmin(req.actor);
      const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
      try {
        const data = await fuelPriceSvc.configureRuntimeApiKey(apiKey);
        res.json(data);
      } catch (err) {
        throw new AppError(
          422,
          'INVALID_OPINET_KEY',
          '오피넷 인증키 확인에 실패했습니다. 오피넷(opinet.co.kr)에서 발급받은 일반 API 인증키를 확인해 주세요.',
          { reason: err?.message || 'OPINET_VERIFY_FAILED' }
        );
      }
    } catch (err) {
      next(err);
    }
  });

  // ---------------- Corporate Vehicle Fuel Entry (M-02, O-01) ----------------
  router.put('/trips/:id/fuel', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'trip id');
    const body = req.body || {};

    const liters = Number(body.liters);
    assertCond(
      Number.isFinite(liters) && liters > 0 && liters <= 1000,
      422,
      'INVALID_FUEL',
      '주유량(L)은 0보다 크고 1,000 이하의 숫자여야 합니다.'
    );
    const amount = parseMoney(body.amount, '주유 금액');
    const card = body.card;
    assertCond(card === 'corporate' || card === 'personal', 422, 'INVALID_CARD', '카드 구분은 corporate 또는 personal이어야 합니다.');

    const receiptPhotoId =
      body.receipt_photo_id !== undefined && body.receipt_photo_id !== null
        ? parsePositiveInt(body.receipt_photo_id, 'receipt_photo_id')
        : null;

    const now = nowKst();

    withTransaction(db, () => {
      const t = getTripOrThrow(db, actor, id);
      assertCond(!t.is_personal, 409, 'STATE', '개인차량 운행에는 법인 주유 내역을 등록할 수 없습니다.');
      assertCond(
        t.state === 'running' || (t.state === 'done' && t.review !== 'checked'),
        409,
        'STATE',
        '운행 중이거나 미확인 상태의 법인차량 운행에만 주유 내역을 저장할 수 있습니다.'
      );

      let linkedPhotoId = receiptPhotoId;
      if (linkedPhotoId === null) {
        const latestReceipt = db
          .prepare("SELECT id FROM trip_photos WHERE trip = ? AND kind = 'receipt' AND active = 1 ORDER BY id DESC LIMIT 1")
          .get(id);
        linkedPhotoId = latestReceipt ? latestReceipt.id : null;
      }

      const aiLiters = typeof body.ai_liters === 'number' && Number.isFinite(body.ai_liters) ? body.ai_liters : null;
      const aiAmount = typeof body.ai_amount === 'number' && Number.isSafeInteger(body.ai_amount) ? body.ai_amount : null;
      const aiCard = body.ai_card === 'corporate' || body.ai_card === 'personal' ? body.ai_card : null;

      db.prepare(
        `INSERT INTO fuel_entries
           (trip_id, vehicle_id, driver_id, liters, amount, card, receipt_photo_id, ai_liters, ai_amount, ai_card, fueled_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(trip_id) DO UPDATE SET
           liters = excluded.liters,
           amount = excluded.amount,
           card = excluded.card,
           receipt_photo_id = coalesce(excluded.receipt_photo_id, fuel_entries.receipt_photo_id),
           ai_liters = coalesce(excluded.ai_liters, fuel_entries.ai_liters),
           ai_amount = coalesce(excluded.ai_amount, fuel_entries.ai_amount),
           ai_card = coalesce(excluded.ai_card, fuel_entries.ai_card),
           updated_at = excluded.updated_at`
      ).run(
        id,
        t.vehicle,
        t.driver,
        Number(liters.toFixed(2)),
        amount,
        card,
        linkedPhotoId,
        aiLiters,
        aiAmount,
        aiCard,
        t.start || now,
        now,
        now
      );

      const fuelDetails = {
        liters: Number(liters.toFixed(2)),
        amount,
        card,
        receipt_photo_id: linkedPhotoId,
      };
      db.prepare('UPDATE trips SET details = ?, version = version + 1, updated_at = ? WHERE id = ?').run(
        JSON.stringify(fuelDetails),
        now,
        id
      );
    });

    res.json(getTripDetail(db, actor, id));
  });

  // ---------------- Monthly Personal Vehicle Expense Rates (W-05) ----------------
  function getRateForMonth(month) {
    const row = db.prepare('SELECT month, rate, updated_by, updated_at FROM expense_rates WHERE month = ?').get(month);
    return row ? { month: row.month, rate: Number(row.rate), updated_by: row.updated_by, updated_at: row.updated_at } : { month, rate: 190 };
  }

  router.get('/rates/:month', (req, res) => {
    const month = parseMonthOrThrow(req.params.month);
    res.json(getRateForMonth(month));
  });

  router.put('/rates/:month', (req, res) => {
    const actor = req.actor;
    requireAdmin(actor);
    const month = parseMonthOrThrow(req.params.month);
    const rate = req.body?.rate;
    assertCond(
      typeof rate === 'number' && Number.isSafeInteger(rate) && rate > 0 && rate <= 10000,
      422,
      'INVALID_RATE',
      '단가(원/km)는 1 이상 10,000 이하의 정수여야 합니다.'
    );
    const now = nowKst();

    withTransaction(db, () => {
      // Does NOT modify already-submitted expenses.rate snapshots
      db.prepare(
        `INSERT INTO expense_rates(month, rate, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(month) DO UPDATE SET
           rate = excluded.rate,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      ).run(month, rate, actor.id, now);
    });

    res.json({ month, rate, updated_by: actor.id, updated_at: now });
  });

  // ---------------- Personal Vehicle Expense Submission (M-04) ----------------
  router.post('/trips/:id/expenses', (req, res) => {
    const actor = req.actor;
    const id = parsePositiveInt(req.params.id, 'trip id');
    const body = req.body || {};

    const document = requireText(body.document, '업무 문서번호');
    const account = requireText(body.account, '계정과목');
    const purpose = requireText(body.purpose, '외근·출장 구분');
    const company = requireText(body.company, '업체명');
    const memo = requireText(body.memo, '적요');
    const waypoint = typeof body.waypoint === 'string' && body.waypoint.trim() ? body.waypoint.trim() : null;

    const toll = parseMoney(body.toll, '통행료');
    const parking = parseMoney(body.parking, '주차료');
    const daily = parseMoney(body.daily, '일비');
    const holiday = parseMoney(body.holiday, '휴일근무비');
    const other = parseMoney(body.other, '기타비용');

    const now = nowKst();

    const result = withTransaction(db, () => {
      const t = getTripOrThrow(db, actor, id);
      assertCond(t.is_personal, 409, 'STATE', '개인차량 운행에만 개인 경비를 정산할 수 있습니다.');
      assertCond(t.state === 'done', 409, 'STATE', '운행 완료 후에만 경비를 제출할 수 있습니다.');

      const existing = db.prepare('SELECT trip FROM expenses WHERE trip = ?').get(id);
      assertCond(!existing, 409, 'ALREADY_SUBMITTED', '이미 경비가 제출된 운행입니다.');

      const month = t.start.slice(0, 7);
      const { rate } = getRateForMonth(month);
      const { fuel: fuelAmount, total: totalAmount } = calcExpense(Number(t.km), rate, {
        toll,
        parking,
        daily,
        holiday,
        other,
      });
      const extras = toll + parking + daily + holiday + other;

      db.prepare(
        `INSERT INTO expenses
           (trip, rate, extras, fuel_amount, total_amount, document, waypoint, account, purpose, company, memo, toll, parking, daily, holiday, other, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        rate,
        extras,
        fuelAmount,
        totalAmount,
        document,
        waypoint,
        account,
        purpose,
        company,
        memo,
        toll,
        parking,
        daily,
        holiday,
        other,
        now,
        now
      );

      const detailsPayload = {
        document,
        waypoint,
        account,
        purpose,
        company,
        memo,
        toll,
        parking,
        daily,
        holiday,
        other,
      };
      db.prepare("UPDATE trips SET details = ?, review = 'pending', version = version + 1, updated_at = ? WHERE id = ?").run(
        JSON.stringify(detailsPayload),
        now,
        id
      );

      return {
        trip: id,
        km: Number(t.km),
        rate,
        fuel: fuelAmount,
        extras,
        total: totalAmount,
        document,
      };
    });

    res.json(result);
  });

  // ---------------- Excel Exports (W-02, W-05) ----------------
  router.get('/exports/:kind', async (req, res, next) => {
    try {
      const actor = req.actor;
      const kind = req.params.kind;
      assertCond(kind === 'corporate' || kind === 'personal', 422, 'INVALID_KIND', 'kind는 corporate 또는 personal이어야 합니다.');

      const month = typeof req.query.month === 'string' && req.query.month.trim() ? parseMonthOrThrow(req.query.month.trim()) : null;
      const from = typeof req.query.from === 'string' && req.query.from.trim() ? parseDateOrThrow(req.query.from.trim(), 'from') : null;
      const to = typeof req.query.to === 'string' && req.query.to.trim() ? parseDateOrThrow(req.query.to.trim(), 'to') : null;
      const day = req.query.day !== undefined && req.query.day !== '' ? Number(req.query.day) : null;
      if (day !== null) {
        assertCond(Number.isSafeInteger(day) && day >= 1 && day <= 31, 422, 'INVALID_DAY', 'day는 1~31 정수여야 합니다.');
      }
      assertCond(month || (from && to), 422, 'PERIOD_REQUIRED', 'month(YYYY-MM) 또는 from/to 기간을 지정해 주세요.');

      const isCorp = kind === 'corporate';
      const vehicleId = req.query.vehicle ? parsePositiveInt(req.query.vehicle, 'vehicle') : null;
      let driverId = req.query.driver ? parsePositiveInt(req.query.driver, 'driver') : null;
      const reviewFilter = typeof req.query.review === 'string' && req.query.review.trim() ? req.query.review.trim() : null;

      if (isCorp) {
        requireAdmin(actor);
        assertCond(vehicleId !== null, 422, 'VEHICLE_REQUIRED', '법인차량 운행기록부 출력에는 차량 선택(vehicle)이 필요합니다.');
      } else {
        if (driverId === null) driverId = actor.id;
        requireOwnerOrAdmin(actor, driverId);
      }

      const where = ["t.state = 'done'"];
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
      if (day !== null) {
        where.push('CAST(substr(t.start, 9, 2) AS INTEGER) = ?');
        params.push(day);
      }

      if (isCorp) {
        where.push('v.owner IS NULL');
        where.push('t.vehicle = ?');
        params.push(vehicleId);
        if (driverId !== null) {
          where.push('t.driver = ?');
          params.push(driverId);
        }
        // Default: confirmed corporate trips only (unless admin explicitly passes review=all)
        if (reviewFilter !== 'all') {
          where.push('t.review = ?');
          params.push(reviewFilter || 'checked');
        }
      } else {
        where.push('v.owner IS NOT NULL');
        where.push('t.driver = ?');
        params.push(driverId);
        where.push('e.rate IS NOT NULL');
        if (vehicleId !== null) {
          where.push('t.vehicle = ?');
          params.push(vehicleId);
        }
        if (reviewFilter && reviewFilter !== 'all') {
          where.push('t.review = ?');
          params.push(reviewFilter);
        }
      }

      const rows = db
        .prepare(
          `SELECT t.*,
                  p.name AS project_name,
                  u.name AS driver_name,
                  u.dept AS driver_dept,
                  v.plate, v.model,
                  f.liters AS fuel_liters, f.amount AS fuel_amount, f.card AS fuel_card,
                  e.rate AS expense_rate, e.extras AS expense_extras,
                  e.document, e.waypoint, e.account, e.purpose, e.company, e.memo,
                  e.toll, e.parking, e.daily, e.holiday, e.other
           FROM trips t
           JOIN users u ON u.id = t.driver
           JOIN projects p ON p.id = t.project
           JOIN vehicles v ON v.id = t.vehicle
           LEFT JOIN fuel_entries f ON f.trip_id = t.id
           LEFT JOIN expenses e ON e.trip = t.id
           WHERE ${where.join(' AND ')}
           ORDER BY t.start ASC, t.id ASC`
        )
        .all(...params)
        .map((r) => ({ ...r, details: parseDetails(r.details) }));

      assertCond(rows.length > 0, 404, 'EMPTY', '선택한 조건에 해당하는 출력 대상 운행 기록이 없습니다.');

      const result = isCorp
        ? await generateCorporateWorkbook(rows, { templatesDir })
        : await generatePersonalWorkbook(rows, { templatesDir });

      const periodLabel = month || `${from}_${to}`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${kind}-${periodLabel}.xlsx"`);
      res.setHeader('X-Export-Template', result.templateUsed);
      res.setHeader('X-Export-Sheets', String(result.sheets.length));
      res.send(result.buffer);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
