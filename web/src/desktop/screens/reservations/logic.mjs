// 예약(S28~S30, S36~S37)과 법인차량(S38) 화면의 순수 계산 모듈.
import { activeReservations, conflictsFor, driverConflictsFor, freeVehicles, nearestFreeSlot, overlaps } from '../../lib/model.mjs';
import { dayKey, fmtDate, fmtTime, hoursBetween, kstParts, toIso } from '../../lib/format.mjs';

export const TIMELINE_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

export const TIME_OPTIONS = (() => {
  const list = [];
  for (let h = 0; h < 24; h += 1) {
    const hh = String(h).padStart(2, '0');
    list.push([`${hh}:00`, `${hh}:00`]);
    list.push([`${hh}:30`, `${hh}:30`]);
  }
  return list;
})();

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function shiftDay(dayStr, delta) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function slotRangeIso(day, hour) {
  const start = toIso(day, `${pad2(hour)}:00`);
  const stop = hour + 1 >= 24 ? toIso(shiftDay(day, 1), '00:00') : toIso(day, `${pad2(hour + 1)}:00`);
  return { start, stop };
}

export function slotReservation(reservations, vehicleId, day, hour) {
  const { start, stop } = slotRangeIso(day, hour);
  return activeReservations(reservations).find(
    (r) => r.vehicle === vehicleId && overlaps(start, stop, r.start, r.stop),
  ) || null;
}

export function corporateVehicles(vehicles) {
  return (vehicles || []).filter((v) => v.owner == null && v.active !== 0);
}

export function personalVehicles(vehicles) {
  return (vehicles || []).filter((v) => v.owner != null && v.active !== 0);
}

export function filterTimelineVehicles(vehicles, reservations, day, tab, actorId) {
  const corp = corporateVehicles(vehicles);
  if (tab === 'available') {
    return corp.filter((v) => TIMELINE_HOURS.some((h) => !slotReservation(reservations, v.id, day, h)));
  }
  if (tab === 'mine') {
    const dayStart = toIso(day, '00:00');
    const dayEnd = toIso(shiftDay(day, 1), '00:00');
    return corp.filter((v) =>
      activeReservations(reservations).some(
        (r) => r.vehicle === v.id && r.driver === actorId && overlaps(dayStart, dayEnd, r.start, r.stop),
      ),
    );
  }
  return corp;
}

export function formatHourLabel(iso, baseDay = null) {
  const p = kstParts(iso);
  if (!p) return '-';
  const hh = Number(p.hh);
  const mm = Number(p.mm);
  const timeText = mm === 0 ? `${hh}시` : `${hh}시 ${pad2(mm)}분`;
  const dk = `${p.y}-${p.m}-${p.d}`;
  if (baseDay && dk !== baseDay) return `${p.m}.${p.d} ${timeText}`;
  return timeText;
}

export function formatRangeKst(startIso, stopIso) {
  if (!startIso || !stopIso) return '-';
  const d1 = dayKey(startIso);
  const d2 = dayKey(stopIso);
  if (d1 === d2) return `${fmtDate(startIso)} ${fmtTime(startIso)} – ${fmtTime(stopIso)}`;
  return `${fmtDate(startIso)} ${fmtTime(startIso)} – ${fmtDate(stopIso)} ${fmtTime(stopIso)}`;
}

export function formatTimeOnlyRange(startIso, stopIso, baseDay = null) {
  if (!startIso || !stopIso) return '-';
  const d1 = dayKey(startIso);
  const d2 = dayKey(stopIso);
  if (baseDay && d1 === baseDay && d2 === baseDay) return `${fmtTime(startIso)} – ${fmtTime(stopIso)}`;
  if (d1 === d2) return `${fmtDate(startIso)} ${fmtTime(startIso)} – ${fmtTime(stopIso)}`;
  return `${fmtDate(startIso)} ${fmtTime(startIso)} – ${fmtDate(stopIso)} ${fmtTime(stopIso)}`;
}

