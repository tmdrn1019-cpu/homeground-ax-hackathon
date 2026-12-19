import { generateTextJson, getOcrConfig } from '../ocr.js';
import {
  FLAG_DESCRIPTIONS,
  getTripInvestigationData,
  listPendingReviewTrips,
  parseDetails,
  splitFlags,
} from '../repositories/tripRepository.js';
import { createFuelPriceService } from './fuelPrices.js';
import { AppError } from '../utils/errors.js';
import { nowKst } from '../utils/time.js';
import {
  DEFAULT_FUEL_PRICES,
  computeMonthlyOperatingCost,
  createDemoScenarioData,
  optimizeDispatch,
  recommendVehicleForReservation,
} from '../../web/src/desktop/screens/ops/operatingCost.mjs';

export const VALID_SOURCES = new Set(['실측', '관리자 입력', '추정', '시연용 가상']);
export const VALID_TABS = new Set(['monthly', 'dispatch', 'review', 'reservation']);

const MAX_MESSAGES = 12;
const MAX_CONTENT_LEN = 500;
const MAX_SETTINGS_BYTES = 50 * 1024;
const AI_POLISH_TIMEOUT_MS = 60000; // AGENTS.md: 사내 LLM 60초 타임아웃, 재시도 없음

export const FLEET_SIZE_THRESHOLDS = Object.freeze({
  WORK_START_HOUR: 9,
  WORK_END_HOUR: 18,
  WORK_HOURS_PER_DAY: 9,
  PEAK_SATURATION_DAY_PCT: 30, // 최대 동시 사용 = 보유 대수인 날이 월 업무일의 30% 이상 -> 증차 검토
  LOW_UTILIZATION_PCT: 20,     // 가동률 20% 미만 차량 존재 -> 감차 검토
});

export const RECOMMENDED_CHIPS = Object.freeze([
  '이번 달 운영비가 왜 많이 나왔어? 줄일 방법 있어?',
  '미확인 기록 정리해줘',
  '배차 바꾸면 얼마 아껴?',
  '차량 늘려야 해, 줄여도 돼?',
  '오늘 유가',
  '내일 오전 200km 차량 추천',
  '빠진 데이터 점검',
]);

// 서버 라우팅 상수 테이블 (단어 기반 의도 판별 -> 도구 실행)
export const FINANCE_ROUTING_TABLE = Object.freeze([
  {
    id: 'trip_investigate',
    label: '운행 조사',
    tool: 'investigateTrip',
    keywords: ['운행 N', '#N', '조사', '왜 이 운행'],
    pattern: /(?:운행\s*#?\d+|#\d+|\d+\s*번\s*운행|왜\s*이\s*운행|조사)/i,
  },
  {
    id: 'cost_cause',
    label: '비용 원인',
    tool: 'computeMonthlyOperatingCost',
    keywords: ['왜', '많이', '늘었', '증가', '원인', '운영비', '비용', '요약', '전월', 'km당', '빠진', '누락', '미입력', '점검'],
    pattern: /(?:운영비|비용|많이|늘었|증가|원인|요약|전월|지난달|km당|키로당|킬로당|단가|빠진|누락|미입력|데이터\s*점검|(?:^|\s)왜(?:\s|$))/i,
  },
  {
    id: 'saving_method',
    label: '절감 방법',
    tool: 'optimizeDispatch',
    keywords: ['줄일', '절감', '아낄', '아끼', '아껴', '낭비', '방법', '배차', '교환'],
    pattern: /(?:줄일|절감|아낄|아끼|아껴|낭비|방법|배차|교환)/i,
  },
  {
    id: 'pending_reviews',
    label: '미확인 검토',
    tool: 'getPendingReviews',
    keywords: ['미확인', '검토', '확인 안', '플래그', '이상'],
    pattern: /(?:미확인|검토|확인\s*안|플래그|이상)/i,
  },
  {
    id: 'eco_recommend',
    label: '경제적 배차',
    tool: 'recommendVehicleForReservation',
    keywords: ['추천', '어떤 차', '예약', 'km 차량'],
    pattern: /(?:추천|어떤\s*차|예약|\d+\s*km\s*차량)/i,
  },
  {
    id: 'fuel_prices',
    label: '유가',
    tool: 'getFuelPrices',
    keywords: ['유가', '기름값', '휘발유', '경유'],
    pattern: /(?:유가|기름값|휘발유|경유)/i,
  },
  {
    id: 'fleet_size',
    label: '증차·감차',
    tool: 'analyzeFleetSize',
    keywords: ['증차', '감차', '차량 수', '부족', '남는', '더 사', '줄여도', '늘려야', '가동률'],
    pattern: /(?:증차|감차|차량\s*수|부족|남는|더\s*사|줄여도|늘려야|가동률)/i,
  },
]);

const WRITE_ACTION_PATTERN = /(?:저장해|수정해|바꿔\s*줘|변경해|삭제해|취소해|승인해|확정해|확인\s*처리|일괄\s*확인|등록해)/i;

const POLISH_SYSTEM_PROMPT = `당신은 법인차량 운영비·배차·운행 검토 데이터를 설명하는 읽기 전용 AI 운영 도우미입니다.
제공된 초안 답변과 도구 결과(JSON)를 바탕으로 문장만 자연스럽게 다듬어 주세요.
반드시 아래 규칙을 지키세요.
1. 숫자는 도구 결과(JSON)와 초안에 있는 것만 그대로 인용하세요. 새로운 숫자를 계산하거나 추측하지 마세요.
1-1. 각 숫자는 초안에서 붙어 있던 항목명·기준과 함께만 쓰세요. 숫자를 다른 항목에 붙이거나 두 숫자를 한 문장에서 새 관계로 묶지 마세요(예: 전월 대비 증감은 월 총 운영비 기준, 절감률은 교환 대상 출장 유류비 기준).
2. 만원·억원 같은 임의 반올림 단위 변환 대신 원 단위 그대로 1,000단위 쉼표를 넣어 표기하세요(예: 3,820,000원).
3. 추정액(배차 절감액, 예상 유류비, 참고 유가 등)은 반드시 '추정'이라고 표기하세요.
4. 쓰기 작업(저장, 승인, 취소, 예약 생성) 요청이면 직접 처리할 수 없으므로 화면에서 직접 하라고 안내하고 해당 화면 action을 제시하세요.
5. 한국어 3~6문장(필요 시 불릿 목록 포함)으로 간결하고 명확하게 답하세요.
6. 반드시 지정된 JSON 스키마({answer, points, actions})로만 응답하세요.`;

const POLISH_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    answer: { type: 'string' },
    points: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          source: { type: 'string', enum: ['실측', '관리자 입력', '추정', '시연용 가상'] },
        },
        required: ['label', 'value', 'source'],
      },
    },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          label: { type: 'string' },
          tab: { type: 'string', enum: ['monthly', 'dispatch', 'review', 'reservation'] },
          tripId: { type: ['integer', 'null'] },
        },
        required: ['label', 'tab', 'tripId'],
      },
    },
  },
  required: ['answer', 'points', 'actions'],
};

function fmtNum(n) {
  if (n == null || !Number.isFinite(Number(n))) return '-';
  return Number(n).toLocaleString('ko-KR');
}

function fmtWon(n) {
  if (n == null || !Number.isFinite(Number(n))) return '-';
  return `${Math.round(Number(n)).toLocaleString('ko-KR')}원`;
}

function fmtMonthLabel(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return String(month || '해당 월');
  return `${m[1]}년 ${Number(m[2])}월`;
}

function shiftMonthStr(month, delta) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return month;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function shiftDateYmd(ymd, deltaDays) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return ymd;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function normalizeSource(src, fallback = '실측') {
  if (VALID_SOURCES.has(src)) return src;
  const s = String(src || '');
  if (s.includes('시연용 가상')) return '시연용 가상';
  if (s.includes('추정')) return '추정';
  if (s.includes('관리자 입력')) return '관리자 입력';
  if (s.includes('실측')) return '실측';
  return fallback;
}

function createDriverAliaser() {
  const map = new Map();
  let seq = 0;
  return (driverId) => {
    if (driverId == null) return '운전자';
    const key = String(driverId);
    if (!map.has(key)) {
      seq += 1;
      map.set(key, `운전자${seq}`);
    }
    return map.get(key);
  };
}

function safeSwapLabel(row, idx) {
  if (row?.trip?.isDemo && typeof row.label === 'string' && /^[A-Z]\s*·/.test(row.label.trim())) {
    return row.label.trim();
  }
  const letter = String.fromCharCode(65 + (idx % 26));
  const suffix = idx >= 26 ? String(Math.floor(idx / 26) + 1) : '';
  const km = Number(row?.distanceKm || 0);
  return km > 0 ? `출장 ${letter}${suffix} · ${km}km` : `출장 ${letter}${suffix}`;
}

function aggregateByReason(list = []) {
  const map = new Map();
  for (const item of list) {
    const reason = String(item?.reason || '기타').trim() || '기타';
    map.set(reason, (map.get(reason) || 0) + 1);
  }
  return [...map.entries()].map(([reason, count]) => ({ reason, count }));
}

function sanitizeManualCosts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const pick = (v) => {
    if (v === '' || v === null || v === undefined) return '';
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : '';
  };
  return {
    ...(Object.hasOwn(raw, 'leaseInsurance') ? { leaseInsurance: pick(raw.leaseInsurance) } : {}),
    ...(Object.hasOwn(raw, 'tollParkingExtra') ? { tollParkingExtra: pick(raw.tollParkingExtra) } : {}),
    ...(Object.hasOwn(raw, 'maintenanceExtra') ? { maintenanceExtra: pick(raw.maintenanceExtra) } : {}),
    ...(Object.hasOwn(raw, 'prevMonthTotal') ? { prevMonthTotal: pick(raw.prevMonthTotal) } : {}),
  };
}

