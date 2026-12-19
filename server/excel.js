import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');

export const TEMPLATE_DIR = path.resolve(rootDir, '차량관리솔루션 개발양식');
export const LOGBOOK_TEMPLATE_PATH = path.join(TEMPLATE_DIR, '2. 법인차량 운행기록부 양식.xlsx');
export const EXPENSE_TEMPLATE_PATH = path.join(TEMPLATE_DIR, '4. 개인 차량 경비 정산용 양식.xlsx');

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const LOGBOOK_START_ROW = 5;
const LOGBOOK_ROWS_PER_SHEET = 27;
const EXPENSE_START_ROW = 10;
const EXPENSE_END_ROW = 80;
export const EXPENSE_MAX_ROWS = EXPENSE_END_ROW - EXPENSE_START_ROW + 1; // 71

const WEEKDAYS_KO = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

// 목록 시트 기준 허용 값
export const EXPENSE_ACCOUNTS = [
  '복리후생비',
  '여비교통비',
  '통신비',
  '소모품비',
  '지급수수료',
  '교육훈련비',
  '기         타',
];

export const EXPENSE_TRIP_TYPES = [
  '외    근',
  '국내출장',
  '해외출장',
  '본    사',
];

export const EXPENSE_COMPANIES = [
  '본사',
  '(주)나무가',
  '(주)범천정밀',
  '(주)서브원',
  '(주)성우',
  '(주)셀텍',
  '(주)에스피시스템스',
  '(주)엘지에너지솔루션',
  '(주)일광캔테크',
  '(주)한화',
  'ANHUI ILKWANG CAN TECH CO,.LTD',
  'CHENGSHAN\u00A0ENGINEERING(WUXI)\u00A0CO.,LTD',
  'H&T Rechargeable Solutions GmbH',
  'LG Energy Solution Arizona, Inc.',
  'LG Energy Solution(Nanjing)Co., Ltd.',
  'LT PRECISION (CHUZHOU) LTD.',
  'LT PRECISION MEXICALI LLC',
  'NAMUGA PHU THO TECHNOLOGY',
  'SANGSIN ENERTECH SDN BHD',
  'SK',
  'WKK CHINA LTD ADD',
  '고려이노테크',
  '덕우전자',
  '동원시스템즈(주)',
  '모디전스비전',
  '상신이디피 (주) 양산',
  '상신이디피 주식회사',
  'SANGSIN INDIANA, INC.',
  '스템코',
  '엘티정밀(주)',
  '일광엠씨티',
  '제뉴텍',
  '코아시아씨엠코리아',
  '퀄맥스 주식회사',
  '티에프이',
  '기타',
];

// 템플릿 xl/worksheets/sheet1.xml 의 x14:dataValidations 4개 범위 전체
export const EXPENSE_DROPDOWN_RULES = [
  { range: 'C10:C80', formula: '목록!$A$2:$A$8' },
  { range: 'D10:D80', formula: '목록!$C$2:$C$5' },
  { range: 'E10', formula: '목록!$E$2:$E$38' },
  { range: 'E11:E80', formula: '목록!$E$2:$E$37' },
];

const ACCOUNT_SET = new Set(EXPENSE_ACCOUNTS);
const TRIP_TYPE_MAP = new Map([
  ['외근', '외    근'],
  ['외    근', '외    근'],
  ['출장', '국내출장'],
  ['국내출장', '국내출장'],
  ['해외출장', '해외출장'],
  ['본사', '본    사'],
  ['본    사', '본    사'],
]);

export function normalizeAccount(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (ACCOUNT_SET.has(value)) return value;
  if (ACCOUNT_SET.has(trimmed)) return trimmed;
  if (trimmed === '기타' || trimmed.replace(/\s+/g, '') === '기타') return '기         타';
  return undefined;
}

export function normalizeTripType(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return undefined;
  if (TRIP_TYPE_MAP.has(value)) return TRIP_TYPE_MAP.get(value);
  const compact = value.replace(/\s+/g, '');
  if (TRIP_TYPE_MAP.has(compact)) return TRIP_TYPE_MAP.get(compact);
  return undefined;
}

export function toKstParts(isoString) {
  if (typeof isoString !== 'string' || !isoString.trim()) return null;
  const ms = Date.parse(isoString);
  if (Number.isNaN(ms)) return null;
  const kst = new Date(ms + KST_OFFSET_MS);
  const year = kst.getUTCFullYear();
  const month = kst.getUTCMonth() + 1;
  const day = kst.getUTCDate();
  const hour = kst.getUTCHours();
  const minute = kst.getUTCMinutes();
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const mi = String(minute).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    dateStr: `${year}-${mm}-${dd}`,
    monthStr: `${year}-${mm}`,
    mdStr: `${mm}/${dd}`,
    hmStr: `${hh}:${mi}`,
    weekdayKo: WEEKDAYS_KO[kst.getUTCDay()],
    excelDate: new Date(Date.UTC(year, month - 1, day)),
  };
}

