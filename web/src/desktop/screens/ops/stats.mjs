// 운영 통계 (S40·S50·S51) 순수 계산.
import { isPersonalTrip, parseDetails } from '../../lib/model.mjs';
import { kstParts, num } from '../../lib/format.mjs';

export function roundLiters(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

export function fmtLiters(value) {
  const v = roundLiters(value);
  return `${num(v)} L`;
}

// S40 필터: null(전체 법인차량) | 'all'(전체 차량) | 차량 id 문자열/숫자
export function filterTripsForStats(trips, vehicleMap, vehicleFilter) {
  const done = trips.filter((t) => !t.state || t.state === 'done');
  if (vehicleFilter === 'all') return done;
  if (vehicleFilter == null || vehicleFilter === '') {
    return done.filter((t) => !isPersonalTrip(t, vehicleMap));
  }
  const vid = Number(vehicleFilter);
  return done.filter((t) => t.vehicle === vid);
}

// S50 차량 비교용 운행 목록: 'all'이면 전체, 개인차량을 직접 고른 경우 전체 포함, 그 외 법인차량 비교
export function comparisonTripsForStats(trips, vehicleMap, vehicleFilter) {
  const done = trips.filter((t) => !t.state || t.state === 'done');
  if (vehicleFilter === 'all') return done;
  if (vehicleFilter != null && vehicleFilter !== '') {
    const picked = vehicleMap?.get?.(Number(vehicleFilter));
    if (picked && picked.owner != null) return done;
  }
  return done.filter((t) => !isPersonalTrip(t, vehicleMap));
}

export function cardShare(card) {
  const corpAmt = Number(card?.corporate?.amount) || 0;
  const persAmt = Number(card?.personal?.amount) || 0;
  const totalAmt = corpAmt + persAmt;
  if (totalAmt > 0) {
    const corpPct = Math.round((corpAmt / totalAmt) * 100);
    return { corpPct, persPct: 100 - corpPct, totalAmount: totalAmt };
  }
  const corpCnt = Number(card?.corporate?.count) || 0;
  const persCnt = Number(card?.personal?.count) || 0;
  const totalCnt = corpCnt + persCnt;
  if (totalCnt > 0) {
    const corpPct = Math.round((corpCnt / totalCnt) * 100);
    return { corpPct, persPct: 100 - corpPct, totalAmount: 0 };
  }
  return { corpPct: 0, persPct: 0, totalAmount: 0 };
}

// S51 선택 차량 주유 내역 (aggregateStats와 동일 조건: d.liters && d.card)
export function fuelEntriesForVehicle(trips, vehicleId) {
  const vid = Number(vehicleId);
  return trips
    .filter((t) => t.vehicle === vid && (!t.state || t.state === 'done'))
    .map((t) => {
      const d = parseDetails(t);
      if (!d.liters || !d.card) return null;
      return {
        id: t.id,
        start: t.start,
        stop: t.stop,
        driver: t.driver,
        liters: roundLiters(d.liters),
        amount: Number(d.amount) || 0,
        card: d.card === 'personal' ? 'personal' : 'corporate',
      };
    })
    .filter(Boolean)
    .sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')) || (b.id - a.id));
}

export function formatPeriodRange(firstIso, lastIso) {
  const a = kstParts(firstIso);
  const b = kstParts(lastIso);
  if (!a && !b) return '-';
  const sA = a ? `${a.m}.${a.d}` : '';
  const sB = b ? `${b.m}.${b.d}` : '';
  if (!sA) return sB;
  if (!sB || sA === sB) return sA;
  return `${sA} – ${sB}`;
}