function sanitizeFuelPrices(raw) {
  const out = { ...DEFAULT_FUEL_PRICES };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(DEFAULT_FUEL_PRICES)) {
    const n = Number(raw[key]);
    if (Number.isFinite(n) && n >= 0 && n <= 100000) {
      out[key] = Math.round(n);
    }
  }
  return out;
}

function sanitizeVehicleSpecOverrides(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [vid, spec] of Object.entries(raw).slice(0, 50)) {
    if (!spec || typeof spec !== 'object') continue;
    out[String(vid)] = {
      ...(typeof spec.fuelType === 'string' ? { fuelType: spec.fuelType.slice(0, 20) } : {}),
      ...(spec.efficiency === '' || spec.efficiency === null
        ? { efficiency: '' }
        : Number.isFinite(Number(spec.efficiency))
          ? { efficiency: Number(spec.efficiency) }
          : {}),
      ...(Number.isFinite(Number(spec.seats)) ? { seats: Number(spec.seats) } : {}),
      ...(typeof spec.category === 'string' ? { category: spec.category.slice(0, 30) } : {}),
      ...(typeof spec.site === 'string' ? { site: spec.site.slice(0, 30) } : {}),
    };
  }
  return out;
}

export function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const mode = s.mode === 'live' ? 'live' : 'demo';
  const fuelPriceMode = ['demo', 'opinet', 'custom'].includes(s.fuelPriceMode) ? s.fuelPriceMode : 'demo';
  const fuelRegion = typeof s.fuelRegion === 'string' && /^\d{2}$/.test(s.fuelRegion.trim())
    ? s.fuelRegion.trim()
    : '00';
  const demoOptions = s.demoOptions && typeof s.demoOptions === 'object'
    ? {
        requireTucsonForLongTrip: Boolean(s.demoOptions.requireTucsonForLongTrip),
        conflictMaintenanceOnAvante: Boolean(s.demoOptions.conflictMaintenanceOnAvante),
        conflictReservationOnAvante: Boolean(s.demoOptions.conflictReservationOnAvante),
      }
    : {};
  return {
    mode,
    fuelPriceMode,
    fuelRegion,
    fuelPrices: sanitizeFuelPrices(s.fuelPrices),
    manualCosts: s.manualCosts ? sanitizeManualCosts(s.manualCosts) : null,
    prevManualCosts: s.prevManualCosts ? sanitizeManualCosts(s.prevManualCosts) : null,
    vehicleSpecOverrides: sanitizeVehicleSpecOverrides(s.vehicleSpecOverrides),
    demoOptions,
    includePendingReview: Boolean(s.includePendingReview),
  };
}

export function validateChatRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(422, 'VALIDATION', '요청 본문이 올바르지 않습니다.');
  }

  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > MAX_MESSAGES) {
    throw new AppError(422, 'INVALID_MESSAGES', `messages는 1~${MAX_MESSAGES}개의 대화 배열이어야 합니다.`);
  }

  const messages = body.messages.map((m) => {
    if (!m || typeof m !== 'object' || !['user', 'assistant'].includes(m.role)) {
      throw new AppError(422, 'INVALID_MESSAGE_ROLE', '각 메시지의 role은 user 또는 assistant여야 합니다.');
    }
    if (typeof m.content !== 'string') {
      throw new AppError(422, 'INVALID_MESSAGE_CONTENT', '메시지 content는 문자열이어야 합니다.');
    }
    const content = m.content.trim();
    if (!content || content.length > MAX_CONTENT_LEN) {
      throw new AppError(422, 'INVALID_MESSAGE_LENGTH', `메시지는 1~${MAX_CONTENT_LEN}자 사이로 입력해 주세요.`);
    }
    return { role: m.role, content };
  });

  if (messages[messages.length - 1].role !== 'user') {
    throw new AppError(422, 'LAST_MESSAGE_NOT_USER', '마지막 메시지는 user 역할이어야 합니다.');
  }

  let month = nowKst().slice(0, 7);
  if (body.month !== undefined && body.month !== null && body.month !== '') {
    if (typeof body.month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(body.month.trim())) {
      throw new AppError(422, 'INVALID_MONTH', 'month는 YYYY-MM 형식이어야 합니다.');
    }
    month = body.month.trim();
  }

  if (body.settings !== undefined && body.settings !== null) {
    if (typeof body.settings !== 'object' || Array.isArray(body.settings)) {
      throw new AppError(422, 'INVALID_SETTINGS', 'settings는 객체여야 합니다.');
    }
    let bytes = 0;
    try {
      bytes = Buffer.byteLength(JSON.stringify(body.settings), 'utf8');
    } catch {
      throw new AppError(422, 'INVALID_SETTINGS', 'settings 형식이 올바르지 않습니다.');
    }
    if (bytes > MAX_SETTINGS_BYTES) {
      throw new AppError(422, 'SETTINGS_TOO_LARGE', 'settings 크기는 50KB를 초과할 수 없습니다.');
    }
  }

  return {
    messages,
    month,
    settings: sanitizeSettings(body.settings),
  };
}

/**
 * Parse natural-language reservation time/distance/destination from a Korean question.
 * Defaults to tomorrow 09:00-18:00 KST if time words are absent.
 */
export function parseRecommendArgs(text, todayYmd = nowKst().slice(0, 10)) {
  const q = String(text || '');
  const isToday = /오늘/.test(q);
  const targetYmd = isToday ? todayYmd : shiftDateYmd(todayYmd, 1);

  let startTime = '09:00';
  let stopTime = '18:00';
  if (/오전/.test(q) && !/오후/.test(q)) {
    startTime = '09:00';
    stopTime = '12:00';
  } else if (/오후/.test(q) && !/오전/.test(q)) {
    startTime = '13:00';
    stopTime = '18:00';
  }

  const kmMatch = /(\d+(?:\.\d+)?)\s*km/i.exec(q);
  const roundTripKm = kmMatch ? Number(kmMatch[1]) : null;

  let destination = '';
  if (roundTripKm == null) {
    const destMatch = /([가-힣A-Za-z0-9]+(?:\s+[가-힣A-Za-z0-9]+)?)\s*(?:출장|방문|행|가는|이동)/.exec(q);
    if (destMatch) {
      destination = destMatch[1].replace(/^(오늘|내일|오전|오후|경제적|법인|차량)\s*/g, '').trim();
    }
  }

  return {
    start: `${targetYmd}T${startTime}:00+09:00`,
    stop: `${targetYmd}T${stopTime}:00+09:00`,
    ...(destination ? { destination } : {}),
    ...(roundTripKm != null && Number.isFinite(roundTripKm) && roundTripKm > 0 ? { roundTripKm } : {}),
  };
}

