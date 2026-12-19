// 화면이 함께 쓰는 순수 계산. 서버 응답 형식은 drive-kit/reference/fastapi 기준.
export const REVIEW = {
  pending: { label: '미확인', tone: 'warning' },
  attention: { label: '재확인', tone: 'danger' },
  checked: { label: '확인', tone: 'success' },
};

export const FLAG_LABEL = {
  EDITED: 'AI·최종 불일치',
  SAME_PHOTO: '동일 사진',
  ZERO: '0 km',
  MANUAL: '직접 입력',
  LOW_CONFIDENCE: 'AI 확인 필요',
  GAP: '직전 도착 불일치',
  ODO_GAP: '직전 도착 불일치',
  CONTINUITY_MISMATCH: '직전 도착 불일치',
  BIG_JUMP: '과다 주행거리',
  LARGE_JUMP: '과다 주행거리',
  EXIF_MISSING: 'EXIF 시각 미확인',
  DUPLICATE_TRIP: '중복 운행',
  REVERSED: '역전 오류',
  ISSUE_REPORTED: '차량 이상 보고',
};

const DANGER_FLAGS = new Set(['SAME_PHOTO', 'ZERO', 'REVERSED', 'DUPLICATE_TRIP', 'ISSUE_REPORTED']);
export function flagTone(flag) {
  return DANGER_FLAGS.has(flag) ? 'danger' : 'warning';
}

export const ERROR_TEXT = {
  DRIVER_BUSY: '이미 예약한 시간입니다. 다른 시간대를 선택해 주세요.',
  SLOT_TAKEN: '같은 시간에 이미 예약이 있습니다.',
  STALE: '다른 관리자가 먼저 수정했습니다. 최신 내용을 다시 불러왔습니다.',
  DUPLICATE_TRIP: '같은 시간대에 겹치는 운행이 있습니다.',
  REVERSED: '도착 값이 출발보다 작거나 도착 시각이 출발보다 이릅니다.',
  MONTH_CHANGE: '다른 달로 옮길 수 없습니다.',
  FORBIDDEN: '권한이 없습니다.',
  UNAUTHORIZED: '사용자를 먼저 선택해 주세요.',
  NOT_FOUND: '대상을 찾을 수 없습니다.',
  BUSY: '예약이나 진행 중인 운행이 있어 삭제할 수 없습니다.',
  VEHICLE_BUSY: '이미 운행 중인 차량입니다.',
  IN_USE: '이미 운행에 연결된 예약은 바꿀 수 없습니다.',
  TIME: '종료 시각은 시작보다 늦어야 합니다.',
  INVALID_CAR: '차량 정보를 확인해 주세요.',
  DUPLICATE_PLATE: '이미 등록된 차량번호입니다.',
  EMPTY: '내보낼 운행이 없습니다.',
  VEHICLE_REQUIRED: '차량을 선택해 주세요.',
  PHOTO_REQUIRED: '계기판 사진을 먼저 등록해 주세요.',
  ACK_REQUIRED: '0 km 운행 또는 동일 사진 확인이 필요합니다.',
  LOW_CONFIDENCE_ACK_REQUIRED: 'AI 신뢰도가 낮아 재촬영 또는 직접 확인이 필요합니다.',
  ALREADY_SUBMITTED: '이미 경비가 등록된 운행입니다.',
  EXPENSE_ALREADY_SUBMITTED: '이미 경비가 등록된 운행입니다.',
  TEMPLATE_MISSING: '엑셀 양식 파일이 서버에 없습니다.',
  SPLIT_PERIOD: '한 파일에 들어갈 건수를 넘었습니다. 기간을 나눠 주세요.',
  MIXED_RATES: '단가가 다른 운행이 섞여 있습니다. 기간을 나눠 주세요.',
  CONFLICT: '다른 요청과 충돌했습니다. 다시 시도해 주세요.',
  STATE: '지금 상태에서는 할 수 없는 작업입니다.',
  LOCAL_DEMO_DISABLED: '데모 서버가 꺼져 있습니다.',
  REQUEST_FAILED: '요청에 실패했습니다.',
  VALIDATION: '입력값을 확인해 주세요.',
  MONTH: '정산 월 형식이 올바르지 않습니다.',
};
// 코드가 없거나 모르는 코드일 때 상태별 문구
const STATUS_TEXT = { 401: '다시 로그인해 주세요.', 403: ERROR_TEXT.FORBIDDEN, 404: ERROR_TEXT.NOT_FOUND, 409: ERROR_TEXT.CONFLICT, 413: '파일이 너무 큽니다.', 422: '입력값을 확인해 주세요.' };

export function errorText(err) {
  if (!err) return '';
  const code = typeof err.detail === 'string' ? err.detail : err.message;
  if (ERROR_TEXT[code]) return ERROR_TEXT[code];
  if (Array.isArray(err.detail)) return '입력값을 확인해 주세요.';
  if (err.status === 0 || err.name === 'TypeError') return '서버에 연결할 수 없습니다.';
  return STATUS_TEXT[err.status] || ERROR_TEXT.REQUEST_FAILED;
}

export function parseDetails(t) {
  const d = t?.details;
  if (!d) return {};
  if (typeof d === 'object') return d;
  try { return JSON.parse(d) || {}; } catch { return {}; }
}