export function formatDuration(hours) {
  if (hours == null || Number.isNaN(hours) || hours <= 0) return '-';
  const rounded = Math.round(hours * 10) / 10;
  return `${rounded}시간`;
}

export function formatConflictMessage(conflicts, userMap, requestStartIso = null) {
  if (!conflicts || !conflicts.length) return '같은 시간에 이미 예약이 있습니다.';
  const sorted = conflicts.slice().sort((a, b) => new Date(a.start) - new Date(b.start));
  const first = sorted[0];
  const name = userMap?.get?.(first.driver)?.name || first.driverName || first.driver_name || `직원 #${first.driver}`;
  const baseDay = requestStartIso ? dayKey(requestStartIso) : dayKey(first.start);
  const startLabel = formatHourLabel(first.start, baseDay);
  const extra = sorted.length > 1 ? ` (외 ${sorted.length - 1}건)` : '';
  return `${startLabel}부터 ${name} 님의 예약과 겹칩니다.${extra}`;
}

export function formatDriverConflictMessage(driverConflicts, vehicleMap, requestStartIso = null) {
  if (!driverConflicts || !driverConflicts.length) {
    return '이미 예약한 시간입니다. 다른 시간대를 선택해 주세요.';
  }
  const sorted = driverConflicts.slice().sort((a, b) => new Date(a.start) - new Date(b.start));
  const first = sorted[0];
  const car = vehicleMap?.get?.(first.vehicle);
  const carLabel = car ? ` (${car.model} · ${car.plate})` : '';
  const baseDay = requestStartIso ? dayKey(requestStartIso) : dayKey(first.start);
  const startLabel = formatHourLabel(first.start, baseDay);
  return `이미 ${startLabel}부터 내 예약${carLabel}이 있습니다. 다른 시간대를 선택해 주세요.`;
}

export function toFormParts(iso) {
  const p = kstParts(iso);
  if (!p) return { date: '', time: '' };
  return { date: `${p.y}-${p.m}-${p.d}`, time: `${p.hh}:${p.mm}` };
}

export function toKstIso(iso) {
  const { date, time } = toFormParts(iso);
  return date && time ? toIso(date, time) : '';
}

export function validateReservationForm(form, { requireDriver = false } = {}) {
  const missing = [];
  const fieldErrors = {};
  if (!form.vehicle) {
    missing.push('차량');
    fieldErrors.vehicle = '차량을 선택해 주세요.';
  }
  if (requireDriver && !form.driver) {
    missing.push('예약자');
    fieldErrors.driver = '예약자를 선택해 주세요.';
  }
  if (!form.startDate || !form.startTime) {
    missing.push('시작 일시');
    fieldErrors.start = '시작 날짜와 시각을 선택해 주세요.';
  }
  if (!form.stopDate || !form.stopTime) {
    missing.push('종료 일시');
    fieldErrors.stop = '종료 날짜와 시각을 선택해 주세요.';
  }
  if (!form.destination || !form.destination.trim()) {
    missing.push('목적지');
    fieldErrors.destination = '목적지를 입력해 주세요.';
  }
  if (!form.project) {
    missing.push('프로젝트');
    fieldErrors.project = '프로젝트를 선택해 주세요.';
  }

  const startIso = form.startDate && form.startTime ? toIso(form.startDate, form.startTime) : '';
  const stopIso = form.stopDate && form.stopTime ? toIso(form.stopDate, form.stopTime) : '';
  let timeError = '';
  let hours = null;
  if (startIso && stopIso) {
    if (new Date(startIso) >= new Date(stopIso)) {
      timeError = '종료 시각은 시작보다 늦어야 합니다.';
      fieldErrors.stop = timeError;
    } else {
      hours = hoursBetween(startIso, stopIso);
    }
  }

  const valid = missing.length === 0 && !timeError;
  return { valid, missing, fieldErrors, timeError, hours, startIso, stopIso };
}