export function extractTripIdFromText(text) {
  const q = String(text || '');
  const m = /(?:운행\s*#?(\d+)|#(\d+)|(\d+)\s*번\s*운행)/i.exec(q);
  if (!m) return null;
  const raw = m[1] || m[2] || m[3];
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Deterministic keyword router using FINANCE_ROUTING_TABLE.
 * Can match multiple intents in a single question.
 */
export function routeQuestion(text, { month, todayYmd = nowKst().slice(0, 10) } = {}) {
  const q = String(text || '').trim();
  const matchedIntents = [];
  const tools = [];
  const seenTools = new Set();

  const tripId = extractTripIdFromText(q);
  const hasExplicitCostWords = /(?:운영비|비용|많이|늘었|증가|원인|요약|전월|지난달|km당|키로당|킬로당|단가|빠진|누락|미입력|데이터\s*점검)/i.test(q);
  const hasSavingWords = /(?:줄일|절감|아낄|아끼|아껴|낭비|방법|교환)/i.test(q);
  const isGapCheck = /(?:빠진|누락|미입력|제외|데이터\s*점검)/i.test(q);
  const isWriteRequest = WRITE_ACTION_PATTERN.test(q) && !/배차\s*바꾸면|교환하면|줄일\s*방법/.test(q);

  for (const rule of FINANCE_ROUTING_TABLE) {
    if (!rule.pattern.test(q)) continue;

    // Disambiguate "왜 이 운행..." or "운행 12 조사" from monthly cost cause
    if (rule.id === 'cost_cause' && !hasExplicitCostWords && (tripId != null || /왜\s*이\s*운행|조사/i.test(q))) {
      continue;
    }

    // Disambiguate "운행 12 이상해 조사해줘" from listing all pending reviews
    if (rule.id === 'pending_reviews' && tripId != null && !/(?:미확인|검토|목록|정리|전체)/i.test(q)) {
      continue;
    }

    // Disambiguate "경제적 배차 추천" (reservation recommendation) from dispatch swap optimization
    if (rule.id === 'saving_method' && /추천|어떤\s*차|예약/i.test(q) && !hasSavingWords) {
      continue;
    }

    // Disambiguate "내일 차량 추천" when "운행" isn't investigating a trip
    if (rule.id === 'trip_investigate' && tripId == null && !/조사|왜\s*이\s*운행/i.test(q)) {
      continue;
    }

    matchedIntents.push(rule.id);

    if (!seenTools.has(rule.tool)) {
      seenTools.add(rule.tool);
      if (rule.tool === 'investigateTrip') {
        tools.push({ name: 'investigateTrip', args: { tripId } });
      } else if (rule.tool === 'computeMonthlyOperatingCost') {
        tools.push({ name: 'computeMonthlyOperatingCost', args: { month } });
      } else if (rule.tool === 'optimizeDispatch') {
        tools.push({ name: 'optimizeDispatch', args: { month } });
      } else if (rule.tool === 'getPendingReviews') {
        tools.push({ name: 'getPendingReviews', args: { month } });
      } else if (rule.tool === 'recommendVehicleForReservation') {
        tools.push({ name: 'recommendVehicleForReservation', args: parseRecommendArgs(q, todayYmd) });
      } else if (rule.tool === 'getFuelPrices') {
        tools.push({ name: 'getFuelPrices', args: { sido: '00' } });
      } else if (rule.tool === 'analyzeFleetSize') {
        tools.push({ name: 'analyzeFleetSize', args: { month } });
      }
    }
  }

  // "빠진 데이터 점검" checks both monthly missing items and dispatch excluded trips
  if (isGapCheck && !seenTools.has('optimizeDispatch')) {
    seenTools.add('optimizeDispatch');
    tools.push({ name: 'optimizeDispatch', args: { month } });
  }

  return {
    intents: matchedIntents,
    tools,
    isGapCheck,
    isPerKm: /(?:km당|키로당|킬로당|단가)/i.test(q),
    isWriteRequest,
  };
}

// ---------------- DB Loading Helpers (Read-only) ----------------

function loadTripsForMonthFromDb(db, month) {
  const rows = db
    .prepare(
      `SELECT t.*,
              v.owner AS personal_owner,
              f.liters AS fuel_liters, f.amount AS fuel_amount, f.card AS fuel_card,
              e.rate AS exp_rate, e.extras AS exp_extras, e.total_amount AS exp_total
       FROM trips t
       JOIN vehicles v ON v.id = t.vehicle
       LEFT JOIN fuel_entries f ON f.trip_id = t.id
       LEFT JOIN expenses e ON e.trip = t.id
       WHERE substr(t.start, 1, 7) = ?
       ORDER BY t.start ASC, t.id ASC`
    )
    .all(month);

  return rows.map((r) => {
    const details = parseDetails(r.details);
    if (r.fuel_amount != null && details.amount == null) details.amount = Number(r.fuel_amount);
    if (r.fuel_liters != null && details.liters == null) details.liters = Number(r.fuel_liters);
    if (r.fuel_card != null && details.card == null) details.card = r.fuel_card;
    const expenses = r.exp_rate != null
      ? [{ rate: Number(r.exp_rate), extras: Number(r.exp_extras || 0), total: Number(r.exp_total || 0) }]
      : [];
    return {
      ...r,
      details,
      expenses,
    };
  });
}

function loadLiveOperationalData(db, month) {
  const prevMonth = shiftMonthStr(month, -1);
  const vehicles = db
    .prepare('SELECT id, plate, model, owner, active FROM vehicles WHERE active = 1 ORDER BY id ASC')
    .all();
  const trips = loadTripsForMonthFromDb(db, month);
  const prevTrips = loadTripsForMonthFromDb(db, prevMonth);
  const maintenanceRecords = db
    .prepare(
      `SELECT id, vehicle_id AS vehicle, item_label AS item, service_date AS date,
              odo_at_service AS odo, cost, interval_km AS interval
       FROM maintenance_records
       ORDER BY service_date DESC, id DESC`
    )
    .all();
  const reservations = db
    .prepare(
      `SELECT id, vehicle, driver, start, stop, project, destination, cancelled
       FROM reservations
       WHERE cancelled = 0
       ORDER BY start ASC, id ASC`
    )
    .all();
  const rateRow = db.prepare('SELECT rate FROM expense_rates WHERE month = ?').get(month);
  const prevRateRow = db.prepare('SELECT rate FROM expense_rates WHERE month = ?').get(prevMonth);

  return {
    vehicles,
    trips,
    prevTrips,
    maintenanceRecords,
    reservations,
    personalRate: rateRow ? Number(rateRow.rate) : 190,
    prevPersonalRate: prevRateRow ? Number(prevRateRow.rate) : 190,
  };
}

// ---------------- Tool 7: analyzeFleetSize (Pure + DB wrapper) ----------------

function listWeekdaysInMonth(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return [];
  const year = Number(m[1]);
  const mon = Number(m[2]); // 1..12
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const out = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dow = new Date(Date.UTC(year, mon - 1, day)).getUTCDay();
    if (dow >= 1 && dow <= 5) {
      out.push(`${m[1]}-${m[2]}-${String(day).padStart(2, '0')}`);
    }
  }
  return out;
}

function mergeIntervals(intervals) {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur[0] <= last[1]) {
      last[1] = Math.max(last[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

/**
 * Pure fleet utilization & right-sizing analyzer.
 * - Utilization per corporate vehicle = merged (trip + reservation) hours inside weekday 09:00-18:00 KST / total weekday work hours
 * - Daily peak concurrent vehicles used vs total corporate fleet size
 * - Verdict based on FLEET_SIZE_THRESHOLDS:
 *   - '증차 검토': days where daily peak >= fleetCount is >= 30% of workdays
 *   - '감차 검토': any vehicle with utilization < 20%
 *   - '현행 유지': otherwise
 */
export function analyzeFleetSize({
  month,
  vehicles = [],
  trips = [],
  reservations = [],
  isDemo = false,
} = {}) {
  const corpVehicles = vehicles.filter((v) => v && v.owner == null && v.active !== 0);
  const fleetCount = corpVehicles.length;
  const workdays = listWeekdaysInMonth(month);
  const workdayCount = workdays.length;
  const totalWorkHours = workdayCount * FLEET_SIZE_THRESHOLDS.WORK_HOURS_PER_DAY;

  const activeTrips = trips.filter((t) => (!t.state || t.state === 'done' || t.state === 'running') && t.start && t.stop);
  const activeReservations = reservations.filter((r) => !r.cancelled && r.start && r.stop);

  // Pre-group raw intervals [startMs, stopMs] by vehicle id
  const rawByVehicle = new Map(corpVehicles.map((v) => [Number(v.id), []]));
  for (const t of activeTrips) {
    const vid = Number(t.vehicle);
    if (!rawByVehicle.has(vid)) continue;
    const s = Date.parse(t.start);
    const e = Date.parse(t.stop);
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) rawByVehicle.get(vid).push([s, e]);
  }
  for (const r of activeReservations) {
    const vid = Number(r.vehicle);
    if (!rawByVehicle.has(vid)) continue;
    const s = Date.parse(r.start);
    const e = Date.parse(r.stop);
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) rawByVehicle.get(vid).push([s, e]);
  }

  const usedMsByVehicle = new Map(corpVehicles.map((v) => [Number(v.id), 0]));
  let maxConcurrentUsed = 0;
  let fullSaturationDays = 0;

  for (const ymd of workdays) {
    const dayStart = Date.parse(`${ymd}T${String(FLEET_SIZE_THRESHOLDS.WORK_START_HOUR).padStart(2, '0')}:00:00+09:00`);
    const dayEnd = Date.parse(`${ymd}T${String(FLEET_SIZE_THRESHOLDS.WORK_END_HOUR).padStart(2, '0')}:00:00+09:00`);
    const events = [];

    for (const v of corpVehicles) {
      const vid = Number(v.id);
      const clipped = [];
      for (const [s, e] of rawByVehicle.get(vid) || []) {
        const cs = Math.max(s, dayStart);
        const ce = Math.min(e, dayEnd);
        if (ce > cs) clipped.push([cs, ce]);
      }
      const merged = mergeIntervals(clipped);
      let dayMs = 0;
      for (const [ms, me] of merged) {
        dayMs += me - ms;
        events.push([ms, 1]);
        events.push([me, -1]);
      }
      usedMsByVehicle.set(vid, usedMsByVehicle.get(vid) + dayMs);
    }

    // Sweep line: -1 before +1 at identical timestamp so touching intervals don't double-count
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let cur = 0;
    let dayPeak = 0;
    for (const [, delta] of events) {
      cur += delta;
      if (cur > dayPeak) dayPeak = cur;
    }
    if (dayPeak > maxConcurrentUsed) maxConcurrentUsed = dayPeak;
    if (fleetCount > 0 && dayPeak >= fleetCount) fullSaturationDays += 1;
  }

  const vehicleStats = corpVehicles
    .map((v) => {
      const usedHours = Math.round(((usedMsByVehicle.get(Number(v.id)) || 0) / 36e5) * 10) / 10;
      const utilizationPct = totalWorkHours > 0
        ? Math.round((usedHours / totalWorkHours) * 1000) / 10
        : 0;
      return {
        id: Number(v.id),
        model: String(v.model || '차량'),
        plate: String(v.plate || ''),
        usedHours,
        utilizationPct,
      };
    })
    .sort((a, b) => b.utilizationPct - a.utilizationPct || a.id - b.id);

  const avgUtilizationPct = vehicleStats.length > 0
    ? Math.round((vehicleStats.reduce((s, v) => s + v.utilizationPct, 0) / vehicleStats.length) * 10) / 10
    : 0;
  const peakSaturationPct = workdayCount > 0
    ? Math.round((fullSaturationDays / workdayCount) * 1000) / 10
    : 0;

  const lowUtilizationVehicles = vehicleStats.filter(
    (v) => v.utilizationPct < FLEET_SIZE_THRESHOLDS.LOW_UTILIZATION_PCT
  );

  let verdict = '현행 유지';
  if (fleetCount > 0 && peakSaturationPct >= FLEET_SIZE_THRESHOLDS.PEAK_SATURATION_DAY_PCT) {
    verdict = '증차 검토';
  } else if (fleetCount > 0 && lowUtilizationVehicles.length > 0) {
    verdict = '감차 검토';
  }

  return {
    month,
    fleetCount,
    workdayCount,
    workHoursPerDay: FLEET_SIZE_THRESHOLDS.WORK_HOURS_PER_DAY,
    maxConcurrentUsed,
    fullSaturationDays,
    peakSaturationPct,
    avgUtilizationPct,
    verdict,
    thresholds: { ...FLEET_SIZE_THRESHOLDS },
    vehicles: vehicleStats,
    topVehicles: vehicleStats.slice(0, 2),
    bottomVehicles: [...vehicleStats].reverse().slice(0, 2),
    lowUtilizationVehicles,
    source: isDemo ? '시연용 가상' : '실측',
  };
}

// ---------------- Tool 1 & 2: getPendingReviews / investigateTrip ----------------

export function runPendingReviewsTool(db, { month = null, vehicleId = null } = {}, aliasDriver = createDriverAliaser()) {
  const rows = listPendingReviewTrips(db, { month, vehicleId });
  const flagGroupMap = new Map();
  const readyTripIds = [];
  const flaggedTripIdSet = new Set();

  for (const row of rows) {
    const flags = row.flags_list || [];
    if (flags.length === 0 && row.review === 'pending') {
      readyTripIds.push(Number(row.id));
    } else {
      flaggedTripIdSet.add(Number(row.id));
      const codes = flags.length > 0 ? flags : ['ATTENTION'];
      for (const code of codes) {
        if (!flagGroupMap.has(code)) {
          flagGroupMap.set(code, {
            code,
            description: code === 'ATTENTION'
              ? '재확인 상태로 지정된 운행입니다.'
              : (FLAG_DESCRIPTIONS[code] || code),
            count: 0,
            tripIds: [],
          });
        }
        const entry = flagGroupMap.get(code);
        entry.count += 1;
        entry.tripIds.push(Number(row.id));
      }
    }
  }

  const flagGroups = [...flagGroupMap.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  return {
    month,
    vehicleId: vehicleId != null ? Number(vehicleId) : null,
    totalPendingCount: rows.length,
    flaggedTripCount: flaggedTripIdSet.size,
    flagGroups,
    readyGroup: {
      label: '검토 완료 가능',
      count: readyTripIds.length,
      tripIds: readyTripIds,
    },
    trips: rows.slice(0, 20).map((t) => ({
      tripId: Number(t.id),
      driverAlias: aliasDriver(t.driver),
      vehicle: `${t.model} (${t.plate})`,
      date: (t.start || '').slice(0, 10),
      km: t.km != null ? Number(t.km) : null,
      review: t.review,
      flags: t.flags_list || [],
    })),
    source: '실측',
  };
}

export function runInvestigateTripTool(db, { tripId } = {}, aliasDriver = createDriverAliaser()) {
  const id = Number(tripId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return {
      tripId: null,
      found: false,
      findings: [
        {
          kind: 'invalid_trip_id',
          detail: '조사할 운행 번호(예: 운행 12 조사해줘)를 함께 지정해 주세요.',
          refs: {},
        },
      ],
      source: '실측',
    };
  }

  const data = getTripInvestigationData(db, id);
  if (!data) {
    return {
      tripId: id,
      found: false,
      findings: [
        {
          kind: 'not_found',
          detail: `운행 #${id} 기록을 찾을 수 없습니다(404).`,
          refs: { tripId: id },
        },
      ],
      source: '실측',
    };
  }

  const {
    trip,
    prevTrip,
    nextTrip,
    linkedReservation,
    overlappingReservations,
    nearbyMaintenance,
    photos,
    duplicatePhotosAcrossTrips,
    warnings,
  } = data;

  const findings = [];

  // 1) ODO continuity with previous completed trip (or stored prev_arrival_odo)
  const expectedPrevOdo = prevTrip && prevTrip.odo2 != null
    ? Number(prevTrip.odo2)
    : trip.prev_arrival_odo != null
      ? Number(trip.prev_arrival_odo)
      : null;

  if (expectedPrevOdo != null && trip.odo1 != null && expectedPrevOdo !== Number(trip.odo1)) {
    const gap = Number(trip.odo1) - expectedPrevOdo;
    findings.push({
      kind: 'continuity_mismatch',
      detail: prevTrip
        ? `직전 운행(#${prevTrip.id}) 도착 ODO(${fmtNum(expectedPrevOdo)} km)와 현재 출발 ODO(${fmtNum(trip.odo1)} km)가 ${fmtNum(Math.abs(gap))} km 차이납니다.`
        : `직전 반납 ODO(${fmtNum(expectedPrevOdo)} km)와 현재 출발 ODO(${fmtNum(trip.odo1)} km)가 ${fmtNum(Math.abs(gap))} km 차이납니다.`,
      refs: {
        ...(prevTrip ? { prevTripId: Number(prevTrip.id) } : {}),
        prevOdo2: expectedPrevOdo,
        odo1: Number(trip.odo1),
        gap,
      },
    });
  }

  // 2) ODO continuity with next completed trip
  if (nextTrip && trip.odo2 != null && nextTrip.odo1 != null && Number(trip.odo2) !== Number(nextTrip.odo1)) {
    const gap = Number(nextTrip.odo1) - Number(trip.odo2);
    findings.push({
      kind: 'next_continuity_mismatch',
      detail: `현재 도착 ODO(${fmtNum(trip.odo2)} km)와 다음 운행(#${nextTrip.id}) 출발 ODO(${fmtNum(nextTrip.odo1)} km)가 ${fmtNum(Math.abs(gap))} km 차이납니다.`,
      refs: {
        nextTripId: Number(nextTrip.id),
        odo2: Number(trip.odo2),
        nextOdo1: Number(nextTrip.odo1),
        gap,
      },
    });
  }

  // 3) Linked reservation and overlapping reservations
  if (overlappingReservations.length > 0) {
    const resIds = overlappingReservations.map((r) => Number(r.id));
    findings.push({
      kind: 'reservation_overlap',
      detail: `같은 차량에 운행 시각과 겹치는 예약 ${resIds.length}건(#${resIds.join(', #')})이 있습니다.`,
      refs: { reservationIds: resIds },
    });
  }
  if (linkedReservation && trip.start && trip.stop && (trip.start < linkedReservation.start || trip.stop > linkedReservation.stop)) {
    findings.push({
      kind: 'reservation_time_mismatch',
      detail: `연결 예약(#${linkedReservation.id}) 시간대를 벗어난 운행 시각이 기록되어 있습니다.`,
      refs: { reservationId: Number(linkedReservation.id) },
    });
  }

  // 4) Nearby maintenance records (±3 days)
  for (const m of nearbyMaintenance) {
    findings.push({
      kind: 'maintenance_nearby',
      detail: `${m.service_date}에 ${m.item_label} 정비(ODO ${fmtNum(m.odo_at_service)} km, 비용 ${fmtWon(m.cost)})가 기록되어 있습니다.`,
      refs: {
        maintenanceId: Number(m.id),
        serviceDate: m.service_date,
        odoAtService: Number(m.odo_at_service),
        cost: Number(m.cost),
      },
    });
  }

  // 5) Same photo hash within trip and across trips
  const startPhoto = [...photos].reverse().find((p) => p.kind === 'start') || null;
  const endPhoto = [...photos].reverse().find((p) => p.kind === 'end') || null;
  if (startPhoto && endPhoto && startPhoto.sha && startPhoto.sha === endPhoto.sha) {
    findings.push({
      kind: 'same_photo_hash',
      detail: `출발 사진(#${startPhoto.id})과 도착 사진(#${endPhoto.id})의 해시가 동일합니다.`,
      refs: { photoIds: [Number(startPhoto.id), Number(endPhoto.id)] },
    });
  }
  if (duplicatePhotosAcrossTrips.length > 0) {
    const otherTripIds = [...new Set(duplicatePhotosAcrossTrips.map((p) => Number(p.trip)))];
    const otherPhotoIds = duplicatePhotosAcrossTrips.map((p) => Number(p.id));
    findings.push({
      kind: 'duplicate_photo_across_trips',
      detail: `다른 운행(#${otherTripIds.join(', #')})과 동일한 사진 해시가 재사용되었습니다.`,
      refs: { otherTripIds, photoIds: otherPhotoIds },
    });
  }

  // 6) Existing flags & warnings
  for (const w of warnings) {
    findings.push({
      kind: 'flag',
      code: w.code,
      detail: w.message,
      refs: { tripId: Number(trip.id), code: w.code },
    });
  }

  return {
    tripId: Number(trip.id),
    found: true,
    trip: {
      id: Number(trip.id),
      driverAlias: aliasDriver(trip.driver),
      vehicle: `${trip.model} (${trip.plate})`,
      isPersonal: Boolean(trip.is_personal),
      start: trip.start,
      stop: trip.stop,
      odo1: trip.odo1 != null ? Number(trip.odo1) : null,
      odo2: trip.odo2 != null ? Number(trip.odo2) : null,
      km: trip.km != null ? Number(trip.km) : null,
      review: trip.review,
      flags: splitFlags(trip.flags),
      linkedReservationId: linkedReservation ? Number(linkedReservation.id) : null,
    },
    continuity: {
      prevTripId: prevTrip ? Number(prevTrip.id) : null,
      prevOdo2: expectedPrevOdo,
      nextTripId: nextTrip ? Number(nextTrip.id) : null,
      nextOdo1: nextTrip?.odo1 != null ? Number(nextTrip.odo1) : null,
    },
    findings,
    source: '실측',
  };
}

// ---------------- Tool Runners for operatingCost / fuelPrices / fleetSize ----------------

function runMonthlyCostTool({ db, month, settings }) {
  const isDemo = settings.mode === 'demo';
  const prevMonth = shiftMonthStr(month, -1);

  if (isDemo) {
    const demo = createDemoScenarioData(month, settings.demoOptions);
    const vMap = new Map(demo.vehicles.map((v) => [v.id, v]));
    const manualCosts = settings.manualCosts && Object.keys(settings.manualCosts).length > 0
      ? { ...demo.manualCosts, ...settings.manualCosts }
      : demo.manualCosts;
    const summary = computeMonthlyOperatingCost({
      month,
      trips: demo.trips,
      prevTrips: [],
      maintenanceRecords: demo.maintenanceRecords,
      vehicleMap: vMap,
      personalRate: 190,
      manualCosts,
      isDemo: true,
    });
    return {
      month,
      mode: 'demo',
      totalLabel: summary.totalLabel,
      totalOperatingCost: summary.totalOperatingCost,
      corporateOperatingCost: summary.corporateOperatingCost,
      personalReimbursement: summary.personalReimbursement,
      corporateKm: summary.corporateKm,
      costPerKm: summary.costPerKm,
      zeroKmExcludedCount: summary.zeroKmExcludedCount,
      prevTotal: summary.prevTotal,
      prevDelta: summary.prevDelta,
      prevDeltaPct: summary.prevDeltaPct,
      isPartial: summary.isPartial,
      missingItems: summary.missingItems,
      categories: summary.categories.map((c) => ({
        key: c.key,
        label: c.label,
        amount: c.amount,
        source: normalizeSource(c.sourceTag, '시연용 가상'),
      })),
      prevCategories: null,
      categoryDeltas: null,
      source: '시연용 가상',
    };
  }

  const live = loadLiveOperationalData(db, month);
  const vMap = new Map(live.vehicles.map((v) => [v.id, v]));
  const manualCosts = settings.manualCosts || {};
  const prevManualCosts = settings.prevManualCosts || {};

  const summary = computeMonthlyOperatingCost({
    month,
    trips: live.trips,
    prevTrips: live.prevTrips,
    maintenanceRecords: live.maintenanceRecords,
    vehicleMap: vMap,
    personalRate: live.personalRate,
    manualCosts,
    isDemo: false,
  });

  const hasPrevManual = Object.values(prevManualCosts).some((v) => v !== '' && v != null);
  const prevMaint = live.maintenanceRecords.filter((r) => String(r.date || '').startsWith(prevMonth));
  let prevCategories = null;
  let categoryDeltas = null;

  if (live.prevTrips.length > 0 || prevMaint.length > 0 || hasPrevManual) {
    const prevSummary = computeMonthlyOperatingCost({
      month: prevMonth,
      trips: live.prevTrips,
      prevTrips: [],
      maintenanceRecords: live.maintenanceRecords,
      vehicleMap: vMap,
      personalRate: live.prevPersonalRate,
      manualCosts: prevManualCosts,
      isDemo: false,
    });
    prevCategories = prevSummary.categories.map((c) => ({
      key: c.key,
      label: c.label,
      amount: c.amount,
    }));
    const prevMap = new Map(prevCategories.map((c) => [c.key, c.amount]));
    categoryDeltas = summary.categories
      .map((c) => {
        const prevAmt = prevMap.get(c.key) || 0;
        return {
          key: c.key,
          label: c.label,
          current: c.amount,
          prev: prevAmt,
          delta: c.amount - prevAmt,
          source: normalizeSource(c.sourceTag, '실측'),
        };
      })
      .filter((d) => d.delta !== 0)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  }

  return {
    month,
    mode: 'live',
    totalLabel: summary.totalLabel,
    totalOperatingCost: summary.totalOperatingCost,
    corporateOperatingCost: summary.corporateOperatingCost,
    personalReimbursement: summary.personalReimbursement,
    corporateKm: summary.corporateKm,
    costPerKm: summary.costPerKm,
    zeroKmExcludedCount: summary.zeroKmExcludedCount,
    prevTotal: summary.prevTotal,
    prevDelta: summary.prevDelta,
    prevDeltaPct: summary.prevDeltaPct,
    isPartial: summary.isPartial,
    missingItems: summary.missingItems,
    categories: summary.categories.map((c) => ({
      key: c.key,
      label: c.label,
      amount: c.amount,
      source: normalizeSource(c.sourceTag, '실측'),
    })),
    prevCategories,
    categoryDeltas,
    source: summary.isPartial ? '관리자 입력' : '실측',
  };
}

function runOptimizeDispatchTool({ db, month, settings }) {
  const isDemo = settings.mode === 'demo';
  let dr;
  if (isDemo) {
    const demo = createDemoScenarioData(month, settings.demoOptions);
    dr = optimizeDispatch({
      trips: demo.trips,
      vehicles: demo.vehicles,
      reservations: demo.reservations,
      maintenanceRecords: demo.maintenanceRecords,
      vehicleSpecOverrides: settings.vehicleSpecOverrides,
      fuelPrices: settings.fuelPrices || demo.fuelPrices,
      includePendingReview: false,
    });
  } else {
    const live = loadLiveOperationalData(db, month);
    dr = optimizeDispatch({
      trips: live.trips,
      vehicles: live.vehicles,
      reservations: live.reservations,
      maintenanceRecords: live.maintenanceRecords,
      vehicleSpecOverrides: settings.vehicleSpecOverrides,
      fuelPrices: settings.fuelPrices,
      includePendingReview: settings.includePendingReview,
    });
  }

  const changedRows = dr.changedRows || [];
  const hasSwaps = changedRows.length > 0;
  const beforeTotal = hasSwaps ? dr.swappedBeforeWon : dr.totalBeforeWon;
  const afterTotal = hasSwaps ? dr.swappedAfterWon : dr.totalAfterWon;
  const saving = hasSwaps ? dr.swappedSavingsWon : dr.savingsWon;
  const savingPct = beforeTotal > 0 ? (hasSwaps ? dr.swappedSavingsPct : dr.totalSavingsPct) : null;

  return {
    month,
    beforeTotal,
    afterTotal,
    saving,
    savingPct,
    swapsCount: changedRows.length,
    swappedPairCount: dr.swappedPairCount || 0,
    swappedKm: dr.swappedKm || 0,
    swaps: changedRows.map((row, idx) => ({
      label: safeSwapLabel(row, idx),
      km: Number(row.distanceKm || 0),
      fromModel: row.beforeVehicle?.model || '차량',
      fromPlate: row.beforeVehicle?.plate || '',
      toModel: row.afterVehicle?.model || '차량',
      toPlate: row.afterVehicle?.plate || '',
      delta: Number(row.deltaWon || 0),
    })),
    blocked: aggregateByReason(dr.blockedPairs || []),
    excluded: dr.excludedSummary || aggregateByReason(dr.excluded || []),
    fuelPrices: settings.fuelPrices,
    source: '추정',
  };
}

function runRecommendVehicleTool({ db, month, settings, args }) {
  const isDemo = settings.mode === 'demo';
  let vehicles;
  let reservations;
  let trips;
  if (isDemo) {
    const demo = createDemoScenarioData(month, settings.demoOptions);
    vehicles = demo.vehicles;
    reservations = demo.reservations;
    trips = demo.trips;
  } else {
    const live = loadLiveOperationalData(db, month);
    vehicles = live.vehicles;
    reservations = live.reservations;
    trips = live.trips;
  }

  const rec = recommendVehicleForReservation({
    startIso: args.start,
    stopIso: args.stop,
    destination: args.destination || '',
    inputDistanceKm: args.roundTripKm ?? null,
    vehicles,
    reservations,
    trips,
    vehicleSpecOverrides: settings.vehicleSpecOverrides,
    fuelPrices: settings.fuelPrices,
  });

  return {
    start: args.start,
    stop: args.stop,
    destination: args.destination || null,
    distanceKm: rec.distanceKm,
    distanceSource: rec.distanceSource,
    recommended: rec.recommended
      ? {
          model: rec.recommended.vehicle.model,
          plate: rec.recommended.vehicle.plate,
          fuelType: rec.recommended.spec.fuelType,
          efficiency: rec.recommended.spec.efficiency,
          estimatedCostWon: rec.recommended.estimatedCostWon,
        }
      : null,
    comparedTo: rec.comparedTo
      ? {
          model: rec.comparedTo.vehicle.model,
          plate: rec.comparedTo.vehicle.plate,
          efficiency: rec.comparedTo.spec.efficiency,
          estimatedCostWon: rec.comparedTo.estimatedCostWon,
        }
      : null,
    savingsWon: rec.savingsWon || 0,
    availableCount: (rec.options || []).length,
    options: (rec.options || []).slice(0, 5).map((o) => ({
      model: o.vehicle.model,
      plate: o.vehicle.plate,
      efficiency: o.spec.efficiency,
      estimatedCostWon: o.estimatedCostWon,
    })),
    source: '추정',
  };
}

function runFleetSizeTool({ db, month, settings }) {
  const isDemo = settings.mode === 'demo';
  if (isDemo) {
    const demo = createDemoScenarioData(month, settings.demoOptions);
    return analyzeFleetSize({
      month,
      vehicles: demo.vehicles,
      trips: demo.trips,
      reservations: demo.reservations,
      isDemo: true,
    });
  }
  const live = loadLiveOperationalData(db, month);
  return analyzeFleetSize({
    month,
    vehicles: live.vehicles,
    trips: live.trips,
    reservations: live.reservations,
    isDemo: false,
  });
}

// ---------------- Tool Call Summary Formatter ----------------

function summarizeToolCall(name, args, result) {
  switch (name) {
    case 'computeMonthlyOperatingCost':
      return `${result.month} ${result.totalLabel} ${fmtWon(result.totalOperatingCost)} · km당 ${result.costPerKm != null ? `${fmtNum(result.costPerKm)}원` : '산출 불가'}`;
    case 'optimizeDispatch':
      return result.swapsCount > 0
        ? `교환 ${result.swapsCount}건 · 추정 절감 ${fmtWon(result.saving)}${result.savingPct != null ? ` (${result.savingPct}%)` : ''}`
        : `교환 가능 0건 · 차단 ${result.blocked.reduce((s, b) => s + b.count, 0)}건`;
    case 'getPendingReviews':
      return `미확인 ${result.totalPendingCount}건 (플래그 ${result.flaggedTripCount}건 · 검토 완료 가능 ${result.readyGroup.count}건)`;
    case 'investigateTrip':
      return result.found
        ? `운행 #${result.tripId} 교차 조사 · 확인 항목 ${result.findings.length}건`
        : `운행 #${result.tripId ?? '-'} 미발견`;
    case 'recommendVehicleForReservation':
      return result.recommended
        ? `추천 ${result.recommended.model} (${result.recommended.plate})${result.recommended.estimatedCostWon != null ? ` · 추정 ${fmtWon(result.recommended.estimatedCostWon)}` : ''}`
        : '가용 법인차 없음';
    case 'getFuelPrices':
      return `${result.regionName} 휘발유 ${fmtWon(result.prices?.gasoline)}/L · 경유 ${fmtWon(result.prices?.diesel)}/L`;
    case 'analyzeFleetSize':
      return `보유 ${result.fleetCount}대 · 평균 가동률 ${result.avgUtilizationPct}% · 판단: ${result.verdict}`;
    default:
      return '조회 완료';
  }
}

// ---------------- Deterministic Template Answer Builder (§3 format) ----------------

function addUniqueAction(actions, act) {
  const key = `${act.tab}:${act.tripId ?? ''}:${act.label}`;
  if (!actions.some((x) => `${x.tab}:${x.tripId ?? ''}:${x.label}` === key)) {
    actions.push(act);
  }
}

export function buildTemplateReply({ routeInfo, month, resultsByTool, toolCalls }) {
  const paragraphs = [];
  const points = [];
  const actions = [];
  const followUps = [];

  if (routeInfo.isWriteRequest) {
    paragraphs.push('AI 운영 도우미는 읽기 전용이라 기록 저장·승인·예약 변경을 직접 수행하지 않습니다. 아래 화면 이동 버튼을 눌러 직접 처리해 주세요.');
  }

  // No matched tools -> guide to available chips
  if (toolCalls.length === 0) {
    paragraphs.push(
      `질문 의도를 정확히 찾지 못했습니다. 아래 예시처럼 운영비 원인, 배차 절감, 미확인 기록 정리, 운행 번호 조사, 차량 추천, 유가, 증차·감차 판단을 질문해 보세요.`
    );
    return {
      answer: paragraphs.join('\n'),
      points: RECOMMENDED_CHIPS.slice(0, 5).map((chip, idx) => ({
        label: `추천 질문 ${idx + 1}`,
        value: chip,
        source: '실측',
      })),
      actions: [
        { label: '월간 운영비 보기', tab: 'monthly' },
        { label: '배차 비교에서 보기', tab: 'dispatch' },
      ],
      toolCalls,
      followUps: [],
    };
  }

  const monthly = resultsByTool.computeMonthlyOperatingCost || null;
  const dispatch = resultsByTool.optimizeDispatch || null;
  const pending = resultsByTool.getPendingReviews || null;
  const inv = resultsByTool.investigateTrip || null;
  const rec = resultsByTool.recommendVehicleForReservation || null;
  const fuel = resultsByTool.getFuelPrices || null;
  const fleet = resultsByTool.analyzeFleetSize || null;

  // 1) Gap check mode ("빠진 데이터 점검")
  if (routeInfo.isGapCheck && monthly) {
    const missing = monthly.missingItems || [];
    const excluded = dispatch?.excluded || [];
    const lines = [];
    if (missing.length === 0 && excluded.length === 0 && monthly.zeroKmExcludedCount === 0) {
      lines.push(`${fmtMonthLabel(monthly.month)} 기준으로 미입력 비용 항목과 배차 계산 제외 운행이 없어 데이터가 모두 갖춰져 있습니다.`);
    } else {
      lines.push(
        missing.length > 0
          ? `${fmtMonthLabel(monthly.month)} 미입력 비용 항목은 ${missing.join(', ')}이며, 현재 합계는 ${monthly.totalLabel}(${fmtWon(monthly.totalOperatingCost)})입니다.`
          : `${fmtMonthLabel(monthly.month)} 월간 운영비의 모든 비용 항목이 입력되어 있습니다.`
      );
      if (excluded.length > 0) {
        lines.push(`배차 비교 계산에서 제외된 운행은 ${excluded.map((e) => `${e.reason} ${fmtNum(e.count)}건`).join(', ')}입니다.`);
      }
      if (monthly.zeroKmExcludedCount > 0) {
        lines.push(`주행거리 0 km 운행 ${fmtNum(monthly.zeroKmExcludedCount)}건은 법인차 km당 비용에서 제외되었습니다.`);
      }
    }
    paragraphs.push(lines.join('\n'));
    points.push({ label: '미입력 비용 항목', value: missing.length > 0 ? missing.join(', ') : '없음', source: '관리자 입력' });
    points.push({
      label: '배차 계산 제외 운행',
      value: excluded.length > 0 ? excluded.map((e) => `${e.reason} ${fmtNum(e.count)}건`).join(', ') : '0건',
      source: monthly.source,
    });
    points.push({ label: '0 km 제외 운행', value: `${fmtNum(monthly.zeroKmExcludedCount)}건`, source: monthly.source });
    addUniqueAction(actions, { label: '월간 비용 입력', tab: 'monthly' });
    addUniqueAction(actions, { label: '연비·유가 상세', tab: 'dispatch' });
  } else {
    // 2) Monthly operating cost cause / summary / per_km (§3 exact format!)
    if (monthly) {
      if (routeInfo.isPerKm && !dispatch) {
        const perKmLines = [
          monthly.costPerKm != null
            ? `${fmtMonthLabel(monthly.month)} 법인차 km당 비용은 ${fmtNum(monthly.costPerKm)}원/km입니다. (법인 운영비 ${fmtWon(monthly.corporateOperatingCost)} ÷ 유효 주행거리 ${fmtNum(monthly.corporateKm)} km)`
            : `${fmtMonthLabel(monthly.month)} 법인차 유효 주행거리가 없어 km당 비용은 산출 불가입니다.`,
          `주행거리 0 km 운행 ${fmtNum(monthly.zeroKmExcludedCount)}건과 개인차 출장 정산액 ${fmtWon(monthly.personalReimbursement)}은 법인차 km당 비용에서 제외했습니다.`,
        ];
        paragraphs.push(perKmLines.join('\n'));
        points.push({
          label: '법인차 km당 비용',
          value: monthly.costPerKm != null ? `${fmtNum(monthly.costPerKm)}원/km` : '산출 불가',
          source: monthly.source,
        });
        points.push({ label: '법인 운영비', value: fmtWon(monthly.corporateOperatingCost), source: monthly.source });
        points.push({ label: '법인 유효 주행거리', value: `${fmtNum(monthly.corporateKm)} km`, source: monthly.source });
        points.push({ label: '개인차 정산액 (제외)', value: fmtWon(monthly.personalReimbursement), source: monthly.source });
        addUniqueAction(actions, { label: '월간 운영비 보기', tab: 'monthly' });
      } else {
        const lines = [];
        if (monthly.prevTotal != null && monthly.prevDelta != null) {
          const dir = monthly.prevDelta > 0 ? '증가' : monthly.prevDelta < 0 ? '감소' : '동일';
          lines.push(
            monthly.prevDelta === 0
              ? `이번 달 운영비는 전월(${fmtWon(monthly.prevTotal)})과 동일한 ${fmtWon(monthly.totalOperatingCost)}입니다.`
              : `이번 달 운영비는 전월 대비 ${fmtWon(Math.abs(monthly.prevDelta))} ${dir}했습니다.`
          );
        } else {
          lines.push(`전월 자료 없음 (이번 달 ${monthly.totalLabel}: ${fmtWon(monthly.totalOperatingCost)}).`);
        }

        if (Array.isArray(monthly.categoryDeltas) && monthly.categoryDeltas.length > 0) {
          for (const d of monthly.categoryDeltas.slice(0, 3)) {
            lines.push(`- ${d.label} ${d.delta > 0 ? '증가' : '감소'} ${fmtWon(Math.abs(d.delta))}`);
          }
        } else {
          const topCats = [...(monthly.categories || [])]
            .filter((c) => c.amount > 0)
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 3);
          for (const c of topCats) {
            lines.push(`- ${c.label} ${fmtWon(c.amount)}`);
          }
        }

        paragraphs.push(lines.join('\n'));

        points.push({ label: monthly.totalLabel, value: fmtWon(monthly.totalOperatingCost), source: monthly.source });
        if (monthly.prevDelta != null) {
          const sign = monthly.prevDelta > 0 ? '+' : monthly.prevDelta < 0 ? '-' : '';
          const pct = monthly.prevDeltaPct != null ? ` (${monthly.prevDeltaPct > 0 ? '+' : ''}${monthly.prevDeltaPct}%)` : '';
          points.push({ label: '전월 대비', value: `${sign}${fmtWon(Math.abs(monthly.prevDelta))}${pct}`, source: monthly.source });
        }
        points.push({
          label: '법인차 km당 비용',
          value: monthly.costPerKm != null ? `${fmtNum(monthly.costPerKm)}원/km` : '산출 불가',
          source: monthly.source,
        });
        addUniqueAction(actions, { label: '월간 운영비 보기', tab: 'monthly' });
      }
    }

    // 3) Dispatch optimization (§3 exact format!)
    if (dispatch) {
      const lines = [];
      if (dispatch.swapsCount > 0) {
        lines.push(
          `장거리 출장에 연비가 낮은 차량이 배정된 사례가 ${fmtNum(dispatch.swapsCount)}건 발견됐습니다. 기존 예약 조건을 유지하면서 배차를 변경하면 약 ${fmtWon(dispatch.saving)}의 유류비 절감 가능성이 있습니다(추정).`
        );
        lines.push(`관련 출장 ${fmtNum(dispatch.swapsCount)}건과 변경안을 준비했습니다.`);
      } else {
        const topBlocked = (dispatch.blocked || []).slice(0, 2);
        const blockLine = topBlocked.length > 0
          ? ` 주요 차단 사유: ${topBlocked.map((b) => `${b.reason} ${fmtNum(b.count)}건`).join(', ')}.`
          : '';
        lines.push(`현재 조건에서 바꿀 수 있는 배차가 없습니다.${blockLine}`);
      }
      paragraphs.push(lines.join('\n'));

      points.push({
        label: '배차 변경 추정 절감액',
        value: dispatch.beforeTotal > 0 && dispatch.savingPct != null
          ? `${fmtWon(dispatch.saving)} (${dispatch.savingPct}%)`
          : `${fmtWon(dispatch.saving)} (산출 불가)`,
        source: '추정',
      });
      if (dispatch.swapsCount > 0) {
        points.push({
          label: '교환 전 → 후 유류비',
          value: `${fmtWon(dispatch.beforeTotal)} → ${fmtWon(dispatch.afterTotal)}`,
          source: '추정',
        });
      }
      addUniqueAction(actions, { label: '배차 비교에서 보기', tab: 'dispatch' });
    }
  }

  // 4) Pending reviews
  if (pending) {
    const lines = [];
    if (pending.totalPendingCount === 0) {
      lines.push(`${fmtMonthLabel(pending.month || month)} 기준으로 미확인 운행 기록이 없습니다.`);
    } else {
      lines.push(
        `미확인 운행 기록은 총 ${fmtNum(pending.totalPendingCount)}건입니다. 플래그가 없는 검토 완료 가능 운행은 ${fmtNum(pending.readyGroup.count)}건, 확인이 필요한 플래그 운행은 ${fmtNum(pending.flaggedTripCount)}건입니다.`
      );
      for (const grp of pending.flagGroups.slice(0, 4)) {
        lines.push(`- ${grp.code} (${grp.description}): ${fmtNum(grp.count)}건 (운행 #${grp.tripIds.slice(0, 3).join(', #')})`);
      }
    }
    paragraphs.push(lines.join('\n'));

    points.push({ label: '전체 미확인 운행', value: `${fmtNum(pending.totalPendingCount)}건`, source: '실측' });
    points.push({ label: '검토 완료 가능', value: `${fmtNum(pending.readyGroup.count)}건`, source: '실측' });
    for (const grp of pending.flagGroups.slice(0, 3)) {
      points.push({ label: `플래그 · ${grp.code}`, value: `${fmtNum(grp.count)}건`, source: '실측' });
      for (const tid of grp.tripIds.slice(0, 2)) {
        if (followUps.length < 5 && !followUps.some((f) => f.tripId === tid)) {
          followUps.push({ tripId: tid, label: `이 운행 조사 (#${tid})`, query: `운행 ${tid} 조사해줘` });
        }
      }
    }
    if (followUps.length === 0 && pending.readyGroup.tripIds.length > 0) {
      const firstId = pending.readyGroup.tripIds[0];
      followUps.push({ tripId: firstId, label: `이 운행 조사 (#${firstId})`, query: `운행 ${firstId} 조사해줘` });
    }

    addUniqueAction(actions, { label: '검토 화면에서 열기', tab: 'review' });
    const firstFlaggedId = pending.flagGroups[0]?.tripIds[0] ?? pending.readyGroup.tripIds[0];
    if (firstFlaggedId != null) {
      addUniqueAction(actions, { label: `운행 #${firstFlaggedId} 검토 열기`, tab: 'review', tripId: firstFlaggedId });
    }
  }

  // 5) Investigate single trip
  if (inv) {
    if (!inv.found) {
      paragraphs.push(inv.findings[0]?.detail || '요청하신 운행 기록을 찾을 수 없습니다.');
      points.push({
        label: '조회 운행',
        value: inv.tripId != null ? `#${inv.tripId} (없음)` : '미지정',
        source: '실측',
      });
      addUniqueAction(actions, { label: '검토 화면에서 열기', tab: 'review' });
    } else {
      const t = inv.trip;
      const lines = [
        `운행 #${t.id}(${t.vehicle}, ${t.driverAlias}, 주행거리 ${t.km != null ? `${fmtNum(t.km)} km` : '-'}) 교차 조사 결과입니다.`,
      ];
      if (inv.findings.length === 0) {
        lines.push('직전·다음 운행 ODO 연속성, 예약 충돌, 정비 일정, 사진 해시에서 특이사항이 발견되지 않았습니다.');
      } else {
        for (const f of inv.findings.slice(0, 5)) {
          lines.push(`- ${f.detail}`);
        }
      }
      paragraphs.push(lines.join('\n'));

      points.push({ label: '차량 · 운전자', value: `${t.vehicle} · ${t.driverAlias}`, source: '실측' });
      points.push({
        label: '계기판 ODO',
        value: t.odo1 != null && t.odo2 != null ? `${fmtNum(t.odo1)} → ${fmtNum(t.odo2)} km` : '미기록',
        source: '실측',
      });
      points.push({ label: '교차 조사 특이사항', value: `${fmtNum(inv.findings.length)}건`, source: '실측' });
      addUniqueAction(actions, { label: '검토 화면에서 열기', tab: 'review', tripId: t.id });
    }
  }

  // 6) Recommend vehicle for reservation
  if (rec) {
    if (!rec.recommended) {
      paragraphs.push('요청하신 시간대에 예약 가능한 기준연비 등록 법인차량이 없습니다.');
      points.push({ label: '가용 법인차', value: '0대', source: '추정' });
    } else {
      const r = rec.recommended;
      const distText = rec.distanceKm != null ? `왕복 ${fmtNum(rec.distanceKm)} km 기준` : '연비 기준';
      const costText = r.estimatedCostWon != null ? `예상 유류비는 약 ${fmtWon(r.estimatedCostWon)}(추정)` : `기준연비 ${r.efficiency} km/L`;
      const saveText = rec.comparedTo && rec.savingsWon > 0
        ? ` ${rec.comparedTo.model}(${rec.comparedTo.efficiency} km/L) 대비 약 ${fmtWon(rec.savingsWon)} 절감으로 추정됩니다.`
        : '';
      paragraphs.push(
        `${distText} 가장 경제적인 가용 차량은 ${r.model}(${r.plate}, ${r.efficiency} km/L)이며, ${costText}입니다.${saveText}`
      );
      points.push({ label: '추천 차량', value: `${r.model} (${r.plate})`, source: '추정' });
      if (r.estimatedCostWon != null) {
        points.push({ label: '예상 유류비', value: fmtWon(r.estimatedCostWon), source: '추정' });
      }
      if (rec.savingsWon > 0) {
        points.push({ label: '비교 차량 대비 절감', value: fmtWon(rec.savingsWon), source: '추정' });
      }
      if (rec.distanceKm != null) {
        points.push({ label: '적용 거리', value: `${fmtNum(rec.distanceKm)} km`, source: '추정' });
      }
    }
    addUniqueAction(actions, { label: '차량 예약 화면으로', tab: 'reservation' });
  }

  // 7) Fuel prices
  if (fuel) {
    const modeLabel = fuel.live ? '오피넷 실시간' : '공시 참고가(추정)';
    paragraphs.push(
      `${fuel.regionName} ${modeLabel} 기준 유가는 휘발유 ${fmtWon(fuel.prices?.gasoline)}/L, 경유 ${fmtWon(fuel.prices?.diesel)}/L, LPG ${fmtWon(fuel.prices?.lpg)}/L입니다. (기준일: ${fuel.tradeDate || '-'})`
    );
    points.push({ label: '휘발유', value: `${fmtWon(fuel.prices?.gasoline)}/L`, source: fuel.source });
    points.push({ label: '경유', value: `${fmtWon(fuel.prices?.diesel)}/L`, source: fuel.source });
    points.push({ label: 'LPG', value: `${fmtWon(fuel.prices?.lpg)}/L`, source: fuel.source });
    addUniqueAction(actions, { label: '배차 비교에서 유가 보기', tab: 'dispatch' });
  }

  // 8) Fleet size analysis (증차·감차 판단)
  if (fleet) {
    const th = fleet.thresholds;
    const lines = [
      `${fmtMonthLabel(fleet.month)} 법인차 ${fmtNum(fleet.fleetCount)}대 분석 결과 판단은 '${fleet.verdict}'입니다. (평균 가동률 ${fleet.avgUtilizationPct}%, 일별 최대 동시 사용 ${fmtNum(fleet.maxConcurrentUsed)}대 / 보유 ${fmtNum(fleet.fleetCount)}대, 만석일 ${fmtNum(fleet.fullSaturationDays)}/${fmtNum(fleet.workdayCount)}일 · ${fleet.peakSaturationPct}%)`,
    ];
    if (fleet.topVehicles.length > 0) {
      lines.push(`- 가동률 상위: ${fleet.topVehicles.map((v) => `${v.model}(${v.plate}) ${v.utilizationPct}%`).join(', ')}`);
    }
    if (fleet.bottomVehicles.length > 0) {
      lines.push(`- 가동률 하위: ${fleet.bottomVehicles.map((v) => `${v.model}(${v.plate}) ${v.utilizationPct}%`).join(', ')}`);
    }
    lines.push(
      `판단 기준: 평일 ${th.WORK_START_HOUR}–${th.WORK_END_HOUR}시 기준, 동시 사용이 보유 대수에 도달한 날이 월 업무일의 ${th.PEAK_SATURATION_DAY_PCT}% 이상이면 증차 검토, 가동률 ${th.LOW_UTILIZATION_PCT}% 미만 차량이 있으면 감차 검토, 그 외는 현행 유지입니다.`
    );
    paragraphs.push(lines.join('\n'));

    points.push({ label: '차량 대수 판단', value: fleet.verdict, source: fleet.source });
    points.push({ label: '평균 가동률', value: `${fleet.avgUtilizationPct}%`, source: fleet.source });
    points.push({
      label: '최대 동시 사용 / 만석일',
      value: `${fmtNum(fleet.maxConcurrentUsed)}대 / ${fmtNum(fleet.fullSaturationDays)}일 (${fleet.peakSaturationPct}%)`,
      source: fleet.source,
    });
    if (fleet.lowUtilizationVehicles.length > 0) {
      points.push({
        label: `가동률 ${th.LOW_UTILIZATION_PCT}% 미만 차량`,
        value: fleet.lowUtilizationVehicles.map((v) => `${v.model} ${v.utilizationPct}%`).join(', '),
        source: fleet.source,
      });
    }
    addUniqueAction(actions, { label: '월간 운영비 보기', tab: 'monthly' });
    addUniqueAction(actions, { label: '차량 예약 현황 보기', tab: 'reservation' });
  }

  return {
    answer: paragraphs.join('\n\n'),
    points: points.slice(0, 10),
    actions: actions.slice(0, 5),
    toolCalls,
    followUps,
  };
}

// ---------------- Number Grounding Verification ----------------

export function collectAllowedNumbers(toolResults, extraContext = {}) {
  const signed = new Set();
  const unsigned = new Set();

  function addNumber(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return;
    const variants = [n, Math.round(n), Number(n.toFixed(1))];
    for (const v of variants) {
      const norm = Object.is(v, -0) ? 0 : v;
      signed.add(String(norm));
      unsigned.add(String(Math.abs(norm)));
    }
  }

  function addDatesFromString(str) {
    if (typeof str !== 'string') return;
    const dateRe = /\b(20\d{2})-(\d{2})(?:-(\d{2}))?\b/g;
    let m;
    while ((m = dateRe.exec(str)) !== null) {
      addNumber(Number(m[1]));
      addNumber(Number(m[2]));
      if (m[3]) addNumber(Number(m[3]));
    }
  }

  function addDigitsFromIdentifier(str) {
    if (typeof str !== 'string') return;
    const re = /\d+/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      addNumber(Number(m[0]));
    }
  }

  const IDENTIFIER_KEYS = new Set(['plate', 'fromPlate', 'toPlate', 'vehicle', 'driverAlias']);

  function walk(node, keyName = '') {
    if (node == null) return;
    if (typeof node === 'number') {
      addNumber(node);
      return;
    }
    if (typeof node === 'string') {
      addDatesFromString(node);
      if (IDENTIFIER_KEYS.has(keyName)) {
        addDigitsFromIdentifier(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, keyName);
      return;
    }
    if (typeof node === 'object') {
      for (const [k, val] of Object.entries(node)) walk(val, k);
    }
  }

  walk(toolResults);
  walk(extraContext);

  return { signed, unsigned };
}

function normalizeDigits(text) {
  return String(text || '')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/，/g, ',')
    .replace(/．/g, '.')
    .replace(/[－−]/g, '-');
}

export function extractNumbersFromText(text) {
  const normalized = normalizeDigits(text);
  const results = [];
  const re = /\d+(?:,\d+)*(?:\.\d+)?/g;
  let match;
  while ((match = re.exec(normalized)) !== null) {
    const raw = match[0];
    const idx = match.index;
    const prev = idx > 0 ? normalized[idx - 1] : '';
    const prev2 = idx > 1 ? normalized[idx - 2] : '';
    const isUnaryMinus = prev === '-' && (idx === 1 || /[\s([{:·,]/.test(prev2));
    const cleaned = raw.replace(/,/g, '');
    const num = Number(cleaned);
    if (!Number.isFinite(num)) {
      results.push({ raw, signed: isUnaryMinus, value: NaN });
      continue;
    }
    results.push({
      raw,
      signed: isUnaryMinus,
      value: isUnaryMinus ? -num : num,
    });
  }
  return results;
}

export function verifyChatGrounding(candidate, toolResults, extraContext = {}) {
  if (!candidate || typeof candidate !== 'object') return false;
  if (typeof candidate.answer !== 'string' || !candidate.answer.trim() || candidate.answer.length > 2500) {
    return false;
  }
  if (!Array.isArray(candidate.points) || candidate.points.length > 10) return false;
  if (!Array.isArray(candidate.actions) || candidate.actions.length > 5) return false;

  const texts = [candidate.answer];

  for (const p of candidate.points) {
    if (!p || typeof p !== 'object') return false;
    if (typeof p.label !== 'string' || !p.label.trim()) return false;
    if (typeof p.value !== 'string' || !p.value.trim()) return false;
    if (!VALID_SOURCES.has(p.source)) return false;
    texts.push(p.label, p.value);
  }

  for (const a of candidate.actions) {
    if (!a || typeof a !== 'object') return false;
    if (typeof a.label !== 'string' || !a.label.trim()) return false;
    if (!VALID_TABS.has(a.tab)) return false;
    if (a.tripId !== undefined && a.tripId !== null && (!Number.isSafeInteger(a.tripId) || a.tripId <= 0)) {
      return false;
    }
    texts.push(a.label);
  }

  const { signed, unsigned } = collectAllowedNumbers(toolResults, extraContext);

  for (const text of texts) {
    const nums = extractNumbersFromText(text);
    for (const item of nums) {
      if (!Number.isFinite(item.value)) return false;
      const key = String(Object.is(item.value, -0) ? 0 : item.value);
      if (item.signed) {
        if (!signed.has(key)) return false;
      } else if (!unsigned.has(key)) {
        return false;
      }
    }
  }

  return true;
}

function buildPolishPrompt({ question, templateReply, resultsByTool }) {
  return `사용자 질문: ${question}

[초안 답변]
${templateReply.answer}

[도구 실행 결과(JSON)]
${JSON.stringify(resultsByTool)}

위 도구 결과와 초안 답변의 숫자만 정확히 유지해 자연스러운 한국어 3~6문장으로 다듬고, {answer, points, actions} JSON으로 반환하세요.`;
}

// ---------------- Main Service Factory ----------------

export function createFinanceAgentService({
  db,
  fuelPrices,
  timeoutMs = AI_POLISH_TIMEOUT_MS,
  configOverride = {},
  fetchImpl,
  geminiClientFactory,
  generateTextJson: customGenerateTextJson,
  nowFn,
} = {}) {
  const fuelPriceSvc = fuelPrices || createFuelPriceService();

  async function chat(body, callOptions = {}) {
    const { messages, month, settings } = validateChatRequest(body);
    const lastUserMessage = messages[messages.length - 1].content;
    const todayYmd = typeof nowFn === 'function' ? nowFn().slice(0, 10) : nowKst().slice(0, 10);

    const routeInfo = routeQuestion(lastUserMessage, { month, todayYmd });
    const aliasDriver = createDriverAliaser();

    const resultsByTool = {};
    const toolCalls = [];

    for (const step of routeInfo.tools) {
      let result;
      if (step.name === 'computeMonthlyOperatingCost') {
        result = runMonthlyCostTool({ db, month: step.args.month || month, settings });
      } else if (step.name === 'optimizeDispatch') {
        result = runOptimizeDispatchTool({ db, month: step.args.month || month, settings });
      } else if (step.name === 'getPendingReviews') {
        result = runPendingReviewsTool(db, step.args, aliasDriver);
      } else if (step.name === 'investigateTrip') {
        result = runInvestigateTripTool(db, step.args, aliasDriver);
      } else if (step.name === 'recommendVehicleForReservation') {
        result = runRecommendVehicleTool({ db, month, settings, args: step.args });
      } else if (step.name === 'getFuelPrices') {
        const fp = await fuelPriceSvc.getFuelPrices({ sido: step.args.sido || settings.fuelRegion || '00' });
        result = {
          live: Boolean(fp.live),
          configured: Boolean(fp.configured),
          sido: fp.sido,
          regionName: fp.regionName,
          tradeDate: fp.tradeDate,
          sourceLabel: fp.sourceLabel,
          prices: fp.prices,
          diffs: fp.diffs,
          source: fp.live ? '실측' : '추정',
        };
      } else if (step.name === 'analyzeFleetSize') {
        result = runFleetSizeTool({ db, month: step.args.month || month, settings });
      } else {
        continue;
      }

      resultsByTool[step.name] = result;
      toolCalls.push({
        name: step.name,
        args: step.args,
        summary: summarizeToolCall(step.name, step.args, result),
      });
    }

    const templateReply = buildTemplateReply({
      routeInfo,
      month,
      resultsByTool,
      toolCalls,
    });

    // If no tools ran or provider is manual/unconfigured, return deterministic template directly
    // 운영 도우미는 사내(로컬) LLM만 사용: AI_PROVIDER=auto라도 Gemini·OpenAI로 넘어가지 않는다.
    const baseOverride = callOptions.configOverride || configOverride;
    // manual/mock(LLM 끔)만 그대로 두고, 그 밖의 공급자는 모두 사내 LLM으로 고정
    const effectiveOverride = { ...baseOverride, provider: ['manual', 'mock'].includes(baseOverride.provider) ? baseOverride.provider : 'local' };
    const cfg = getOcrConfig(effectiveOverride);
    const canPolish =
      toolCalls.length > 0 &&
      cfg.provider !== 'manual' &&
      cfg.provider !== 'mock' &&
      ((cfg.provider === 'local' && Boolean(cfg.localBaseUrl)) || (cfg.provider !== 'local' && Boolean(cfg.apiKey)));

    if (!canPolish) {
      return {
        reply: templateReply,
        provider: 'template',
        grounded: true,
      };
    }

    const textJsonFn = callOptions.generateTextJson || customGenerateTextJson || generateTextJson;
    const aiRes = await textJsonFn({
      systemPrompt: POLISH_SYSTEM_PROMPT,
      userPrompt: buildPolishPrompt({
        question: lastUserMessage,
        templateReply,
        resultsByTool,
      }),
      schemaName: 'finance_agent_chat_reply',
      jsonSchema: POLISH_RESPONSE_SCHEMA,
      timeoutMs,
      configOverride: effectiveOverride,
      fetchImpl: callOptions.fetchImpl || fetchImpl,
      geminiClientFactory: callOptions.geminiClientFactory || geminiClientFactory,
    });

    if (!aiRes || !aiRes.ok || !aiRes.data) {
      return {
        reply: templateReply,
        provider: 'template',
        grounded: true,
      };
    }

    const groundingContext = {
      month,
      todayYmd,
      tripId: extractTripIdFromText(lastUserMessage),
    };

    if (!verifyChatGrounding(aiRes.data, resultsByTool, groundingContext)) {
      return {
        reply: templateReply,
        provider: 'template',
        grounded: false,
      };
    }

    const cleanedActions = aiRes.data.actions.map((a) => ({
      label: a.label.trim(),
      tab: a.tab,
      ...(a.tripId != null ? { tripId: Number(a.tripId) } : {}),
    }));

    return {
      reply: {
        answer: aiRes.data.answer.trim(),
        points: aiRes.data.points.map((p) => ({
          label: p.label.trim(),
          value: p.value.trim(),
          source: p.source,
        })),
        actions: cleanedActions.length > 0 ? cleanedActions : templateReply.actions,
        toolCalls,
        followUps: templateReply.followUps,
      },
      provider: aiRes.provider,
      grounded: true,
    };
  }

  return { chat };
}
