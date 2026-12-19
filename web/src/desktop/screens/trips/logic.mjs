// T2 관리자 운행 검토(S31~S35) 순수 계산 및 필터 상태 보조 모듈
import { REVIEW, flagsOf, isPersonalTrip, parseDetails, warningFirst } from '../../lib/model.mjs';
import { dayKey, fmtDateTime, fromLocalInput, km, kstParts, num, toLocalInput, todayKst } from '../../lib/format.mjs';

export const FILTER_STORAGE_KEY = 't2.adminTrips.filter.v1';

export function defaultTripFilter(today = todayKst()) {
  const safeToday = /^\d{4}-\d{2}-\d{2}$/.test(today || '') ? today : '2026-12-19';
  return {
    kind: 'all',
    vehicle: '',
    driver: '',
    from: `${safeToday.slice(0, 7)}-01`,
    to: safeToday,
    review: 'all',
    page: 1,
  };
}

export function loadTripFilter(storage, today = todayKst()) {
  const base = defaultTripFilter(today);
  if (!storage) return base;
  try {
    const raw = storage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    const kind = ['all', 'corporate', 'personal'].includes(parsed.kind) ? parsed.kind : base.kind;
    const review = ['all', 'pending', 'attention', 'checked'].includes(parsed.review) ? parsed.review : base.review;
    const from = /^\d{4}-\d{2}-\d{2}$/.test(parsed.from || '') ? parsed.from : base.from;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(parsed.to || '') ? parsed.to : base.to;
    const vehicle = parsed.vehicle != null ? String(parsed.vehicle) : '';
    const driver = parsed.driver != null ? String(parsed.driver) : '';
    const page = Number.isInteger(parsed.page) && parsed.page >= 1 ? parsed.page : 1;
    return { kind, vehicle, driver, from, to, review, page };
  } catch {
    return base;
  }
}

export function saveTripFilter(storage, filter) {
  if (!storage || !filter) return;
  try {
    storage.setItem(FILTER_STORAGE_KEY, JSON.stringify(filter));
  } catch {
    // storage quota or private mode
  }
}

export function buildTripsQuery({ month, vehicle, driver, review }) {
  const q = new URLSearchParams();
  if (month) q.set('month', month);
  if (vehicle) q.set('vehicle', String(vehicle));
  if (driver) q.set('driver', String(driver));
  if (review && review !== 'all') q.set('review', review);
  const s = q.toString();
  return s ? `/trips?${s}` : '/trips';
}

export function mergeUniqueTrips(lists) {
  const map = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && item.id != null) map.set(item.id, item);
    }
  }
  return [...map.values()];
}

// S31 화면 필터링(구분·기간) 및 경고 우선 정렬
export function filterAndSortTrips(trips, filter, vehicleMap) {
  const { kind = 'all', from = '', to = '', vehicle = '', driver = '', review = 'all' } = filter || {};
  return (trips || [])
    .filter((t) => {
      if (vehicle && String(t.vehicle) !== String(vehicle)) return false;
      if (driver && String(t.driver) !== String(driver)) return false;
      if (review && review !== 'all' && t.review !== review) return false;
      const personal = isPersonalTrip(t, vehicleMap);
      if (kind === 'corporate' && personal) return false;
      if (kind === 'personal' && !personal) return false;
      const d = dayKey(t.start);
      if (from && (!d || d < from)) return false;
      if (to && (!d || d > to)) return false;
      return true;
    })
    .sort(warningFirst);
}

// 일괄 확인 대상: 완료된 운행 중 경고 플래그가 없고 미확인(pending)인 건
export function bulkConfirmableTrips(trips) {
  return (trips || []).filter(
    (t) => (!t.state || t.state === 'done') && t.review === 'pending' && flagsOf(t).length === 0,
  );
}

// S31 상단 요약 배지 집계: 확인 필요(경고·재확인), 검토 완료 가능(경고 없는 미확인), 확인 완료
export function summarizeAdminTrips(trips) {
  let attentionCount = 0;
  let confirmableCount = 0;
  let checkedCount = 0;
  for (const t of trips || []) {
    if (t.review === 'checked') {
      checkedCount += 1;
      continue;
    }
    if (t.state && t.state !== 'done') continue;
    if (t.review === 'attention' || flagsOf(t).length > 0) {
      attentionCount += 1;
    } else if (t.review === 'pending') {
      confirmableCount += 1;
    }
  }
  return { attentionCount, confirmableCount, checkedCount };
}

