// Pure KST date/time, currency, distance, validation, and JPEG EXIF utilities.

const WEEKDAYS_KO = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
const WEEKDAYS_SHORT = ['일', '월', '화', '수', '목', '금', '토'];

export function pad2(n) {
  return String(Math.trunc(Number(n) || 0)).padStart(2, '0');
}

export function todayKst(ms = Date.now()) {
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function todayKstDate(ms = Date.now()) {
  return todayKst(ms);
}

export function addDaysDate(dateStr, deltaDays = 0) {
  const { year, month, day } = parseDateParts(dateStr);
  const d = new Date(Date.UTC(year, month - 1, day + Number(deltaDays || 0)));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function currentMonthKst(ms = Date.now()) {
  return todayKst(ms).slice(0, 7);
}

export function defaultReserveWindowKst(ms = Date.now()) {
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const date = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const hour = d.getUTCHours();
  const startH = hour < 8 ? 9 : Math.min(20, hour);
  const stopH = Math.min(22, startH + 2);
  return {
    date,
    startTime: `${pad2(startH)}:00`,
    stopTime: `${pad2(stopH)}:00`,
  };
}

export function buildRecentMonthOptions(anchorMonth = currentMonthKst(), count = 4) {
  const m = String(anchorMonth || currentMonthKst()).match(/^(\d{4})-(\d{2})$/);
  const baseYear = m ? Number(m[1]) : Number(currentMonthKst().slice(0, 4));
  const baseMonth = m ? Number(m[2]) : Number(currentMonthKst().slice(5, 7));
  const options = [];
  for (let i = 0; i < count; i += 1) {
    const dt = new Date(Date.UTC(baseYear, baseMonth - 1 - i, 1));
    const ym = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}`;
    options.push({ value: ym, label: formatMonthKorean(ym) });
  }
  return options;
}

export function toKstIso(dateStr, timeStr = '09:00') {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') ? dateStr : todayKst();
  const [hh = '09', mm = '00', ss = '00'] = String(timeStr || '09:00').split(':');
  return `${safeDate}T${pad2(hh)}:${pad2(mm)}:${pad2(ss)}+09:00`;
}

export function nowKstIso(ms = Date.now()) {
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = pad2(d.getUTCMonth() + 1);
  const day = pad2(d.getUTCDate());
  const h = pad2(d.getUTCHours());
  const min = pad2(d.getUTCMinutes());
  return `${y}-${m}-${day}T${h}:${min}:00+09:00`;
}

export function splitKstIso(iso) {
  const fallbackDate = todayKst();
  if (!iso || typeof iso !== 'string') {
    return { date: fallbackDate, time: '09:00', month: fallbackDate.slice(0, 7) };
  }
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!match) {
    return { date: fallbackDate, time: '09:00', month: fallbackDate.slice(0, 7) };
  }
  return {
    date: match[1],
    time: match[2],
    month: match[1].slice(0, 7),
  };
}

export function parseDateParts(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) {
    const fallback = todayKst();
    const fm = fallback.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const year = Number(fm[1]);
    const month = Number(fm[2]);
    const day = Number(fm[3]);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return { year, month, day, weekday };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, weekday };
}

export function formatDateKorean(isoOrDate) {
  const { month, day, weekday } = parseDateParts(isoOrDate);
  return `${month}월 ${day}일 ${WEEKDAYS_KO[weekday]}`;
}

export function formatDateDotShort(isoOrDate) {
  const { year, month, day, weekday } = parseDateParts(isoOrDate);
  return `${year}. ${pad2(month)}. ${pad2(day)}. ${WEEKDAYS_SHORT[weekday]}`;
}

export function formatDateShortDay(isoOrDate) {
  const { month, day, weekday } = parseDateParts(isoOrDate);
  return `${pad2(month)}.${pad2(day)} ${WEEKDAYS_KO[weekday]}`;
}

export function formatDateMonthDay(isoOrDate) {
  const { month, day } = parseDateParts(isoOrDate);
  return `${month}월 ${day}일`;
}

export function formatDateDot(isoOrDate) {
  const { month, day } = parseDateParts(isoOrDate);
  return `${pad2(month)}.${pad2(day)}`;
}

export function formatTimeHHMM(iso) {
  if (!iso) return '미확인';
  const m = String(iso).match(/T(\d{2}:\d{2})/);
  if (m) return m[1];
  const exif = String(iso).match(/^\d{4}[:\-]\d{2}[:\-]\d{2}\s+(\d{2}:\d{2})/);
  if (exif) return exif[1];
  return String(iso).slice(0, 5);
}

export function formatDateTimeKorean(iso) {
  const { year, month, day } = parseDateParts(iso);
  const time = formatTimeHHMM(iso);
  const [hh, mm] = time.split(':');
  return `${year}. ${pad2(month)}. ${pad2(day)}. ${hh}시 ${mm}분`;
}

export function formatDateTimeCompact(iso) {
  const { month, day } = parseDateParts(iso);
  const time = formatTimeHHMM(iso);
  return `${pad2(month)}.${pad2(day)}  ${time}`;
}

export function formatMonthKorean(monthStr) {
  const m = String(monthStr || currentMonthKst()).match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthStr || '';
  return `${m[1]}년 ${Number(m[2])}월`;
}

export function toDateTimeLocalValue(iso) {
  const { date, time } = splitKstIso(iso);
  return `${date}T${time}`;
}

export function fromDateTimeLocalValue(val) {
  const m = String(val || '').match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!m) return null;
  return `${m[1]}T${m[2]}:00+09:00`;
}

export function getDurationHours(startIso, stopIso) {
  const a = Date.parse(startIso);
  const z = Date.parse(stopIso);
  if (!Number.isFinite(a) || !Number.isFinite(z) || z <= a) return 0;
  const hrs = (z - a) / 3600000;
  return Math.round(hrs * 10) / 10;
}

export function formatNumber(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  return Number(n).toLocaleString('ko-KR');
}

export function formatKm(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '판독 불가';
  return `${formatNumber(Math.trunc(Number(n)))} km`;
}

export function formatWon(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0원';
  return `${Math.trunc(num).toLocaleString('ko-KR')}원`;
}

export function parseNonNegativeInt(raw) {
  const cleaned = String(raw ?? '').replace(/[,\s원kmKM]/g, '').trim();
  if (cleaned === '') return null;
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function parsePositiveDecimal(raw) {
  const cleaned = String(raw ?? '').replace(/[,\sLl]/g, '').trim();
  if (cleaned === '') return null;
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

export function computeDistance(startOdo, endOdo) {
  if (!Number.isSafeInteger(startOdo) || !Number.isSafeInteger(endOdo) || startOdo < 0 || endOdo < 0) {
    return { valid: false, km: null, error: 'ODO_INVALID' };
  }
  if (endOdo < startOdo) {
    return { valid: false, km: endOdo - startOdo, error: 'ODO_REVERSED' };
  }
  return { valid: true, km: endOdo - startOdo, error: null };
}

export function validateFinishReading({ startAt, stopAt, odo1, odo2, samePhoto = false, acknowledged = false }) {
  const issues = [];
  const startMs = Date.parse(startAt);
  const stopMs = Date.parse(stopAt);
  const timeReversed = Number.isFinite(startMs) && Number.isFinite(stopMs) && stopMs < startMs;
  if (timeReversed) {
    issues.push({ code: 'TIME_REVERSED', message: '도착 시간이 출발보다 빠릅니다.' });
  }
  const dist = computeDistance(odo1, odo2);
  const odoReversed = dist.error === 'ODO_REVERSED';
  if (odoReversed) {
    issues.push({
      code: 'ODO_REVERSED',
      diff: odo1 - odo2,
      message: `도착 누적거리가 출발보다 ${formatNumber(odo1 - odo2)} km 작습니다.`,
    });
  } else if (!dist.valid) {
    issues.push({ code: 'ODO_INVALID', message: '유효한 누적거리를 입력해 주세요.' });
  }

  const zeroKm = dist.valid && dist.km === 0;
  if (zeroKm) {
    issues.push({ code: 'ZERO_KM', message: '이동거리가 0 km입니다. 맞는지 확인해 주세요.' });
  }
  if (samePhoto) {
    issues.push({ code: 'SAME_PHOTO', message: '출발과 같은 사진이 등록됐습니다. 0 km가 맞는지 확인해 주세요.' });
  }

  const blocking = timeReversed || odoReversed || !dist.valid;
  const needsAck = !blocking && (zeroKm || samePhoto) && !acknowledged;

  return {
    ok: !blocking && !needsAck,
    blocking,
    needsAck,
    timeReversed,
    odoReversed,
    zeroKm,
    samePhoto,
    km: dist.valid ? dist.km : null,
    issues,
  };
}

export function computePersonalExpense({ km = 0, rate = 190, toll = 0, parking = 0, daily = 0, holiday = 0, other = 0 }) {
  const safeKm = Math.max(0, Math.trunc(Number(km) || 0));
  const safeRate = Math.max(1, Math.trunc(Number(rate) || 190));
  const vals = [toll, parking, daily, holiday, other].map((v) => Math.max(0, Math.trunc(Number(v) || 0)));
  const fuel = safeKm * safeRate;
  const extras = vals.reduce((acc, v) => acc + v, 0);
  return {
    km: safeKm,
    rate: safeRate,
    fuel,
    extras,
    total: fuel + extras,
  };
}

export function computeAllowance({ dailyRate = 10000, holidayRate = 50000, isHolidayWork = false }) {
  const d = Math.max(0, Math.trunc(Number(dailyRate) || 0));
  const h = isHolidayWork ? Math.max(0, Math.trunc(Number(holidayRate) || 0)) : 0;
  return {
    daily: d,
    holiday: h,
    expected: d + h,
  };
}

export function findSlotConflict(reservations, { vehicle, driver, start, stop, excludeId = null }) {
  const a = Date.parse(start);
  const z = Date.parse(stop);
  if (!Number.isFinite(a) || !Number.isFinite(z) || a >= z) return null;
  return (
    reservations.find((r) => {
      if (r.cancelled) return false;
      if (driver != null ? Number(r.driver) !== Number(driver) : Number(r.vehicle) !== Number(vehicle)) return false;
      if (excludeId != null && Number(r.id) === Number(excludeId)) return false;
      const ra = Date.parse(r.start);
      const rz = Date.parse(r.stop);
      return ra < z && rz > a;
    }) || null
  );
}

function shiftDateYmd(dateStr, deltaDays) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function normalizeAlternativeSlot(slot, fallbackDate = null) {
  if (!slot) return null;
  if (slot.startHour && slot.stopHour) {
    const date = slot.date || (slot.start ? splitKstIso(slot.start).date : fallbackDate);
    const crossDay = Boolean(fallbackDate && date && date !== fallbackDate);
    return {
      date,
      start: slot.start || (date ? toKstIso(date, slot.startHour) : null),
      stop: slot.stop || (date ? toKstIso(date, slot.stopHour) : null),
      startHour: slot.startHour,
      stopHour: slot.stopHour,
      crossDay,
      label:
        slot.label ||
        (crossDay
          ? `${formatDateMonthDay(toKstIso(date, slot.startHour))} ${slot.startHour} – ${slot.stopHour}`
          : `${slot.startHour} – ${slot.stopHour}`),
    };
  }
  if (slot.start && slot.stop) {
    const s = splitKstIso(slot.start);
    const e = splitKstIso(slot.stop);
    if (!s.date || !s.time || !e.time) return null;
    const crossDay = Boolean(fallbackDate && s.date !== fallbackDate);
    return {
      date: s.date,
      start: slot.start,
      stop: slot.stop,
      startHour: s.time,
      stopHour: e.time,
      crossDay,
      label: crossDay
        ? `${formatDateMonthDay(slot.start)} ${s.time} – ${e.time}`
        : `${s.time} – ${e.time}`,
    };
  }
  return null;
}

export function suggestAlternativeSlot(
  reservations,
  { vehicle, driver = null, date, durationHours = 3, excludeId = null, preferFromHour = 8, skipStart = null },
) {
  const hours = Math.max(1, Math.min(12, Math.round(durationHours || 1)));
  const startFrom = Math.max(8, Math.min(21, Number(preferFromHour) || 8));

  for (let dayOffset = 0; dayOffset <= 3; dayOffset += 1) {
    const targetDate = dayOffset === 0 ? date : shiftDateYmd(date, dayOffset);
    const minHour = dayOffset === 0 ? startFrom : 8;
    const candidates = [];
    for (let h = minHour; h + hours <= 22; h += 1) candidates.push(h);
    if (dayOffset === 0) {
      for (let h = 8; h < minHour && h + hours <= 22; h += 1) candidates.push(h);
    }

    for (const startHour of candidates) {
      const start = toKstIso(targetDate, `${pad2(startHour)}:00`);
      const stop = toKstIso(targetDate, `${pad2(startHour + hours)}:00`);
      if (skipStart && start === skipStart) continue;
      const vehConflict =
        vehicle != null ? findSlotConflict(reservations, { vehicle, start, stop, excludeId }) : null;
      const drvConflict =
        driver != null ? findSlotConflict(reservations, { driver, start, stop, excludeId }) : null;
      if (!vehConflict && !drvConflict) {
        const crossDay = targetDate !== date;
        return {
          date: targetDate,
          start,
          stop,
          startHour: `${pad2(startHour)}:00`,
          stopHour: `${pad2(startHour + hours)}:00`,
          crossDay,
          label: crossDay
            ? `${formatDateMonthDay(start)} ${pad2(startHour)}:00 – ${pad2(startHour + hours)}:00`
            : `${pad2(startHour)}:00 – ${pad2(startHour + hours)}:00`,
        };
      }
    }
  }
  return null;
}

export function suggestAlternativeVehicles(vehicles, reservations, { start, stop, excludeVehicleId = null }) {
  return vehicles.filter((v) => {
    if (!v.active || v.owner != null) return false;
    if (excludeVehicleId != null && Number(v.id) === Number(excludeVehicleId)) return false;
    return !findSlotConflict(reservations, { vehicle: v.id, start, stop });
  });
}

export function resolveDefaultOrigin(trips = [], actorId = null) {
  const doneTrips = (Array.isArray(trips) ? trips : []).filter(
    (t) => t && t.state === 'done' && (actorId == null || Number(t.driver) === Number(actorId)),
  );
  if (!doneTrips.length) return '사무실';
  const sorted = [...doneTrips].sort((a, b) => {
    const tb = Date.parse(b.stop || b.start || '') || 0;
    const ta = Date.parse(a.stop || a.start || '') || 0;
    if (tb !== ta) return tb - ta;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
  const latestDest = String(sorted[0]?.destination || '').trim();
  return latestDest || '사무실';
}

export function formatReviewStatus(review) {
  if (review === 'checked') return { label: '확인', tone: 'success' };
  if (review === 'attention') return { label: '재확인', tone: 'warn' };
  return { label: '미확인', tone: 'info' };
}

export function classifyHomeState({
  runningTrip = null,
  reservations = [],
  trips = [],
  actorId = null,
  nowIso = nowKstIso(),
} = {}) {
  if (runningTrip && (runningTrip.state === 'running' || runningTrip.id != null)) {
    return {
      mode: 'running',
      trip: runningTrip,
      reservation: null,
      badge: '운행 중',
      badgeTone: 'info',
      primaryAction: '도착하기',
    };
  }

  const completedReservationIds = new Set(
    (Array.isArray(trips) ? trips : [])
      .filter((t) => t && t.state === 'done' && t.reservation != null)
      .map((t) => Number(t.reservation)),
  );
  const nowMs = Date.parse(nowIso);
  const today = splitKstIso(nowIso).date;

  const activeToday = (Array.isArray(reservations) ? reservations : [])
    .filter((r) => {
      if (!r || r.cancelled) return false;
      if (actorId != null && Number(r.driver) !== Number(actorId)) return false;
      if (completedReservationIds.has(Number(r.id))) return false;
      const startMs = Date.parse(r.start);
      const stopMs = Date.parse(r.stop);
      if (!Number.isFinite(startMs) || !Number.isFinite(stopMs)) return false;
      if (Number.isFinite(nowMs) && stopMs <= nowMs) return false;
      return String(r.start || '').startsWith(today) || (startMs <= nowMs && nowMs < stopMs);
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || (Number(a.id) || 0) - (Number(b.id) || 0));

  const availableNow = activeToday.find((r) => {
    const startMs = Date.parse(r.start);
    const stopMs = Date.parse(r.stop);
    return Number.isFinite(nowMs) && startMs <= nowMs && nowMs < stopMs;
  });
  if (availableNow) {
    return {
      mode: 'reservation_available',
      trip: null,
      reservation: availableNow,
      badge: '이용 가능',
      badgeTone: 'success',
      primaryAction: '운행 시작',
    };
  }

  const upcomingToday = activeToday.find((r) => Number.isFinite(nowMs) && nowMs < Date.parse(r.start));
  if (upcomingToday) {
    return {
      mode: 'reservation_upcoming',
      trip: null,
      reservation: upcomingToday,
      badge: '예약 시작 전',
      badgeTone: 'info',
      primaryAction: '예약 상세',
    };
  }

  return {
    mode: 'empty',
    trip: null,
    reservation: null,
    badge: null,
    badgeTone: null,
    primaryAction: '차량 예약',
  };
}

export function formatReservationConflictReason(conflict, driverName = '다른 직원') {
  if (!conflict) return null;
  const sDate = String(conflict.start || '').slice(0, 10);
  const eDate = String(conflict.stop || '').slice(0, 10);
  const sTime = formatTimeHHMM(conflict.start);
  const eTime = formatTimeHHMM(conflict.stop);
  const range =
    sDate && eDate && sDate !== eDate
      ? `${sDate.slice(5, 10)} ${sTime}–${eDate.slice(5, 10)} ${eTime}`
      : `${sTime}–${eTime}`;
  return `${range} ${conflict.driverName || driverName} 예약 충돌`;
}

export function buildVehicleAvailabilityList({
  corporateVehicles = [],
  reservations = [],
  users = [],
  start,
  stop,
  serverAvailability = null,
  excludeId = null,
} = {}) {
  const byId = new Map((corporateVehicles || []).map((v) => [Number(v.id), v]));
  const userNameById = (id) => {
    const u = (users || []).find((item) => Number(item.id) === Number(id));
    return u?.name || `직원 #${id}`;
  };

  if (Array.isArray(serverAvailability) && serverAvailability.length > 0) {
    const reqStartMs = Date.parse(start);
    const reqStopMs = Date.parse(stop);
    const hasWindow = Number.isFinite(reqStartMs) && Number.isFinite(reqStopMs) && reqStartMs < reqStopMs;
    return [...serverAvailability]
      .map((item) => {
        const base = byId.get(Number(item.id)) || {};
        const available = Boolean(item.available);
        let conflicts = Array.isArray(item.conflicts) ? item.conflicts : [];
        if (conflicts.length === 0 && Array.isArray(item.bookings)) {
          conflicts = item.bookings
            .filter((b) => {
              if (!b) return false;
              if (!hasWindow) return true;
              const ba = Date.parse(b.start);
              const bz = Date.parse(b.stop);
              return ba < reqStopMs && bz > reqStartMs;
            })
            .map((b) => ({
              id: b.id,
              driver: b.driver,
              driverName: b.driverName || b.driver_name || userNameById(b.driver),
              start: b.start,
              stop: b.stop,
            }));
        } else {
          conflicts = conflicts.map((c) => ({
            ...c,
            driverName: c.driverName || c.driver_name || userNameById(c.driver),
          }));
        }
        const reason = available
          ? null
          : item.reason || (conflicts[0] ? formatReservationConflictReason(conflicts[0], userNameById(conflicts[0].driver)) : '해당 시간 예약 충돌');
        return {
          ...base,
          ...item,
          available,
          conflicts,
          reason,
        };
      })
      .sort((a, b) => Number(b.available) - Number(a.available) || (Number(a.id) || 0) - (Number(b.id) || 0));
  }

  const reqStart = Date.parse(start);
  const reqStop = Date.parse(stop);
  const validRange = Number.isFinite(reqStart) && Number.isFinite(reqStop) && reqStart < reqStop;

  return [...(corporateVehicles || [])]
    .filter((v) => v && v.active !== 0 && v.owner == null)
    .map((v) => {
      const conflicts = validRange
        ? (reservations || [])
            .filter((r) => {
              if (!r || r.cancelled) return false;
              if (Number(r.vehicle) !== Number(v.id)) return false;
              if (excludeId != null && Number(r.id) === Number(excludeId)) return false;
              const ra = Date.parse(r.start);
              const rz = Date.parse(r.stop);
              return ra < reqStop && rz > reqStart;
            })
            .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
            .map((r) => ({
              id: r.id,
              driver: r.driver,
              driverName: userNameById(r.driver),
              start: r.start,
              stop: r.stop,
            }))
        : [];
      const available = conflicts.length === 0;
      return {
        ...v,
        available,
        conflicts,
        reason: available ? null : formatReservationConflictReason(conflicts[0]),
      };
    })
    .sort((a, b) => Number(b.available) - Number(a.available) || (Number(a.id) || 0) - (Number(b.id) || 0));
}

export function buildCompletionSummary({ trip, vehicle = null, project = null } = {}) {
  const details =
    trip && typeof trip.details === 'string'
      ? (() => {
          try {
            return JSON.parse(trip.details || '{}');
          } catch {
            return {};
          }
        })()
      : trip?.details || {};
  const odo1 = trip?.odo1 ?? null;
  const odo2 = trip?.odo2 ?? null;
  const km = trip?.km != null ? trip.km : odo1 != null && odo2 != null ? Math.max(0, odo2 - odo1) : 0;
  const startAt = trip?.start || trip?.startAt || null;
  const stopAt = trip?.stop || trip?.stopAt || null;
  const fuel =
    trip?.fuel ||
    (details?.liters || details?.amount
      ? { liters: details.liters, amount: details.amount, card: details.card || 'corporate' }
      : null);

  return {
    vehicleLabel: vehicle ? `${vehicle.model} · ${vehicle.plate}` : '법인차량',
    timeRange: `${formatDateTimeCompact(startAt)} → ${formatTimeHHMM(stopAt)}`,
    startTimeText: formatDateTimeCompact(startAt),
    stopTimeText: formatDateTimeCompact(stopAt),
    route: `${trip?.origin || '사무실'} → ${trip?.destination || '-'}`,
    destination: trip?.destination || '-',
    projectName: project?.name || '-',
    odoRange: odo1 != null && odo2 != null ? `${formatNumber(odo1)} km → ${formatNumber(odo2)} km` : '-',
    km,
    kmText: formatKm(km),
    reviewStatus: formatReviewStatus(trip?.review),
    fuel,
  };
}

export async function resizeImageForAi(file, maxEdge = 1600) {
  if (
    !file ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Blob === 'undefined' ||
    !(file instanceof Blob)
  ) {
    return null;
  }

  let objectUrl = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
      el.src = objectUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const longEdge = Math.max(w, h);
    if (longEdge <= maxEdge) return null;

    const scale = maxEdge / longEdge;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) return null;
    if (typeof File === 'function') {
      return new File([blob], 'ai_image.jpg', { type: 'image/jpeg' });
    }
    return blob;
  } catch {
    return null;
  } finally {
    if (objectUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

// Lightweight JPEG EXIF DateTimeOriginal (0x9003) / DateTime (0x0132) extractor in pure JS.
export function extractExifCapturedTime(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 12) return null;
  const view = new DataView(arrayBuffer);
  if (view.getUint16(0, false) !== 0xffd8) return null; // Not JPEG

  let offset = 2;
  const maxLen = view.byteLength;
  while (offset + 4 < maxLen) {
    const marker = view.getUint16(offset, false);
    offset += 2;
    if (marker === 0xffe1) {
      const length = view.getUint16(offset, false);
      offset += 2;
      if (offset + 6 > maxLen) return null;
      // "Exif\0\0"
      if (view.getUint32(offset, false) !== 0x45786966 || view.getUint16(offset + 4, false) !== 0x0000) {
        offset += length - 2;
        continue;
      }
      const tiffStart = offset + 6;
      const little = view.getUint16(tiffStart, false) === 0x4949;
      const firstIfdOffset = view.getUint32(tiffStart + 4, little);
      const readAscii = (valOffset, count) => {
        if (valOffset + count > maxLen || count < 10) return null;
        let out = '';
        for (let i = 0; i < count - 1; i += 1) {
          const c = view.getUint8(valOffset + i);
          if (c === 0) break;
          out += String.fromCharCode(c);
        }
        return out.trim() || null;
      };
      const scanIfd = (ifdPos) => {
        if (ifdPos + 2 > maxLen) return { dt: null, exifOffset: null };
        const entries = view.getUint16(ifdPos, little);
        let dt = null;
        let exifOffset = null;
        for (let i = 0; i < entries; i += 1) {
          const entry = ifdPos + 2 + i * 12;
          if (entry + 12 > maxLen) break;
          const tag = view.getUint16(entry, little);
          const count = view.getUint32(entry + 4, little);
          const valueOrOffset = view.getUint32(entry + 8, little);
          if (tag === 0x9003 || tag === 0x0132) {
            const str = readAscii(tiffStart + valueOrOffset, count);
            if (str) dt = str;
          } else if (tag === 0x8769) {
            exifOffset = valueOrOffset;
          }
        }
        return { dt, exifOffset };
      };
      const ifd0 = scanIfd(tiffStart + firstIfdOffset);
      if (ifd0.exifOffset) {
        const exifIfd = scanIfd(tiffStart + ifd0.exifOffset);
        if (exifIfd.dt) return normalizeExifToKst(exifIfd.dt);
      }
      if (ifd0.dt) return normalizeExifToKst(ifd0.dt);
      return null;
    } else if ((marker & 0xff00) !== 0xff00) {
      break;
    } else {
      const size = view.getUint16(offset, false);
      if (size < 2) break;
      offset += size;
    }
  }
  return null;
}

function normalizeExifToKst(raw) {
  const m = String(raw || '').match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return raw;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`;
}
