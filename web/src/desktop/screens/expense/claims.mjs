// S26·S27·S41 공용: 한 직원의 한 달 개인차량 운행과 청구액.
import { claimOf, isPersonalTrip, parseDetails } from '../../lib/model.mjs';

// 목록에는 expenses·photos가 없어서 상세를 같이 불러온다 (한 달 최대 71건).
export async function loadClaims(api, { month, driver, vehicleMap }) {
  const q = new URLSearchParams({ month });
  if (driver != null) q.set('driver', driver);
  const [list, rateRow] = await Promise.all([api.get(`/trips?${q}`), api.get(`/rates/${month}`)]);
  const personal = list.filter((t) => t.state === 'done' && isPersonalTrip(t, vehicleMap));
  const details = await Promise.all(personal.map((t) => api.get(`/trips/${t.id}`)));
  const rows = details
    .map((t) => ({ ...t, d: parseDetails(t), claim: claimOf(t, rateRow.rate), claimed: !!t.expenses?.length }))
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));
  // 합계는 경비가 등록된 운행만 (서버 정산서와 같은 범위)
  return { rows, rate: rateRow.rate, totals: totalsOf(rows.filter((r) => r.claimed)) };
}

export function totalsOf(rows) {
  const t = { km: 0, fuel: 0, toll: 0, parking: 0, daily: 0, holiday: 0, other: 0, extras: 0, total: 0, count: rows.length };
  for (const r of rows) {
    t.km += r.km || 0; t.fuel += r.claim.fuel; t.extras += r.claim.extras; t.total += r.claim.total;
    for (const k of ['toll', 'parking', 'daily', 'holiday', 'other']) t[k] += Number(r.d[k]) || 0;
  }
  return t;
}

export function routeOf(r) {
  return [r.origin, r.d.waypoint, r.destination].filter(Boolean).join(' → ');
}
