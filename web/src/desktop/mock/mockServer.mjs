// openapi.json과 같은 경로·요청·오류 형식의 메모리 Mock.
// createDrive(userId)와 같은 인터페이스(call/get/post/put/patch/remove/upload)를 돌려준다.
// /maintenance 는 계약에 없는 제안 경로다 (drive-kit/progress/T2.md 요청 참고).
import { createSeed, computeFlags } from './seed.mjs';
import {
  DEFAULT_FUEL_PRICES,
  computeMonthlyOperatingCost,
  createDemoScenarioData,
  optimizeDispatch,
  recommendVehicleForReservation,
} from '../screens/ops/operatingCost.mjs';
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
      case 'POST /agent/:id/chat': {
        need(id === 'finance', 'NOT_FOUND', 404);
        admin(u);
        const msgs = body?.messages;
        need(Array.isArray(msgs) && msgs.length >= 1 && msgs.length <= 12, 'VALIDATION');
        for (const m of msgs) {
          need(m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string', 'VALIDATION');
          const trimmed = m.content.trim();
          need(trimmed.length >= 1 && trimmed.length <= 500, 'VALIDATION');
        }
        need(msgs[msgs.length - 1].role === 'user', 'VALIDATION');
        const month = body?.month ? String(body.month).trim() : (db.now || '2026-12-19').slice(0, 7);
        need(/^20\d{2}-(0[1-9]|1[0-2])$/.test(month), 'MONTH');
        if (body?.settings != null) {
          need(typeof body.settings === 'object' && !Array.isArray(body.settings), 'VALIDATION');
          need(new TextEncoder().encode(JSON.stringify(body.settings)).length <= 50 * 1024, 'VALIDATION');
        }
        return buildMockFinanceChatReply(db, msgs[msgs.length - 1].content.trim(), month, body?.settings || {});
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

function buildMockFinanceChatReply(db, question, month, settings = {}) {
  const q = String(question || '').trim();
  const mode = settings.mode === 'live' ? 'live' : 'demo';
  const fuelPrices = { ...DEFAULT_FUEL_PRICES, ...(settings.fuelPrices || {}) };
  const won = (v) => `${Math.round(Number(v || 0)).toLocaleString('ko-KR')}원`;
  const num = (v) => Number(v || 0).toLocaleString('ko-KR');

  const tripMatch = /(?:운행\s*#?(\d+)|#(\d+)|(\d+)\s*번\s*운행)/i.exec(q);
  const tripId = tripMatch ? Number(tripMatch[1] || tripMatch[2] || tripMatch[3]) : null;

  const hasExplicitCost = /(?:운영비|비용|많이|늘었|증가|원인|요약|전월|지난달|km당|키로당|킬로당|단가|빠진|누락|미입력|데이터\s*점검)/i.test(q);
  const hasSaving = /(?:줄일|절감|아낄|아끼|아껴|낭비|방법|교환)/i.test(q);
  const isGapCheck = /(?:빠진|누락|미입력|제외|데이터\s*점검)/i.test(q);

  const wantInvestigate = tripId != null || /왜\s*이\s*운행|조사/i.test(q);
  const wantCost = hasExplicitCost || (/(?:^|\s)왜(?:\s|$)/i.test(q) && !wantInvestigate);
  const wantDispatch = hasSaving || (/배차/i.test(q) && !/추천|어떤\s*차|예약/i.test(q)) || isGapCheck;
  const wantPending = /(?:미확인|검토|확인\s*안|플래그|이상)/i.test(q) && !(tripId != null && !/(?:미확인|검토|목록|정리|전체)/i.test(q));
  const wantRec = /(?:추천|어떤\s*차|예약|\d+\s*km\s*차량)/i.test(q);
  const wantFuel = /(?:유가|기름값|휘발유|경유)/i.test(q);
  const wantFleet = /(?:증차|감차|차량\s*수|부족|남는|더\s*사|줄여도|늘려야|가동률)/i.test(q);

  const demo = createDemoScenarioData(month, settings.demoOptions || {});
  const paragraphs = [];
  const points = [];
  const actions = [];
  const toolCalls = [];
  const followUps = [];

  if (wantCost) {
    const vMap = new Map((mode === 'demo' ? demo.vehicles : db.vehicles).map((v) => [v.id, v]));
    const summary = computeMonthlyOperatingCost({
      month,
      trips: mode === 'demo' ? demo.trips : db.trips.filter((t) => (t.start || '').startsWith(month)),
      prevTrips: [],
      maintenanceRecords: mode === 'demo' ? demo.maintenanceRecords : db.maintenance,
      vehicleMap: vMap,
      personalRate: db.rates?.[month] ?? 190,
      manualCosts: mode === 'demo' ? (settings.manualCosts || demo.manualCosts) : (settings.manualCosts || {}),
      isDemo: mode === 'demo',
    });
    const src = mode === 'demo' ? '시연용 가상' : '실측';
    toolCalls.push({
      name: 'computeMonthlyOperatingCost',
      args: { month },
      summary: `${month} ${summary.totalLabel} ${won(summary.totalOperatingCost)}`,
    });
    const lines = [];
    if (summary.prevTotal != null && summary.prevDelta != null) {
      lines.push(`이번 달 운영비는 전월 대비 ${won(Math.abs(summary.prevDelta))} ${summary.prevDelta > 0 ? '증가' : '감소'}했습니다.`);
    } else {
      lines.push(`전월 자료 없음 (이번 달 ${summary.totalLabel}: ${won(summary.totalOperatingCost)}).`);
    }
    for (const c of [...summary.categories].filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 3)) {
      lines.push(`- ${c.label} ${won(c.amount)}`);
    }
    paragraphs.push(lines.join('\n'));
    points.push({ label: summary.totalLabel, value: won(summary.totalOperatingCost), source: src });
    points.push({ label: '법인차 km당 비용', value: summary.costPerKm != null ? `${num(summary.costPerKm)}원/km` : '산출 불가', source: src });
    actions.push({ label: '월간 운영비 보기', tab: 'monthly' });
  }

  if (wantDispatch) {
    const dr = optimizeDispatch({
      trips: mode === 'demo' ? demo.trips : db.trips.filter((t) => (t.start || '').startsWith(month)),
      vehicles: mode === 'demo' ? demo.vehicles : db.vehicles,
      reservations: mode === 'demo' ? demo.reservations : db.reservations,
      maintenanceRecords: mode === 'demo' ? demo.maintenanceRecords : db.maintenance,
      vehicleSpecOverrides: settings.vehicleSpecOverrides || {},
      fuelPrices,
    });
    const swapsCount = dr.changedRows.length;
    const saving = swapsCount > 0 ? dr.swappedSavingsWon : dr.savingsWon;
    toolCalls.push({
      name: 'optimizeDispatch',
      args: { month },
      summary: `교환 ${swapsCount}건 · 추정 절감 ${won(saving)}`,
    });
    if (swapsCount > 0) {
      paragraphs.push(
        `장거리 출장에 연비가 낮은 차량이 배정된 사례가 ${swapsCount}건 발견됐습니다. 기존 예약 조건을 유지하면서 배차를 변경하면 약 ${won(saving)}의 유류비 절감 가능성이 있습니다(추정).\n관련 출장 ${swapsCount}건과 변경안을 준비했습니다.`
      );
    } else {
      paragraphs.push('현재 조건에서 바꿀 수 있는 배차가 없습니다.');
    }
    points.push({
      label: '배차 변경 추정 절감액',
      value: dr.swappedSavingsPct != null ? `${won(saving)} (${dr.swappedSavingsPct}%)` : `${won(saving)} (산출 불가)`,
      source: '추정',
    });
    actions.push({ label: '배차 비교에서 보기', tab: 'dispatch' });
  }

  if (wantPending) {
    const pendingRows = db.trips.filter((t) => t.state === 'done' && t.review !== 'checked' && (t.start || '').startsWith(month));
    const ready = pendingRows.filter((t) => !t.flags && t.review === 'pending');
    const flagged = pendingRows.filter((t) => t.flags || t.review !== 'pending');
    toolCalls.push({
      name: 'getPendingReviews',
      args: { month },
      summary: `미확인 ${pendingRows.length}건 (플래그 ${flagged.length}건 · 검토 완료 가능 ${ready.length}건)`,
    });
    paragraphs.push(
      `미확인 운행 기록은 총 ${pendingRows.length}건입니다. 검토 완료 가능 ${ready.length}건, 플래그 확인 필요 ${flagged.length}건입니다.`
    );
    points.push({ label: '전체 미확인 운행', value: `${pendingRows.length}건`, source: '실측' });
    points.push({ label: '검토 완료 가능', value: `${ready.length}건`, source: '실측' });
    for (const r of flagged.slice(0, 3)) {
      followUps.push({ tripId: r.id, label: `이 운행 조사 (#${r.id})`, query: `운행 ${r.id} 조사해줘` });
    }
    actions.push({ label: '검토 화면에서 열기', tab: 'review', ...(flagged[0] ? { tripId: flagged[0].id } : {}) });
  }

  if (wantInvestigate) {
    const found = tripId != null ? db.trips.find((t) => t.id === tripId) : null;
    toolCalls.push({
      name: 'investigateTrip',
      args: { tripId },
      summary: found ? `운행 #${found.id} 조사 완료` : `운행 #${tripId ?? '-'} 미발견`,
    });
    if (!found) {
      paragraphs.push(tripId != null ? `운행 #${tripId} 기록을 찾을 수 없습니다(404).` : '조사할 운행 번호를 지정해 주세요.');
      actions.push({ label: '검토 화면에서 열기', tab: 'review' });
    } else {
      const car = db.vehicles.find((v) => v.id === found.vehicle);
      paragraphs.push(`운행 #${found.id}(${car ? `${car.model} (${car.plate})` : `#${found.vehicle}`}, ${found.km} km) 조사 결과입니다. 플래그: ${found.flags || '없음'}.`);
      points.push({ label: '계기판 ODO', value: `${num(found.odo1)} → ${num(found.odo2)} km`, source: '실측' });
      actions.push({ label: '검토 화면에서 열기', tab: 'review', tripId: found.id });
    }
  }

  if (wantRec) {
    const kmMatch = /(\d+(?:\.\d+)?)\s*km/i.exec(q);
    const roundTripKm = kmMatch ? Number(kmMatch[1]) : 200;
    const rec = recommendVehicleForReservation({
      inputDistanceKm: roundTripKm,
      vehicles: mode === 'demo' ? demo.vehicles : db.vehicles,
      reservations: mode === 'demo' ? demo.reservations : db.reservations,
      trips: mode === 'demo' ? demo.trips : db.trips,
      fuelPrices,
    });
    toolCalls.push({
      name: 'recommendVehicleForReservation',
      args: { roundTripKm },
      summary: rec.recommended ? `추천 ${rec.recommended.vehicle.model}` : '가용 차량 없음',
    });
    if (rec.recommended) {
      paragraphs.push(
        `왕복 ${num(roundTripKm)} km 기준 추천 차량은 ${rec.recommended.vehicle.model}(${rec.recommended.vehicle.plate})이며 예상 유류비는 약 ${won(rec.recommended.estimatedCostWon)}(추정)입니다.`
      );
      points.push({ label: '추천 차량', value: `${rec.recommended.vehicle.model} (${rec.recommended.vehicle.plate})`, source: '추정' });
      points.push({ label: '예상 유류비', value: won(rec.recommended.estimatedCostWon), source: '추정' });
    } else {
      paragraphs.push('예약 가능한 법인차량이 없습니다.');
    }
    actions.push({ label: '차량 예약 화면으로', tab: 'reservation' });
  }

  if (wantFuel) {
    toolCalls.push({
      name: 'getFuelPrices',
      args: { sido: '00' },
      summary: `전국 평균 휘발유 ${won(1834)}/L · 경유 ${won(1824)}/L`,
    });
    paragraphs.push(`전국 평균 공시 참고가(추정) 유가는 휘발유 ${won(1834)}/L, 경유 ${won(1824)}/L, LPG ${won(1050)}/L입니다.`);
    points.push({ label: '휘발유', value: `${won(1834)}/L`, source: '추정' });
    points.push({ label: '경유', value: `${won(1824)}/L`, source: '추정' });
    actions.push({ label: '배차 비교에서 유가 보기', tab: 'dispatch' });
  }

  if (wantFleet) {
    const corpCount = (mode === 'demo' ? demo.vehicles : db.vehicles).filter((v) => v.owner == null).length;
    toolCalls.push({
      name: 'analyzeFleetSize',
      args: { month },
      summary: `보유 ${corpCount}대 · 판단: 감차 검토`,
    });
    paragraphs.push(`${month} 법인차 ${corpCount}대 가동률 분석 결과입니다. 평일 09–18시 기준 만석일 30% 이상이면 증차 검토, 가동률 20% 미만 차량이 있으면 감차 검토입니다.`);
    points.push({ label: '보유 법인차', value: `${corpCount}대`, source: mode === 'demo' ? '시연용 가상' : '실측' });
    actions.push({ label: '차량 예약 현황 보기', tab: 'reservation' });
  }

  if (toolCalls.length === 0) {
    paragraphs.push('질문 의도를 찾지 못했습니다. 운영비 원인, 배차 절감, 미확인 기록 정리, 운행 번호 조사, 차량 추천, 유가, 증차·감차 중 하나를 물어보세요.');
    actions.push({ label: '월간 운영비 보기', tab: 'monthly' });
  }

  return {
    reply: {
      answer: paragraphs.join('\n\n'),
      points,
      actions,
      toolCalls,
      followUps,
    },
    provider: 'template',
    grounded: true,
  };
}