// S32/S34 상세 화면: 활성 경고 플래그 및 직전 도착 불일치에 대한 배너 목록 생성
export function buildTripWarningNotices({ trip, flags = [], startPhoto = null, endPhoto = null, continuity = null }) {
  const active = new Set(flags);
  const notices = [];

  if (active.has('REVERSED')) {
    notices.push({
      key: 'REVERSED',
      tone: 'danger',
      text: '역전 오류: 도착 누적거리 또는 도착 시각이 출발보다 작습니다. 기록을 수정해 주세요.',
    });
  }
  if (active.has('DUPLICATE_TRIP')) {
    notices.push({
      key: 'DUPLICATE_TRIP',
      tone: 'danger',
      text: '중복 운행: 같은 시간대에 겹치는 운행 기록이 있습니다.',
    });
  }
  if (active.has('SAME_PHOTO')) {
    notices.push({
      key: 'SAME_PHOTO',
      tone: 'danger',
      text: '동일 사진: 출발·도착 또는 다른 운행과 같은 계기판 사진이 중복 등록되었습니다. 원본 사진을 대조해 주세요.',
    });
  }
  if (active.has('ZERO')) {
    notices.push({
      key: 'ZERO',
      tone: 'warning',
      text: '0 km 운행: 출발과 도착 누적거리가 같습니다. 실제 0 km가 맞는지 확인해 주세요.',
    });
  }
  if (active.has('BIG_JUMP') || active.has('LARGE_JUMP')) {
    const dist = trip?.km != null ? `(${km(trip.km)})` : '';
    notices.push({
      key: 'BIG_JUMP',
      tone: 'warning',
      text: `과다 주행거리: 이번 운행거리${dist}가 평소 주행거리 대비 비정상적으로 큽니다. 계기판 사진과 숫자를 대조해 주세요.`,
    });
  }
  if (active.has('LOW_CONFIDENCE')) {
    notices.push({
      key: 'LOW_CONFIDENCE',
      tone: 'warning',
      text: 'AI 확인 필요: AI 판독 신뢰도가 낮습니다. 계기판 사진과 입력값을 직접 대조해 주세요.',
    });
  }
  if (active.has('MANUAL')) {
    notices.push({
      key: 'MANUAL',
      tone: 'warning',
      text: '직접 입력: AI 자동 인식 없이 직원이 누적거리를 직접 입력했습니다. 원본 사진과 대조해 주세요.',
    });
  }
  if (continuity?.status === 'mismatch') {
    notices.push({
      key: 'GAP',
      tone: 'warning',
      text: `직전 도착 불일치: 이전 도착 누적거리(${km(continuity.prevOdo)})와 이번 출발 누적거리(${km(trip?.odo1)})가 ${num(Math.abs(continuity.diff))} km 차이납니다.`,
    });
  } else if (active.has('GAP') || active.has('ODO_GAP') || active.has('CONTINUITY_MISMATCH')) {
    const hasPrev = trip?.prev_arrival_odo != null && trip?.odo1 != null && Number(trip.prev_arrival_odo) !== Number(trip.odo1);
    notices.push({
      key: 'GAP',
      tone: 'warning',
      text: hasPrev
        ? `직전 도착 불일치: 이전 도착 누적거리(${km(trip.prev_arrival_odo)})와 이번 출발 누적거리(${km(trip.odo1)})가 ${num(Math.abs(Number(trip.odo1) - Number(trip.prev_arrival_odo)))} km 차이납니다.`
        : '직전 도착 불일치: 이전 운행 도착값과 이번 출발 누적거리가 일치하지 않습니다. 기록 누락 여부를 확인해 주세요.',
    });
  }
  if (active.has('EXIF_MISSING')) {
    notices.push({
      key: 'EXIF_MISSING',
      tone: 'warning',
      text: 'EXIF 시각 미확인: 개인차량 사진에서 촬영 시각을 확인할 수 없어 업로드 시각과 구분해 기록되었습니다.',
    });
  }
  if (active.has('EDITED')) {
    const parts = [];
    if (startPhoto?.first_odo != null && trip?.odo1 != null && startPhoto.first_odo !== trip.odo1) {
      parts.push(`출발 AI ${km(startPhoto.first_odo)} → 최종 ${km(trip.odo1)}`);
    }
    if (endPhoto?.first_odo != null && trip?.odo2 != null && endPhoto.first_odo !== trip.odo2) {
      parts.push(`도착 AI ${km(endPhoto.first_odo)} → 최종 ${km(trip.odo2)}`);
    }
    notices.push({
      key: 'EDITED',
      tone: 'warning',
      text: parts.length
        ? `AI·최종 불일치: ${parts.join(', ')} — 사진 원본과 대조해 주세요.`
        : 'AI·최종 불일치: AI 최초 인식값과 직원 최종 입력값이 다릅니다. 사진 원본과 대조해 주세요.',
    });
  }

  return notices;
}