export function getTodayKstParts() {
  return toKstParts(new Date().toISOString());
}

function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function ensureTemplateExists(templatePath) {
  if (!fs.existsSync(templatePath)) {
    throw createHttpError(503, '엑셀 양식 파일이 서버에 없습니다.');
  }
}

function sanitizeSheetName(raw) {
  const cleaned = String(raw || '차량')
    .replace(/[\\/?*[\]:]/g, '_')
    .trim();
  return (cleaned || '차량').slice(0, 31);
}

function makeUniqueSheetName(baseName, pageIndex, usedNames) {
  const suffix = pageIndex === 0 ? '' : ` (${pageIndex + 1})`;
  const maxBaseLen = 31 - suffix.length;
  let candidate = `${sanitizeSheetName(baseName).slice(0, maxBaseLen)}${suffix}`;
  let counter = 2;
  while (usedNames.has(candidate)) {
    const extra = `_${counter}`;
    candidate = `${sanitizeSheetName(baseName).slice(0, Math.max(1, 31 - suffix.length - extra.length))}${suffix}${extra}`;
    counter += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

function formatLiters(value) {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function formatFuelSummary(fuelLogs) {
  if (!Array.isArray(fuelLogs) || fuelLogs.length === 0) {
    return { fuelText: null, cardText: null };
  }

  let totalLiters = 0;
  let totalAmount = 0;
  let hasLiters = false;
  let hasAmount = false;
  const cards = [];

  for (const log of fuelLogs) {
    if (log.liters !== null && log.liters !== undefined && Number.isFinite(Number(log.liters))) {
      totalLiters += Number(log.liters);
      hasLiters = true;
    }
    if (log.amount !== null && log.amount !== undefined && Number.isFinite(Number(log.amount))) {
      totalAmount += Number(log.amount);
      hasAmount = true;
    }
    if (log.card && !cards.includes(log.card)) {
      cards.push(log.card);
    }
  }

  const fuelText = (hasLiters || hasAmount)
    ? `${hasLiters ? formatLiters(totalLiters) : ''} / ${hasAmount ? Math.round(totalAmount).toLocaleString('en-US') : ''}`.trim()
    : null;
  const cardText = cards.length > 0 ? cards.join('/') : null;

  return { fuelText, cardText };
}

/**
 * 법인차량 운행기록부(.xlsx) 버퍼 생성.
 * @param {Array<object>} trips - 도착 완료된 법인차량 운행 목록 (각 항목에 fuel_logs 포함 가능)
 * @param {{ templatePath?: string }} [options]
 * @returns {Promise<Buffer>}
 */
export async function generateLogbookBuffer(trips, options = {}) {
  if (!Array.isArray(trips) || trips.length === 0) {
    throw createHttpError(400, '내보낼 운행이 없습니다.');
  }

  const templatePath = options.templatePath || LOGBOOK_TEMPLATE_PATH;
  ensureTemplateExists(templatePath);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templatePath);

  const templateSheet = wb.getWorksheet('Sheet1') || wb.worksheets[0];
  if (!templateSheet) {
    throw createHttpError(503, '엑셀 양식 시트를 찾을 수 없습니다.');
  }

  const templateModel = JSON.parse(JSON.stringify(templateSheet.model));
  const templateMerges = [...(templateModel.merges || [])];

  // 차량별 그룹화 (차량 ID 오름차순, 차량 내 출발일시 오름차순)
  const vehicleGroups = new Map();
  for (const trip of trips) {
    const key = trip.vehicle_id ?? trip.vehicle_plate;
    if (!vehicleGroups.has(key)) {
      vehicleGroups.set(key, {
        plate: trip.vehicle_plate || '',
        model: trip.vehicle_model || '',
        trips: [],
      });
    }
    vehicleGroups.get(key).trips.push(trip);
  }

  const usedNames = new Set();

  for (const group of vehicleGroups.values()) {
    const sorted = [...group.trips].sort((a, b) => {
      const ta = Date.parse(a.depart_at || a.created_at || '') || 0;
      const tb = Date.parse(b.depart_at || b.created_at || '') || 0;
      if (ta !== tb) return ta - tb;
      return (a.id || 0) - (b.id || 0);
    });

    const title = group.model
      ? `업무용 차량 운행기록부 (${group.plate} / ${group.model})`
      : `업무용 차량 운행기록부 (${group.plate})`;

    const totalPages = Math.ceil(sorted.length / LOGBOOK_ROWS_PER_SHEET);

    for (let page = 0; page < totalPages; page += 1) {
      const sheetName = makeUniqueSheetName(group.plate, page, usedNames);
      const ws = wb.addWorksheet(sheetName);
      ws.model = {
        ...JSON.parse(JSON.stringify(templateModel)),
        id: ws.id,
        name: sheetName,
        mergeCells: [...templateMerges],
      };

      ws.getCell('A1').value = title;

      const slice = sorted.slice(
        page * LOGBOOK_ROWS_PER_SHEET,
        (page + 1) * LOGBOOK_ROWS_PER_SHEET,
      );

      for (let i = 0; i < slice.length; i += 1) {
        const trip = slice[i];
        const rowNum = LOGBOOK_START_ROW + i;
        const departKst = toKstParts(trip.depart_at);
        const arriveKst = toKstParts(trip.arrive_at);

        if (departKst) {
          ws.getCell(rowNum, 1).value = departKst.mdStr; // A: 출발 날짜 (MM/DD)
          ws.getCell(rowNum, 2).value = departKst.hmStr; // B: 출발 시간 (HH:MM)
        }
        if (arriveKst) {
          ws.getCell(rowNum, 3).value = arriveKst.mdStr; // C: 도착 날짜 (MM/DD)
          ws.getCell(rowNum, 4).value = arriveKst.hmStr; // D: 도착 시간 (HH:MM)
        }

        ws.getCell(rowNum, 5).value = trip.user_department || ''; // E: 부서
        ws.getCell(rowNum, 6).value = trip.user_name || ''; // F: 성명

        if (trip.depart_final_km !== null && trip.depart_final_km !== undefined) {
          ws.getCell(rowNum, 7).value = Number(trip.depart_final_km); // G: 주행 전 km
        }
        if (trip.arrive_final_km !== null && trip.arrive_final_km !== undefined) {
          ws.getCell(rowNum, 8).value = Number(trip.arrive_final_km); // H: 주행 후 km
        }
        if (trip.distance_km !== null && trip.distance_km !== undefined) {
          ws.getCell(rowNum, 9).value = Number(trip.distance_km); // I: 주행거리
        }

        ws.getCell(rowNum, 10).value = trip.destination || ''; // J: 목적지

        const { fuelText, cardText } = formatFuelSummary(trip.fuel_logs);
        if (fuelText) {
          ws.getCell(rowNum, 11).value = fuelText; // K: 주유 (ℓ / 금액)
        }
        if (cardText) {
          ws.getCell(rowNum, 12).value = cardText; // L: 카드사용
        }
      }
    }
  }

  wb.removeWorksheet(templateSheet.id);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * 개인차량 경비 정산서(.xlsx) 버퍼 생성.
 * @param {{ user: { name: string, department?: string }, trips: Array<object>, fuelRatePerKm: number }} params
 * @param {{ templatePath?: string }} [options]
 * @returns {Promise<Buffer>}
 */
export async function generateExpenseBuffer({ user, trips, fuelRatePerKm }, options = {}) {
  if (!Array.isArray(trips)) {
    throw createHttpError(400, '내보낼 운행 목록이 올바르지 않습니다.');
  }
  if (trips.length > EXPENSE_MAX_ROWS) {
    throw createHttpError(400, `한 달 운행 건수가 ${EXPENSE_MAX_ROWS}건을 초과하여 정산서 양식으로 내보낼 수 없습니다.`);
  }

  const templatePath = options.templatePath || EXPENSE_TEMPLATE_PATH;
  ensureTemplateExists(templatePath);

  const rate = Number.isFinite(Number(fuelRatePerKm)) && Number(fuelRatePerKm) > 0
    ? Number(fuelRatePerKm)
    : 190;

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templatePath);

  // 열 때 수식 자동 재계산 설정
  wb.calcProperties.fullCalcOnLoad = true;

  const ws = wb.getWorksheet('개인경비 청구 내역서') || wb.worksheets[0];
  if (!ws) {
    throw createHttpError(503, '개인경비 청구 내역서 시트를 찾을 수 없습니다.');
  }

  ws.getCell('A4').value = user?.department || '';
  ws.getCell('B4').value = user?.name || '';
  const todayKst = getTodayKstParts();
  ws.getCell('C4').value = {
    formula: 'TODAY()',
    result: todayKst ? todayKst.excelDate : undefined,
  };
  ws.getCell('R6').value = rate;

  const sorted = [...trips].sort((a, b) => {
    const ta = Date.parse(a.depart_at || a.created_at || '') || 0;
    const tb = Date.parse(b.depart_at || b.created_at || '') || 0;
    if (ta !== tb) return ta - tb;
    return (a.id || 0) - (b.id || 0);
  });

  let sumDistance = 0;
  let sumFuel = 0;
  let sumToll = 0;
  let sumParking = 0;
  let sumPerDiem = 0;
  let sumHoliday = 0;
  let sumEtc = 0;
  let sumTotal = 0;

  for (let r = EXPENSE_START_ROW; r <= EXPENSE_END_ROW; r += 1) {
    const idx = r - EXPENSE_START_ROW;
    const trip = idx < sorted.length ? sorted[idx] : null;

    if (trip) {
      const departKst = toKstParts(trip.depart_at);
      const distanceKm = Number(trip.distance_km) || 0;
      const fuelCost = distanceKm * rate;
      const toll = Number(trip.toll) || 0;
      const parking = Number(trip.parking) || 0;
      const perDiem = Number(trip.per_diem) || 0;
      const holiday = Number(trip.holiday) || 0;
      const etcAmount = Number(trip.etc_amount) || 0;
      const rowTotal = fuelCost + toll + parking + perDiem + holiday + etcAmount;

      sumDistance += distanceKm;
      sumFuel += fuelCost;
      sumToll += toll;
      sumParking += parking;
      sumPerDiem += perDiem;
      sumHoliday += holiday;
      sumEtc += etcAmount;
      sumTotal += rowTotal;

      if (departKst) {
        ws.getCell(r, 1).value = departKst.excelDate; // A: 날짜 (yy/mm/dd 서식 유지)
      }
      const bCell = ws.getCell(r, 2);
      bCell.numFmt = '@';
      bCell.value = {
        formula: `IF(A${r}="","",TEXT(A${r},"aaaa"))`,
        result: departKst ? departKst.weekdayKo : '',
      };

      const account = normalizeAccount(trip.account) || '여비교통비';
      const tripType = normalizeTripType(trip.trip_type);

      ws.getCell(r, 3).value = account; // C: 계정과목
      ws.getCell(r, 4).value = tripType || null; // D: 외근/출장
      ws.getCell(r, 5).value = trip.company || null; // E: 업체명
      ws.getCell(r, 6).value = trip.depart_place || null; // F: 출발지
      ws.getCell(r, 7).value = trip.waypoint || null; // G: 경유지
      ws.getCell(r, 8).value = trip.destination || null; // H: 도착지
      ws.getCell(r, 9).value = distanceKm; // I: 소요거리(km)

      ws.getCell(r, 10).value = {
        formula: `$R$6*I${r}`,
        result: fuelCost,
      }; // J: 유류환산(원)

      ws.getCell(r, 11).value = toll > 0 ? toll : null; // K: 통행요금
      ws.getCell(r, 12).value = parking > 0 ? parking : null; // L: 주차요금
      ws.getCell(r, 13).value = perDiem > 0 ? perDiem : null; // M: 일비
      ws.getCell(r, 14).value = holiday > 0 ? holiday : null; // N: 휴일 근무
      ws.getCell(r, 15).value = etcAmount > 0 ? etcAmount : null; // O: 기타

      ws.getCell(r, 16).value = {
        formula: `SUM(J${r}:O${r})`,
        result: rowTotal,
      }; // P: 합계

      ws.getCell(r, 17).value = trip.project_name || null; // Q: 프로젝트명
      ws.getCell(r, 18).value = trip.memo || null; // R: 적요
    } else {
      const bCell = ws.getCell(r, 2);
      bCell.numFmt = '@';
      bCell.value = {
        formula: `IF(A${r}="","",TEXT(A${r},"aaaa"))`,
        result: '',
      };
      ws.getCell(r, 10).value = {
        formula: `$R$6*I${r}`,
        result: 0,
      };
      ws.getCell(r, 16).value = {
        formula: `SUM(J${r}:O${r})`,
        result: 0,
      };
    }
  }

  // 7행 합계 수식 + 계산 결과 보존 (템플릿 SUM(X8:X120) 유지)
  const row7Totals = [
    ['I', sumDistance],
    ['J', sumFuel],
    ['K', sumToll],
    ['L', sumParking],
    ['M', sumPerDiem],
    ['N', sumHoliday],
    ['O', sumEtc],
    ['P', sumTotal],
  ];
  for (const [col, totalVal] of row7Totals) {
    ws.getCell(`${col}7`).value = {
      formula: `SUM(${col}8:${col}120)`,
      result: totalVal,
    };
  }

  // 템플릿의 x14:dataValidations 를 표준 dataValidation 으로 복원
  for (const rule of EXPENSE_DROPDOWN_RULES) {
    ws.dataValidations.add(rule.range, {
      type: 'list',
      allowBlank: true,
      showInputMessage: true,
      showErrorMessage: true,
      formulae: [rule.formula],
    });
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
