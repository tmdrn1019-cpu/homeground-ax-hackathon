// openapi.json과 같은 경로·요청·오류 형식의 메모리 Mock.
// createDrive(userId)와 같은 인터페이스(call/get/post/put/patch/remove/upload)를 돌려준다.
// /maintenance 는 계약에 없는 제안 경로다 (drive-kit/progress/T2.md 요청 참고).
import { createSeed, computeFlags } from './seed.mjs';
import { freeVehicles, nearestFreeSlot } from '../lib/model.mjs';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function fail(status, detail, extra) {
  throw Object.assign(new Error(detail), { status, detail }, extra || {});
}
const clone = (x) => JSON.parse(JSON.stringify(x));
// 서버(AwareDatetime)처럼 시간대 없는 값이나 잘못된 날짜는 422
const kst = (d) => {
  if (typeof d === 'string' && !/(Z|[+-]\d{2}:\d{2})$/.test(d)) fail(422, 'VALIDATION');
  const ms = new Date(d).getTime();
  if (Number.isNaN(ms)) fail(422, 'VALIDATION');
  const t = new Date(ms + 9 * 36e5).toISOString().slice(0, 19);
  return `${t}+09:00`;
};

export function createMockServer({ seed = createSeed(), latency = 0 } = {}) {
  const db = seed;
  const ids = (list) => list.reduce((m, x) => Math.max(m, x.id), 0) + 1;

  function userOf(id) {
    const u = db.users.find((x) => x.id === Number(id));
    if (!u) fail(404, 'NOT_FOUND');
    return u;
  }
  const admin = (u) => { if (u.role !== 'admin') fail(403, 'FORBIDDEN'); };
  const access = (u, driver) => { if (u.id !== driver) admin(u); };
  function trip(u, id) {
    const t = db.trips.find((x) => x.id === Number(id));
    if (!t) fail(404, 'NOT_FOUND');
    access(u, t.driver);
    return { ...clone(t), details: JSON.parse(t.details || '{}') };
  }
  const vehicle = (id) => db.vehicles.find((v) => v.id === Number(id));
  const need = (ok, detail, status = 422) => { if (!ok) fail(status, detail); };
  const str = (v) => typeof v === 'string' && v.trim().length > 0;

  function validate(t, a, z, x, y) {
    need(a <= z && x <= y, 'REVERSED');
    need(!db.trips.some((o) => o.id !== t.id && (o.vehicle === t.vehicle || o.driver === t.driver) && o.state === 'done' && o.start < z && o.stop > a), 'DUPLICATE_TRIP', 409);
    return computeFlags({ ...t, odo1: x, odo2: y }, db.photos);
  }

  function exportBlob(u, kind, q) {
    const month = q.get('month');
    need(/^20\d{2}-(0[1-9]|1[0-2])$/.test(month || ''), 'MONTH');
    const corp = kind === 'corporate';
    let driver = q.get('driver') ? Number(q.get('driver')) : null;
    const veh = q.get('vehicle') ? Number(q.get('vehicle')) : null;
    if (corp) { admin(u); need(veh != null, 'VEHICLE_REQUIRED'); } else { if (driver == null) driver = u.id; access(u, driver); }
    let rows = db.trips.filter((t) => t.state === 'done' && t.start.slice(0, 7) === month && (corp
      ? vehicle(t.vehicle)?.owner == null && t.vehicle === veh && t.review === 'checked'
      : vehicle(t.vehicle)?.owner != null && t.driver === driver && db.expenses.some((e) => e.trip === t.id)));
    const day = q.get('day');
    if (day) rows = rows.filter((t) => Number(t.start.slice(8, 10)) === Number(day));
    need(rows.length, 'EMPTY', 404);
    if (!corp) need(rows.length <= 71, 'SPLIT_PERIOD', 409);
    if (!corp) need(new Set(rows.map((t) => db.expenses.find((e) => e.trip === t.id).rate)).size === 1, 'MIXED_RATES', 409);
    // 실제 xlsx 생성은 서버(T5) 담당. Mock은 표시용 빈 파일.
    return new Blob([`MOCK ${kind} ${month} rows=${rows.length}`], { type: XLSX });
  }

  function photoBlob(p) {
    const value = p.first_odo != null ? p.first_odo.toLocaleString('ko-KR') : '------';
    const label = p.kind === 'receipt' ? '영수증 (데모)' : `${p.kind === 'start' ? '출발' : '도착'} 계기판 (데모)`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
<rect width="800" height="600" fill="#1c2433"/><circle cx="250" cy="300" r="170" fill="none" stroke="#3b4a66" stroke-width="18"/>
<circle cx="550" cy="300" r="170" fill="none" stroke="#3b4a66" stroke-width="18"/>
<rect x="300" y="420" width="200" height="70" rx="10" fill="#0d1320" stroke="#5b6b8a"/>
<text x="400" y="468" fill="#e6f0ff" font-family="monospace" font-size="34" text-anchor="middle">${value}</text>
<text x="400" y="520" fill="#9fb0cc" font-family="sans-serif" font-size="20" text-anchor="middle">ODO km</text>
<text x="40" y="60" fill="#9fb0cc" font-family="sans-serif" font-size="24">${label} #${p.id}</text></svg>`;
    return new Blob([svg], { type: 'image/svg+xml' });
  }

  function handle(userId, method, rawPath, body) {
    const url = new URL(rawPath, 'http://mock');
    // S25 직원 선택 전에는 사용자 없이 직원 목록·조직도만 허용 (데모 진입용)
    const u =
      userId == null && method === 'GET' && (url.pathname === '/users' || url.pathname === '/org-chart')
        ? { id: 0, role: 'staff' }
        : userOf(userId);
    const q = url.searchParams;
    const seg = url.pathname.replace(/^\/+/, '').split('/');
    const [root, id, sub] = seg;
    const route = `${method} /${root}${id ? '/:id' : ''}${sub ? `/${sub}` : ''}`;

    switch (route) {
      case 'GET /users': {
        const s = q.get('q') || '';
        return db.users.filter((x) => (x.name + x.dept).includes(s)).map(({ id: i, name, dept, role }) => ({ id: i, name, dept, role }));
      }
      case 'GET /org-chart': {
        const byDept = new Map();
        for (const x of db.users) {
          if (!byDept.has(x.dept)) byDept.set(x.dept, []);
          byDept.get(x.dept).push({ id: x.id, EmpName: x.name, role: x.role });
        }
        return [...byDept.entries()].map(([DeptName, employees], idx) => ({
          DeptSeq: idx + 1,
          UppDeptSeq: 0,
          DeptName,
          employees,
          children: [],
        }));
      }
      case 'GET /projects': {
        const s = (q.get('q') || '').toLowerCase();
        return db.projects.filter((p) => (p.name + p.code).toLowerCase().includes(s));
      }
      case 'GET /fuel-prices':
        return {
          provider: 'opinet',
          live: false,
          configured: false,
          cached: false,
          sido: q.get('sido') || '00',
          regionName: '전국 평균',
          tradeDate: '2026-12-19',
          sourceLabel: '오피넷 API 키 미설정 · 최근 공시 참고가',
          prices: { gasoline: 1834, diesel: 1824, lpg: 1050, hybrid: 1834, ev: 340 },
          exactPrices: { gasoline: 1833.5, diesel: 1824.2, lpg: 1050.0, ev: 340 },
          diffs: { gasoline: -18.7, diesel: -15.9, lpg: 0 },
          regions: [{ code: '00', name: '전국 평균' }, { code: '01', name: '서울' }, { code: '02', name: '경기' }],
          setupUrl: 'https://www.opinet.co.kr/user/custapi/custApiInfo.do',
          error: null,
        };
      case 'GET /vehicles':
        return db.vehicles.filter((v) => v.active && (v.owner == null || v.owner === u.id || u.role === 'admin')).map(clone);
      case 'POST /vehicles': {
        need(str(body?.plate) && str(body?.model), 'INVALID_CAR');
        if (!body.personal) admin(u);
        need(!db.vehicles.some((v) => v.plate === body.plate.trim()), 'CONFLICT', 409);
        const v = { id: ids(db.vehicles), plate: body.plate.trim(), model: body.model.trim(), owner: body.personal ? u.id : null, active: 1 };
        db.vehicles.push(v);
        return { id: v.id };
      }
      case 'PUT /vehicles/:id': {
        admin(u);
        const v = vehicle(id);
        need(v && v.active && v.owner == null && !body?.personal && str(body?.plate) && str(body?.model), 'INVALID_CAR');
        need(!db.vehicles.some((o) => o.id !== v.id && o.plate === body.plate.trim()), 'CONFLICT', 409);
        v.plate = body.plate.trim(); v.model = body.model.trim();
        return { id: v.id };
      }
      case 'DELETE /vehicles/:id': {
        admin(u);
        const now = db.now;
        need(!db.reservations.some((r) => r.vehicle === Number(id) && !r.cancelled && r.stop > now) && !db.trips.some((t) => t.vehicle === Number(id) && t.state !== 'done'), 'BUSY', 409);
        const v = vehicle(id);
        need(v && v.owner == null && v.active, 'NOT_FOUND', 404);
        v.active = 0;
        return { id: v.id };
      }
      case 'GET /reservations':
        return db.reservations.map((r) => ({ ...clone(r), destination: r.driver === u.id || u.role === 'admin' ? r.destination : null }));
      case 'POST /reservations':
      case 'PUT /reservations/:id': {
        const editing = method === 'PUT';
        let driver = u.id;
        if (editing) {
          const r = db.reservations.find((x) => x.id === Number(id) && !x.cancelled);
          need(r, 'NOT_FOUND', 404);
          access(u, r.driver);
          need(!db.trips.some((t) => t.reservation === r.id), 'IN_USE', 409);
          driver = r.driver;
        }
        need(body && Number.isInteger(body.vehicle) && str(body.start) && str(body.stop) && Number.isInteger(body.project) && str(body.destination), 'VALIDATION');
        if (body.driver != null) { access(u, body.driver); driver = body.driver; }
        const v = vehicle(body.vehicle);
        need(v && v.active && v.owner == null, 'NOT_FOUND', 404);
        const a = kst(body.start); const z = kst(body.stop);
        need(a < z, 'TIME');
        const excludeId = editing ? Number(id) : -1;
        need(!db.reservations.some((r) => !r.cancelled && r.driver === driver && r.start < z && r.stop > a && r.id !== excludeId), 'DRIVER_BUSY', 409);
        const clashRow = db.reservations.find((r) => !r.cancelled && r.vehicle === body.vehicle && r.start < z && r.stop > a && r.id !== excludeId);
        if (clashRow) {
          const driverUser = db.users.find((x) => x.id === clashRow.driver);
          const rawSlot = nearestFreeSlot(db.reservations, body.vehicle, a, z, editing ? Number(id) : undefined);
          const alternativeSlot = rawSlot ? { start: kst(rawSlot.start), stop: kst(rawSlot.stop) } : null;
          const alternativeVehicles = freeVehicles(db.reservations, db.vehicles.filter((x) => x.active), a, z, body.vehicle).map(clone);
          fail(409, 'SLOT_TAKEN', {
            conflict: {
              id: clashRow.id,
              vehicle: clashRow.vehicle,
              driver: clashRow.driver,
              driverName: driverUser?.name || null,
              start: clashRow.start,
              stop: clashRow.stop,
            },
            alternativeSlot,
            alternativeVehicles,
          });
        }
        const row = { vehicle: body.vehicle, driver, start: a, stop: z, project: body.project, destination: body.destination.trim() };
        if (!editing) { const r = { id: ids(db.reservations), ...row, cancelled: 0 }; db.reservations.push(r); return { id: r.id }; }
        Object.assign(db.reservations.find((x) => x.id === Number(id)), row);
        return { id: Number(id) };
      }
      case 'DELETE /reservations/:id': {
        const r = db.reservations.find((x) => x.id === Number(id) && !x.cancelled);
        need(r, 'NOT_FOUND', 404);
        access(u, r.driver);
        need(!db.trips.some((t) => t.reservation === r.id), 'IN_USE', 409);
        r.cancelled = 1;
        return { id: r.id, cancelled: true };
      }
      case 'GET /trips': {
        let driver = q.get('driver') ? Number(q.get('driver')) : null;
        if (driver != null) access(u, driver);
        if (u.role !== 'admin') driver = u.id;
        const veh = q.get('vehicle') ? Number(q.get('vehicle')) : null;
        const month = q.get('month') || '';
        const review = q.get('review') || '';
        return db.trips
          .filter((t) => (driver == null || t.driver === driver) && (veh == null || t.vehicle === veh) && (t.start || '').startsWith(month) && (!review || t.review === review))
          .sort((a, b) => b.id - a.id)
          .map((t) => ({ ...clone(t), personal_owner: vehicle(t.vehicle)?.owner ?? null }));
      }
      case 'GET /trips/:id': {
        const t = trip(u, id);
        t.photos = db.photos.filter((p) => p.trip === t.id).map(({ id: i, kind, uploaded, captured, first_odo, reason }) => ({ id: i, kind, uploaded, captured, first_odo, reason }));
        t.edits = db.edits.filter((e) => e.trip === t.id).map(clone);
        t.expenses = db.expenses.filter((e) => e.trip === t.id).map((e) => ({ rate: e.rate, extras: e.extras, total: e.rate * t.km + e.extras }));
        return t;
      }
      case 'PATCH /trips/:id/review': {
        admin(u);
        const t = trip(u, id);
        need(body && Number.isInteger(body.version) && ['checked', 'attention', 'pending'].includes(body.review) && str(body.reason), 'VALIDATION');
        need(t.state === 'done' && t.version === body.version, 'STALE', 409);
        const a = body.start ? kst(body.start) : t.start;
        const z = body.stop ? kst(body.stop) : t.stop;
        need(a.slice(0, 7) === t.start.slice(0, 7), 'MONTH_CHANGE');
        const odoOk = (v) => v == null || (Number.isInteger(v) && v >= 0 && v <= 99999999);
        need(odoOk(body.odo1) && odoOk(body.odo2), 'VALIDATION');
        const x = body.odo1 ?? t.odo1; const y = body.odo2 ?? t.odo2;
        const flags = validate(t, a, z, x, y);
        const row = db.trips.find((o) => o.id === t.id);
        Object.assign(row, { start: a, stop: z, odo1: x, odo2: y, km: y - x, review: body.review, flags: flags.join(','), version: row.version + 1 });
        const next = trip(u, id);
        db.edits.push({ id: db.edits.length + 1, trip: t.id, actor: u.id, prior: JSON.stringify(t), new: JSON.stringify(next), reason: body.reason.trim(), ts: kst(Date.now()) });
        return next;
      }
      case 'POST /reviews/:id': {
        need(id === 'batch', 'NOT_FOUND', 404);
        admin(u);
        let targetIds = null;
        const rawBatchIds = body?.tripIds !== undefined ? body.tripIds : body?.ids;
        if (rawBatchIds !== undefined && rawBatchIds !== null) {
          need(Array.isArray(rawBatchIds), 'VALIDATION');
          const seen = new Set();
          targetIds = [];
          for (const rawId of rawBatchIds) {
            need(Number.isInteger(rawId) && rawId > 0, 'VALIDATION');
            if (!seen.has(rawId)) {
              seen.add(rawId);
              targetIds.push(rawId);
            }
          }
        }
        let reason = '일괄 확인';
        if (body?.reason !== undefined && body?.reason !== null) {
          need(typeof body.reason === 'string', 'VALIDATION');
          if (body.reason.trim()) reason = body.reason.trim();
        }
        const rowsToInspect = targetIds !== null
          ? targetIds.map((tid) => ({ id: tid, row: db.trips.find((x) => x.id === tid) || null }))
          : db.trips.filter((x) => x.state === 'done' && x.review === 'pending').map((row) => ({ id: row.id, row }));
        const confirmed = [];
        const skipped = [];
        const ts = kst(Date.now());
        for (const { id: tid, row } of rowsToInspect) {
          if (!row) { skipped.push({ id: tid, reason: 'NOT_FOUND' }); continue; }
          if (row.state !== 'done') { skipped.push({ id: row.id, reason: 'NOT_DONE' }); continue; }
          if (row.review !== 'pending') { skipped.push({ id: row.id, reason: 'NOT_PENDING' }); continue; }
          if ((row.flags || '').trim() !== '') { skipped.push({ id: row.id, reason: 'HAS_FLAGS' }); continue; }
          const prior = { ...clone(row), details: JSON.parse(row.details || '{}') };
          row.review = 'checked';
          row.version += 1;
          const next = { ...clone(row), details: JSON.parse(row.details || '{}') };
          db.edits.push({ id: db.edits.length + 1, trip: row.id, actor: u.id, prior: JSON.stringify(prior), new: JSON.stringify(next), reason, ts });
          confirmed.push(row.id);
        }
        return { confirmed, skipped };
      }
      case 'GET /photos/:id': {
        const p = db.photos.find((x) => x.id === Number(id));
        need(p, 'NOT_FOUND', 404);
        trip(u, p.trip);
        return photoBlob(p);
      }
      case 'GET /rates/:id': {
        need(/^20\d{2}-(0[1-9]|1[0-2])$/.test(id), 'MONTH');
        return { rate: db.rates[id] ?? 190 };
      }
      case 'PUT /rates/:id': {
        admin(u);
        need(/^20\d{2}-(0[1-9]|1[0-2])$/.test(id), 'MONTH');
        need(Number.isInteger(body?.rate) && body.rate > 0 && body.rate <= 10000, 'VALIDATION');
        db.rates[id] = body.rate;
        return { rate: body.rate };
      }
      case 'GET /exports/:id':
        need(['corporate', 'personal'].includes(id), 'VALIDATION');
        return exportBlob(u, id, q);
      case 'GET /maintenance': {
        admin(u);
        const veh = q.get('vehicle') ? Number(q.get('vehicle')) : null;
        return db.maintenance.filter((m) => veh == null || m.vehicle === veh).sort((a, b) => b.date.localeCompare(a.date)).map(clone);
      }
      case 'POST /maintenance': {
        admin(u);
        need(body && Number.isInteger(body.vehicle) && str(body.date) && str(body.item) && Number.isInteger(body.odo) && Number.isInteger(body.interval) && body.interval > 0, 'VALIDATION');
        const m = { id: ids(db.maintenance), vehicle: body.vehicle, date: body.date, item: body.item.trim(), odo: body.odo, interval: body.interval, notice: body.notice ?? 1000, cost: body.cost ?? 0 };
        db.maintenance.push(m);
        return m;
      }
      default:
        fail(404, 'NOT_FOUND');
    }
    return null;
  }

  function client(userId) {
    async function call(method, path, payload) {
      if (latency) await new Promise((r) => setTimeout(r, latency));
      const body = payload === undefined || payload instanceof FormData ? payload : clone(payload);
      return handle(userId, method, path, body);
    }
    return {
      call,
      get: (p) => call('GET', p),
      post: (p, b) => call('POST', p, b),
      put: (p, b) => call('PUT', p, b),
      patch: (p, b) => call('PATCH', p, b),
      remove: (p) => call('DELETE', p),
      upload: () => Promise.reject(Object.assign(new Error('STATE'), { status: 409, detail: 'STATE' })),
    };
  }

  return { client, db };
}