// S32 검증 완료 후 다음 미확인 건(재확인/미확인) 선택
export function findNextReviewTripId(sortedTrips, currentId) {
  const list = sortedTrips || [];
  const curIdx = list.findIndex((t) => t.id === currentId);
  const isUnconfirmed = (t) => t.id !== currentId && t.review !== 'checked';
  if (curIdx >= 0) {
    const after = list.slice(curIdx + 1).find(isUnconfirmed);
    if (after) return after.id;
  }
  const first = list.find(isUnconfirmed);
  return first ? first.id : null;
}

export function latestPhoto(photos, kind) {
  const matched = (photos || []).filter((p) => p.kind === kind);
  return matched.length ? matched[matched.length - 1] : null;
}

export function routeText(trip) {
  if (!trip) return '-';
  const d = parseDetails(trip);
  const parts = [trip.origin || '-'];
  if (d.waypoint) parts.push(d.waypoint);
  parts.push(trip.destination || '-');
  return parts.join(' → ');
}

export function odoDiffMessage(label, firstOdo, finalOdo) {
  if (firstOdo == null || finalOdo == null) return null;
  const diff = Number(finalOdo) - Number(firstOdo);
  if (diff === 0 || Number.isNaN(diff)) return null;
  const dir = diff < 0 ? '낮게' : '높게';
  return `직원이 ${label} 값을 ${num(Math.abs(diff))} km ${dir} 수정했습니다.`;
}

// 같은 차량에서 이 운행 시작 전에 끝난 가장 최근 운행
export function findPreviousTrip(vehicleTrips, currentTrip) {
  if (!currentTrip || !currentTrip.start) return null;
  const curStart = new Date(currentTrip.start).getTime();
  if (Number.isNaN(curStart)) return null;
  const candidates = (vehicleTrips || []).filter((t) => {
    if (!t || t.id === currentTrip.id) return false;
    if (t.vehicle !== currentTrip.vehicle) return false;
    if (t.state && t.state !== 'done') return false;
    if (t.odo2 == null || !t.stop) return false;
    const stopTs = new Date(t.stop).getTime();
    return !Number.isNaN(stopTs) && stopTs <= curStart;
  });
  candidates.sort((a, b) => new Date(b.stop).getTime() - new Date(a.stop).getTime() || b.id - a.id);
  return candidates[0] || null;
}

export function continuityComparison(prevTrip, currentOdo1) {
  if (!prevTrip || prevTrip.odo2 == null || currentOdo1 == null) {
    return { status: 'none', prevOdo: null, diff: null, text: '직전 운행 없음' };
  }
  const diff = Number(currentOdo1) - Number(prevTrip.odo2);
  if (diff === 0) {
    return { status: 'match', prevOdo: prevTrip.odo2, diff: 0, text: `${km(prevTrip.odo2)} · 일치` };
  }
  return {
    status: 'mismatch',
    prevOdo: prevTrip.odo2,
    diff,
    text: `${km(prevTrip.odo2)} · 불일치 ${num(Math.abs(diff))} km`,
  };
}

// S33 수정 폼 검증 및 PATCH 페이로드 생성 (바뀐 값만 포함)
export function validateEditForm(trip, form) {
  const errors = {};
  const reason = (form.reason || '').trim();
  if (!reason) errors.reason = '변경 사유를 입력해 주세요.';

  const startIso = fromLocalInput(form.start);
  const stopIso = fromLocalInput(form.stop);
  if (!startIso) errors.start = '출발 일시를 입력해 주세요.';
  if (!stopIso) errors.stop = '도착 일시를 입력해 주세요.';
  if (startIso && stopIso && new Date(stopIso) < new Date(startIso)) {
    errors.stop = '도착 시각은 출발 시각보다 이를 수 없습니다.';
  }

  const odo1Raw = String(form.odo1 ?? '').trim();
  const odo2Raw = String(form.odo2 ?? '').trim();
  const odo1 = odo1Raw === '' ? NaN : Number(odo1Raw);
  const odo2 = odo2Raw === '' ? NaN : Number(odo2Raw);
  if (!Number.isInteger(odo1) || odo1 < 0) errors.odo1 = '0 이상의 정수를 입력해 주세요.';
  if (!Number.isInteger(odo2) || odo2 < 0) errors.odo2 = '0 이상의 정수를 입력해 주세요.';
  if (Number.isInteger(odo1) && Number.isInteger(odo2) && odo2 < odo1) {
    errors.odo2 = '도착 누적거리는 출발 누적거리보다 작을 수 없습니다.';
  }

  const patch = {
    version: trip.version,
    review: trip.review,
    reason,
  };
  let changed = false;
  if (startIso && form.start !== toLocalInput(trip.start)) {
    patch.start = startIso;
    changed = true;
  }
  if (stopIso && form.stop !== toLocalInput(trip.stop)) {
    patch.stop = stopIso;
    changed = true;
  }
  if (Number.isInteger(odo1) && odo1 !== trip.odo1) {
    patch.odo1 = odo1;
    changed = true;
  }
  if (Number.isInteger(odo2) && odo2 !== trip.odo2) {
    patch.odo2 = odo2;
    changed = true;
  }

  return {
    valid: Object.keys(errors).length === 0 && changed,
    changed,
    errors,
    patch,
    nextKm: Number.isInteger(odo1) && Number.isInteger(odo2) ? odo2 - odo1 : null,
  };
}