export function computeConflictInfo(
  reservations,
  vehicles,
  { vehicleId, driverId = null, startIso, stopIso, excludeId = null },
) {
  if (!vehicleId || !startIso || !stopIso) {
    return { kind: null, driverConflicts: [], conflicts: [], nearestSlot: null, altVehicles: [] };
  }
  if (new Date(startIso) >= new Date(stopIso)) {
    return { kind: null, driverConflicts: [], conflicts: [], nearestSlot: null, altVehicles: [] };
  }
  const driverConflicts = driverId != null
    ? driverConflictsFor(reservations, driverId, startIso, stopIso, excludeId)
    : [];
  if (driverConflicts.length > 0) {
    const rawSlot = nearestFreeSlot(reservations, vehicleId, startIso, stopIso, excludeId, driverId);
    const nearestSlot = rawSlot ? { start: toKstIso(rawSlot.start), stop: toKstIso(rawSlot.stop) } : null;
    return { kind: 'driver', driverConflicts, conflicts: [], nearestSlot, altVehicles: [] };
  }
  const conflicts = conflictsFor(reservations, vehicleId, startIso, stopIso, excludeId);
  if (!conflicts.length) {
    return { kind: null, driverConflicts: [], conflicts: [], nearestSlot: null, altVehicles: [] };
  }
  const rawSlot = nearestFreeSlot(reservations, vehicleId, startIso, stopIso, excludeId, driverId);
  const nearestSlot = rawSlot ? { start: toKstIso(rawSlot.start), stop: toKstIso(rawSlot.stop) } : null;
  const altVehicles = freeVehicles(reservations, vehicles, startIso, stopIso, vehicleId);
  return { kind: 'vehicle', driverConflicts: [], conflicts, nearestSlot, altVehicles };
}

function normalizeServerSlot(slot) {
  if (!slot || !slot.start || !slot.stop) return null;
  const start = toKstIso(slot.start) || slot.start;
  const stop = toKstIso(slot.stop) || slot.stop;
  return { start, stop };
}

// 서버 409 SLOT_TAKEN / DRIVER_BUSY 응답의 alternativeSlot / alternativeVehicles를 우선 사용하고, 없을 때만 클라이언트 계산으로 폴백한다.
export function resolveServerConflict(
  err,
  freshReservations,
  vehicles,
  { vehicleId, driverId = null, startIso, stopIso, excludeId = null },
) {
  const errCode = err?.code || err?.detail;
  const fallback = computeConflictInfo(freshReservations, vehicles, {
    vehicleId,
    driverId,
    startIso,
    stopIso,
    excludeId,
  });

  const serverConflict = err?.conflict ?? err?.data?.conflict ?? err?.data?.alternatives?.conflict ?? null;
  const serverSlot = err?.alternativeSlot ?? err?.data?.alternativeSlot ?? err?.data?.alternatives?.nearestSlot ?? null;
  const serverVehicles = err?.alternativeVehicles ?? err?.data?.alternativeVehicles ?? err?.data?.alternatives?.otherVehicles ?? null;
  const kind = fallback.kind || (errCode === 'DRIVER_BUSY' ? 'driver' : 'vehicle');

  const driverConflicts = fallback.driverConflicts.length > 0
    ? fallback.driverConflicts
    : (kind === 'driver' && serverConflict ? [serverConflict] : []);

  const conflicts = fallback.conflicts.length > 0
    ? fallback.conflicts
    : (kind !== 'driver' && serverConflict ? [serverConflict] : []);

  const nearestSlot = normalizeServerSlot(serverSlot) ?? fallback.nearestSlot;

  let altVehicles = kind === 'driver' ? [] : fallback.altVehicles;
  if (kind !== 'driver' && Array.isArray(serverVehicles)) {
    const byId = new Map((vehicles || []).map((v) => [v.id, v]));
    altVehicles = serverVehicles.map((v) => {
      const known = byId.get(v.id);
      return known ? { ...known, ...v } : v;
    });
  }

  return {
    kind,
    driverConflicts,
    conflicts,
    nearestSlot,
    altVehicles,
    fromServer: true,
  };
}

