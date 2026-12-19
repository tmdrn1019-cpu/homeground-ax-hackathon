// 합성 데모 데이터. 실명·실제 차량·원본 사진 없음.
const MONTH = '2026-12';
const iso = (day, time) => `${MONTH}-${String(day).padStart(2, '0')}T${time}:00+09:00`;

export function createSeed() {
  const users = [
    { id: 1, name: '데모A', dept: '개발팀', role: 'staff' },
    { id: 2, name: '데모B', dept: '영업팀', role: 'staff' },
    { id: 3, name: '데모C', dept: '개발팀', role: 'staff' },
    { id: 4, name: '데모D', dept: '설계팀', role: 'staff' },
    { id: 5, name: '데모E', dept: '설계팀', role: 'staff' },
    { id: 9, name: '관리자', dept: 'P&C팀', role: 'admin' },
  ];
  const projects = [
    { id: 1, name: 'AX 설비 점검', code: 'AX-026' },
    { id: 2, name: '물류 자동화', code: 'AX-031' },
    { id: 3, name: '스마트팩토리 구축', code: 'AX-044' },
  ];
  const vehicles = [
    { id: 1, plate: '12가 3456', model: '카니발', owner: null, active: 1 },
    { id: 2, plate: '34나 7890', model: '그랜저', owner: null, active: 1 },
    { id: 3, plate: '56다 1234', model: '쏘나타', owner: null, active: 1 },
    { id: 4, plate: '78라 9012', model: '아반떼', owner: 1, active: 1 },
    { id: 5, plate: '89마 4567', model: '모닝', owner: 5, active: 1 },
  ];

  const trips = [];
  const photos = [];
  const expenses = [];
  let pid = 1;
  // 카니발은 마지막 운행이 25,086 → 25,214 km가 되도록 (S32·S35·S48 시안 값)
  const odo = { 1: 24674, 2: 39100, 3: 51200, 4: 41000, 5: 18200 };
  const places = ['판교', '오창', '수원', '평택', '천안', '화성', '용인'];

  function addTrip(o) {
    const id = trips.length + 1;
    const odo1 = o.odo1 ?? odo[o.vehicle];
    const odo2 = odo1 + o.km;
    odo[o.vehicle] = odo2;
    const t = {
      id, driver: o.driver, vehicle: o.vehicle, project: o.project, reservation: null,
      origin: o.origin || '본사', destination: o.destination, state: 'done',
      start: iso(o.day, o.t1), stop: iso(o.day, o.t2), odo1, odo2, km: odo2 - odo1,
      review: o.review || 'pending', flags: '', details: JSON.stringify(o.details || {}), version: 1,
    };
    const startSha = `sha-${id}-s`;
    const endSha = o.samePhoto ? startSha : `sha-${id}-e`;
    const personal = vehicles.find((v) => v.id === o.vehicle).owner != null;
    photos.push({ id: pid++, trip: id, kind: 'start', sha: startSha, uploaded: iso(o.day, o.t1), captured: personal ? (o.noExif ? null : iso(o.day, o.t1)) : null, first_odo: o.manual ? null : (o.ai1 ?? odo1), reason: o.manual ? 'MANUAL_REQUIRED' : 'AI' });
    photos.push({ id: pid++, trip: id, kind: 'end', sha: endSha, uploaded: iso(o.day, o.t2), captured: personal ? (o.noExif ? null : iso(o.day, o.t2)) : null, first_odo: o.manual ? null : (o.ai2 ?? odo2), reason: o.manual ? 'MANUAL_REQUIRED' : 'AI' });
    if (o.receipt) photos.push({ id: pid++, trip: id, kind: 'receipt', sha: `sha-${id}-r`, uploaded: iso(o.day, o.t2), captured: null, first_odo: null, reason: 'ATTACHED' });
    if (personal && o.details) {
      const d = o.details;
      expenses.push({ trip: id, rate: 190, extras: ['toll', 'parking', 'daily', 'holiday', 'other'].reduce((s, k) => s + (d[k] || 0), 0) });
    }
    trips.push(t);
    return t;
  }

  // 법인차량
  const corp = [
    [1, 1, 1, 2, '판교', 82, '09:00', '11:30', { liters: 20, amount: 32000, card: 'corporate' }, 'checked'],
    [1, 3, 2, 3, '오창', 120, '09:00', '13:00', { liters: 20, amount: 32000, card: 'personal' }, 'checked'],
    [2, 2, 1, 4, '수원', 64, '10:00', '12:00', null, 'checked'],
    [3, 3, 3, 5, '평택', 96, '13:00', '16:30', null, 'checked'],
    [1, 4, 2, 8, '천안', 140, '08:30', '14:00', { liters: 25, amount: 40000, card: 'corporate' }, 'checked'],
    [2, 1, 3, 9, '화성', 52, '14:00', '16:00', null, 'pending'],
    [3, 4, 1, 10, '판교', 44, '09:30', '11:00', null, 'checked'],
    [1, 2, 2, 12, '용인', 70, '10:00', '12:30', null, 'pending'],
    [2, 3, 3, 15, '오창', 118, '09:00', '13:30', { liters: 18, amount: 28800, card: 'corporate' }, 'pending'],
    [3, 5, 2, 16, '수원', 60, '13:00', '15:00', null, 'pending'],
    [2, 4, 1, 17, '판교', 42, '09:00', '10:30', null, 'checked'],
    [1, 1, 1, 19, '판교', 128, '09:00', '11:30', { liters: 20, amount: 32000, card: 'corporate' }, 'pending'],
  ];
  for (const [vehicle, driver, project, day, destination, kmv, t1, t2, fuel, review, extra] of corp) {
    addTrip({ vehicle, driver, project, day, destination, km: kmv, t1, t2, details: fuel, review, receipt: !!fuel, ...(extra || {}) });
  }
  // 마지막 카니발 운행: 직원이 도착 값을 60 km 낮게 수정
  const last = trips[trips.length - 1];
  photos.filter((p) => p.trip === last.id && p.kind === 'end').forEach((p) => { p.first_odo = last.odo2 + 60; });
  // 쏘나타 한 건: 수기 입력
  photos.filter((p) => p.trip === 9).forEach((p) => { p.first_odo = null; p.reason = 'MANUAL_REQUIRED'; });

  // 개인차량
  const exp = (d) => ({ document: d.doc, waypoint: d.via ?? null, account: '여비교통비', purpose: d.purpose, company: d.company, memo: d.memo, toll: d.toll || 0, parking: d.parking || 0, daily: d.daily || 0, holiday: 0, other: d.other || 0 });
  addTrip({ vehicle: 4, driver: 1, project: 2, day: 10, origin: '본사', destination: '판교', km: 100, t1: '09:00', t2: '10:40', details: exp({ doc: 'EN-2026-1210', purpose: '외    근', company: '(주)서브원', memo: '설비 회의' }), review: 'checked' });
  addTrip({ vehicle: 4, driver: 1, project: 1, day: 19, origin: '본사', destination: '본사', km: 128, t1: '13:00', t2: '15:32', details: exp({ doc: 'EN-2026-1219', via: '오창', purpose: '국내출장', company: '(주)엘지에너지솔루션', memo: 'AX 설비 점검', toll: 3000, parking: 2000, daily: 10000 }), review: 'pending', noExif: true });
  addTrip({ vehicle: 5, driver: 5, project: 3, day: 18, origin: '본사', destination: '평택', km: 0, t1: '09:00', t2: '11:32', details: exp({ doc: 'EN-2026-1218', purpose: '외    근', company: '(주)한화', memo: '현장 확인' }), review: 'attention', samePhoto: true });
  addTrip({ vehicle: 5, driver: 5, project: 3, day: 11, origin: '본사', destination: '화성', km: 74, t1: '13:00', t2: '15:10', details: exp({ doc: 'EN-2026-1211', purpose: '외    근', company: '(주)성우', memo: '납품 점검', toll: 2400 }), review: 'checked' });

  // 플래그 계산 (참고 서버 validate와 같은 규칙)
  for (const t of trips) t.flags = computeFlags(t, photos).join(',');

  const reservations = [
    { id: 1, vehicle: 1, driver: 1, start: iso(19, '09:00'), stop: iso(19, '12:00'), project: 1, destination: '판교', cancelled: 0 },
    { id: 2, vehicle: 1, driver: 4, start: iso(19, '12:00'), stop: iso(19, '14:00'), project: 2, destination: '수원', cancelled: 0 },
    { id: 3, vehicle: 2, driver: 3, start: iso(19, '10:00'), stop: iso(19, '11:00'), project: 3, destination: '평택', cancelled: 0 },
    { id: 4, vehicle: 2, driver: 2, start: iso(22, '09:00'), stop: iso(22, '18:00'), project: 1, destination: '천안', cancelled: 0 },
    { id: 5, vehicle: 3, driver: 1, start: iso(23, '13:00'), stop: iso(23, '15:00'), project: 2, destination: '판교', cancelled: 0 },
  ];

  const maintenance = [
    { id: 1, vehicle: 1, date: '2026-11-02', item: '엔진오일', odo: 16123, interval: 10000, notice: 1000, cost: 85000 },
    { id: 2, vehicle: 1, date: '2026-06-14', item: '타이어', odo: 8000, interval: 40000, notice: 2000, cost: 520000 },
    { id: 3, vehicle: 2, date: '2026-09-20', item: '엔진오일', odo: 31000, interval: 10000, notice: 1000, cost: 90000 },
    { id: 4, vehicle: 3, date: '2026-10-05', item: '엔진오일', odo: 42500, interval: 10000, notice: 1000, cost: 80000 },
  ];

  return { users, projects, vehicles, trips, photos, expenses, reservations, maintenance, rates: { [MONTH]: 190 }, edits: [], now: iso(19, '08:30') };
}

export function computeFlags(t, photos) {
  const flags = [];
  const latest = (kind) => photos.filter((p) => p.trip === t.id && p.kind === kind).at(-1);
  const p = latest('start'); const q = latest('end');
  if (t.odo1 === t.odo2) flags.push('ZERO');
  if (p && q && p.sha === q.sha) flags.push('SAME_PHOTO');
  if (p && q && (p.first_odo == null || q.first_odo == null)) flags.push('MANUAL');
  if ((p && p.first_odo != null && p.first_odo !== t.odo1) || (q && q.first_odo != null && q.first_odo !== t.odo2)) flags.push('EDITED');
  return flags;
}