const EDIT_FIELDS = [
  { key: 'start', label: '출발 시각', fmt: fmtDateTime },
  { key: 'stop', label: '도착 시각', fmt: fmtDateTime },
  { key: 'odo1', label: '출발 누적거리', fmt: km },
  { key: 'odo2', label: '도착 누적거리', fmt: km },
  { key: 'review', label: '검증 상태', fmt: (v) => REVIEW[v]?.label || v || '-' },
];

function safeJson(v) {
  if (!v) return {};
  if (typeof v === 'object') return v;
  try { return JSON.parse(v) || {}; } catch { return {}; }
}

// S33 변경 이력 항목 비교 (바뀐 항목만 "항목: 전 → 후")
export function diffEditRecord(edit) {
  const prior = safeJson(edit?.prior);
  const next = safeJson(edit?.new);
  const changes = [];
  for (const f of EDIT_FIELDS) {
    const a = prior[f.key];
    const b = next[f.key];
    if (a !== b) {
      changes.push({
        key: f.key,
        label: f.label,
        before: f.fmt(a),
        after: f.fmt(b),
        text: `${f.label}: ${f.fmt(a)} → ${f.fmt(b)}`,
      });
    }
  }
  return changes;
}

// S35 법인 운행기록부 미리보기 12열 행 생성 및 요약
export function buildLogbookRows(trips, { day, userMap } = {}) {
  const dayNum = day ? Number(day) : null;
  const filtered = (trips || [])
    .filter((t) => {
      if (t.state && t.state !== 'done') return false;
      if (dayNum != null) {
        const p = kstParts(t.start);
        if (!p || Number(p.d) !== dayNum) return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')) || a.id - b.id);

  return filtered.map((t) => {
    const a = kstParts(t.start);
    const z = kstParts(t.stop);
    const u = userMap?.get?.(t.driver);
    const d = parseDetails(t);
    const hasFuel = d.liters != null && d.liters !== '' && d.amount != null;
    const fuelText = hasFuel ? `${d.liters}L / ${num(d.amount)}` : '-';
    const cardText = d.card === 'corporate' ? '법인' : d.card === 'personal' ? '개인' : '-';
    return {
      id: t.id,
      startDate: a ? `${a.m}/${a.d}` : '-',
      startTime: a ? `${a.hh}:${a.mm}` : '-',
      stopDate: z ? `${z.m}/${z.d}` : '-',
      stopTime: z ? `${z.hh}:${z.mm}` : '-',
      dept: u?.dept || '-',
      driverName: u?.name || `#${t.driver}`,
      odo1: t.odo1,
      odo2: t.odo2,
      km: t.km ?? (t.odo1 != null && t.odo2 != null ? t.odo2 - t.odo1 : 0),
      destination: t.destination || '-',
      fuelText,
      fuelAmount: hasFuel ? Number(d.amount) || 0 : 0,
      cardText,
    };
  });
}

export function summarizeLogbook(checkedRows, allVehicleMonthTrips, day) {
  const dayNum = day ? Number(day) : null;
  const unconfirmed = (allVehicleMonthTrips || []).filter((t) => {
    if (t.state && t.state !== 'done') return false;
    if (t.review === 'checked') return false;
    if (dayNum != null) {
      const p = kstParts(t.start);
      if (!p || Number(p.d) !== dayNum) return false;
    }
    return true;
  });
  const totalKm = checkedRows.reduce((s, r) => s + (Number(r.km) || 0), 0);
  const fuelAmount = checkedRows.reduce((s, r) => s + (Number(r.fuelAmount) || 0), 0);
  return {
    count: checkedRows.length,
    totalKm,
    fuelAmount,
    unconfirmedCount: unconfirmed.length,
    overLimit: checkedRows.length > 27,
  };
}

export function logbookExportPath({ month, vehicle, day }) {
  const q = new URLSearchParams();
  q.set('month', month);
  if (vehicle) q.set('vehicle', String(vehicle));
  if (day) q.set('day', String(day));
  return `/exports/corporate?${q.toString()}`;
}