export function reservationStatus(r, nowIso) {
  if (r.cancelled) return { key: 'cancelled', label: '취소됨', tone: 'neutral' };
  const now = new Date(nowIso).getTime();
  const s = new Date(r.start).getTime();
  const e = new Date(r.stop).getTime();
  if (now >= s && now < e) return { key: 'active', label: '예약 중', tone: 'info' };
  if (now < s) return { key: 'upcoming', label: '예약 확정', tone: 'success' };
  return { key: 'ended', label: '이용 완료', tone: 'neutral' };
}

export function filterAdminReservations(reservations, { vehicle, driver, from, to, status }, nowIso) {
  const fromIso = from ? toIso(from, '00:00') : null;
  const toIsoEnd = to ? toIso(shiftDay(to, 1), '00:00') : null;
  return (reservations || [])
    .filter((r) => {
      if (vehicle && r.vehicle !== Number(vehicle)) return false;
      if (driver && r.driver !== Number(driver)) return false;
      if (fromIso && new Date(r.stop) <= new Date(fromIso)) return false;
      if (toIsoEnd && new Date(r.start) >= new Date(toIsoEnd)) return false;
      if (status === 'active' && r.cancelled) return false;
      if (status === 'cancelled' && !r.cancelled) return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      if (Boolean(a.cancelled) !== Boolean(b.cancelled)) return a.cancelled ? 1 : -1;
      const aTime = new Date(a.start).getTime();
      const bTime = new Date(b.start).getTime();
      const now = nowIso ? new Date(nowIso).getTime() : 0;
      if (now) {
        const aFuture = new Date(a.stop).getTime() > now;
        const bFuture = new Date(b.stop).getTime() > now;
        if (aFuture !== bFuture) return aFuture ? -1 : 1;
      }
      return aTime - bTime || a.id - b.id;
    });
}

export function vehicleReservationStatus(vehicleId, reservations, nowIso) {
  const nowMs = new Date(nowIso).getTime();
  const today = dayKey(nowIso);
  const list = activeReservations(reservations || [])
    .filter((r) => r.vehicle === vehicleId)
    .sort((a, b) => new Date(a.start) - new Date(b.start));

  const ongoing = list.find((r) => new Date(r.start).getTime() <= nowMs && nowMs < new Date(r.stop).getTime());
  const upcoming = list.filter((r) => new Date(r.start).getTime() > nowMs);
  const nextRes = upcoming[0] || null;
  const todayRemaining = upcoming.find((r) => dayKey(r.start) === today);

  let nextText = '없음';
  if (nextRes) {
    nextText = dayKey(nextRes.start) === today
      ? fmtTime(nextRes.start)
      : `${fmtDate(nextRes.start)} ${fmtTime(nextRes.start)}`;
  } else if (ongoing) {
    nextText = `~${fmtTime(ongoing.stop)} 진행 중`;
  }

  if (ongoing) {
    return { status: 'in_use', label: '예약 중', tone: 'info', nextText, current: ongoing, next: nextRes };
  }
  if (todayRemaining) {
    return { status: 'reserved', label: '예약 확정', tone: 'warning', nextText, current: null, next: todayRemaining };
  }
  return { status: 'available', label: '사용 가능', tone: 'success', nextText, current: null, next: nextRes };
}

export function validateVehicleForm({ plate, model }) {
  const fieldErrors = {};
  const missing = [];
  if (!plate || !plate.trim()) {
    missing.push('차량번호');
    fieldErrors.plate = '차량번호를 입력해 주세요.';
  }
  if (!model || !model.trim()) {
    missing.push('차종');
    fieldErrors.model = '차종을 입력해 주세요.';
  }
  return { valid: missing.length === 0, missing, fieldErrors };
}