export function flagsOf(t) {
  return (t?.flags || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function isPersonalTrip(t, vehicleMap) {
  const v = vehicleMap?.get?.(t.vehicle);
  if (v) return v.owner != null;
  return t.personal_owner != null;
}

// 경고 있는 것 → 재확인 → 미확인 → 확인, 같은 묶음은 최신순
export function warningFirst(a, b) {
  const rank = (t) => (t.review === 'checked' ? 3 : t.review === 'attention' ? 0 : flagsOf(t).length ? 1 : 2);
  return rank(a) - rank(b) || String(b.start || '').localeCompare(String(a.start || '')) || b.id - a.id;
}

export function extrasOf(details) {
  return ['toll', 'parking', 'daily', 'holiday', 'other'].reduce((s, k) => s + (Number(details[k]) || 0), 0);
}

// 개인차량 청구액 = 거리 × 단가 + 기타 경비. 서버 expenses 값이 있으면 그것이 우선.
export function claimOf(trip, rate) {
  const e = trip.expenses?.[0];
  if (e) return { rate: e.rate, fuel: e.rate * (trip.km || 0), extras: e.extras, total: e.total ?? e.rate * (trip.km || 0) + e.extras };
  const d = parseDetails(trip);
  const fuel = (trip.km || 0) * rate;
  const extras = extrasOf(d);
  return { rate, fuel, extras, total: fuel + extras };
}

export function overlaps(aStart, aStop, bStart, bStop) {
  return new Date(aStart) < new Date(bStop) && new Date(aStop) > new Date(bStart);
}

export function activeReservations(list) { return list.filter((r) => !r.cancelled); }

export function conflictsFor(list, vehicle, start, stop, excludeId) {
  return activeReservations(list).filter((r) => r.vehicle === vehicle && r.id !== excludeId && overlaps(start, stop, r.start, r.stop));
}

export function driverConflictsFor(list, driverId, start, stop, excludeId) {
  if (driverId == null) return [];
  return activeReservations(list).filter(
    (r) => Number(r.driver) === Number(driverId) && r.id !== excludeId && overlaps(start, stop, r.start, r.stop),
  );
}

// 같은 차량(및 예약자)에서 같은 길이로 비는 가장 이른 시각 (요청 시작 이후, 30분 단위, 7일 안)
export function nearestFreeSlot(list, vehicle, start, stop, excludeId, driverId = null) {
  const len = new Date(stop) - new Date(start);
  if (!(len > 0)) return null;
  const step = 30 * 60 * 1000;
  const begin = new Date(start).getTime();
  for (let t = begin; t < begin + 7 * 864e5; t += step) {
    const a = new Date(t).toISOString();
    const z = new Date(t + len).toISOString();
    if (
      !conflictsFor(list, vehicle, a, z, excludeId).length &&
      !driverConflictsFor(list, driverId, a, z, excludeId).length
    ) {
      return { start: a, stop: z };
    }
  }
  return null;
}

export function freeVehicles(list, vehicles, start, stop, excludeVehicle) {
  return vehicles.filter((v) => v.owner == null && v.id !== excludeVehicle && !conflictsFor(list, v.id, start, stop).length);
}

// 정비: 다음 교환 = 교환 시 누적거리 + 주기
export function maintenanceStatus(record, currentOdo) {
  const next = record.odo + record.interval;
  const remaining = next - currentOdo;
  const notice = record.notice ?? 1000;
  const tone = remaining <= 0 ? 'danger' : remaining <= notice ? 'warning' : 'success';
  const label = remaining <= 0 ? '교환 필요' : remaining <= notice ? '교환 임박' : '정상';
  return { next, remaining, tone, label, alertFrom: next - notice };
}

export function currentOdo(trips, vehicleId) {
  return trips.filter((t) => t.vehicle === vehicleId && t.odo2 != null).reduce((m, t) => Math.max(m, t.odo2), 0);
}

// 운영 통계: 차량별 거리·횟수·주유량·주유비·카드 구분
export function aggregateStats(trips) {
  const byVehicle = new Map();
  const card = { corporate: { count: 0, liters: 0, amount: 0 }, personal: { count: 0, liters: 0, amount: 0 } };
  const total = { count: 0, km: 0, liters: 0, amount: 0 };
  for (const t of trips) {
    if (t.state && t.state !== 'done') continue;
    const d = parseDetails(t);
    const row = byVehicle.get(t.vehicle) || { vehicle: t.vehicle, count: 0, km: 0, liters: 0, amount: 0, drivers: new Set(), first: null, last: null };
    row.count += 1; row.km += t.km || 0; row.drivers.add(t.driver);
    if (!row.first || t.start < row.first) row.first = t.start;
    if (!row.last || t.stop > row.last) row.last = t.stop;
    total.count += 1; total.km += t.km || 0;
    if (d.liters && d.card) {
      row.liters += Number(d.liters); row.amount += Number(d.amount) || 0;
      total.liters += Number(d.liters); total.amount += Number(d.amount) || 0;
      const c = card[d.card] || card.corporate;
      c.count += 1; c.liters += Number(d.liters); c.amount += Number(d.amount) || 0;
    }
    byVehicle.set(t.vehicle, row);
  }
  const r1 = (o) => { o.liters = Math.round(o.liters * 10) / 10; return o; };
  r1(total); r1(card.corporate); r1(card.personal);
  return { total, card, vehicles: [...byVehicle.values()].map(r1).sort((a, b) => b.km - a.km) };
}

export function paginate(list, page, size = 20) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { rows: list.slice((p - 1) * size, p * size), page: p, pages };
}
