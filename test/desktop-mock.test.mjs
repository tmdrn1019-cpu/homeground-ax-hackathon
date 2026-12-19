import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMockServer } from '../web/src/desktop/mock/mockServer.mjs';
import { FLAG_LABEL, claimOf, nearestFreeSlot, freeVehicles, maintenanceStatus, aggregateStats, warningFirst, errorText, flagTone } from '../web/src/desktop/lib/model.mjs';

const ADMIN = 9; const STAFF = 1; const OTHER = 2;

test('사원은 본인 운행만, 관리자는 전체를 본다', async () => {
  const s = createMockServer();
  const mine = await s.client(STAFF).get('/trips?month=2026-12');
  assert.ok(mine.length > 0 && mine.every((t) => t.driver === STAFF));
  const all = await s.client(ADMIN).get('/trips?month=2026-12');
  assert.ok(all.length > mine.length);
  await assert.rejects(s.client(STAFF).get(`/trips?driver=${OTHER}`), { status: 403 });
});

test('개인차량 청구액 128 km × 190 + 15,000 = 39,320원', async () => {
  const s = createMockServer();
  const list = await s.client(STAFF).get('/trips?month=2026-12');
  const t = list.find((x) => x.personal_owner === STAFF && x.km === 128);
  const detail = await s.client(STAFF).get(`/trips/${t.id}`);
  assert.equal(claimOf(detail, 190).total, 39320);
  assert.equal(detail.photos.find((p) => p.kind === 'start').captured, null); // EXIF 없음 → 미확인
});

test('예약 겹침 409 SLOT_TAKEN, 맞닿음은 허용, 대안 계산', async () => {
  const s = createMockServer();
  const c = s.client(STAFF);
  const body = { vehicle: 1, start: '2026-12-19T11:00:00+09:00', stop: '2026-12-19T13:00:00+09:00', project: 1, destination: '판교' };
  await assert.rejects(c.post('/reservations', body), { status: 409, detail: 'SLOT_TAKEN' });
  await assert.rejects(s.client(OTHER).post('/reservations', body), { status: 409, detail: 'SLOT_TAKEN' });
  const ok = await c.post('/reservations', { ...body, start: '2026-12-19T14:00:00+09:00', stop: '2026-12-19T15:00:00+09:00' });
  assert.ok(ok.id);
  const list = await c.get('/reservations');
  const slot = nearestFreeSlot(list, 1, body.start, body.stop);
  assert.equal(new Date(slot.start).toISOString(), new Date('2026-12-19T15:00:00+09:00').toISOString());
  const vehicles = await c.get('/vehicles');
  assert.ok(freeVehicles(list, vehicles, body.start, body.stop, 1).some((v) => v.id === 3));
  // 같은 시간이라도 다른 차량은 예약 가능
  assert.ok((await c.post('/reservations', { ...body, vehicle: 3 })).id);
});

test('타인 예약 변경·취소는 403, 관리자는 취소 가능', async () => {
  const s = createMockServer();
  const others = (await s.client(STAFF).get('/reservations')).find((r) => r.driver !== STAFF && !r.cancelled);
  assert.equal(others.destination, null);
  await assert.rejects(s.client(STAFF).remove(`/reservations/${others.id}`), { status: 403 });
  const r = await s.client(ADMIN).remove(`/reservations/${others.id}`);
  assert.equal(r.cancelled, true);
});

test('검토 수정: 버전 충돌 409 STALE, 역전 422, 이력 기록, 최초 AI 값 유지', async () => {
  const s = createMockServer();
  const c = s.client(ADMIN);
  const t = (await c.get('/trips?month=2026-12')).find((x) => x.flags.includes('EDITED'));
  const before = await c.get(`/trips/${t.id}`);
  const firstAi = before.photos.map((p) => p.first_odo);
  await assert.rejects(c.patch(`/trips/${t.id}/review`, { version: t.version, review: 'checked', reason: '대조', odo2: t.odo1 - 1 }), { detail: 'REVERSED' });
  const after = await c.patch(`/trips/${t.id}/review`, { version: t.version, review: 'checked', reason: '사진 원본 대조', odo2: t.odo2 + 1 });
  assert.equal(after.km, t.km + 1);
  await assert.rejects(c.patch(`/trips/${t.id}/review`, { version: t.version, review: 'checked', reason: 'x' }), { status: 409, detail: 'STALE' });
  const detail = await c.get(`/trips/${t.id}`);
  assert.equal(detail.edits.length, 1);
  assert.deepEqual(detail.photos.map((p) => p.first_odo), firstAi);
  await assert.rejects(s.client(STAFF).patch(`/trips/${t.id}/review`, { version: after.version, review: 'checked', reason: 'x' }), { status: 403 });
});

test('엑셀 요청: 법인은 관리자·차량 필수, 대상 없으면 404 EMPTY', async () => {
  const s = createMockServer();
  await assert.rejects(s.client(STAFF).get('/exports/corporate?month=2026-12&vehicle=1'), { status: 403 });
  await assert.rejects(s.client(ADMIN).get('/exports/corporate?month=2026-12'), { detail: 'VEHICLE_REQUIRED' });
  await assert.rejects(s.client(ADMIN).get('/exports/corporate?month=2026-11&vehicle=1'), { status: 404, detail: 'EMPTY' });
  const blob = await s.client(ADMIN).get('/exports/corporate?month=2026-12&vehicle=1');
  assert.ok(blob instanceof Blob);
  assert.ok((await s.client(STAFF).get('/exports/personal?month=2026-12')) instanceof Blob);
});

test('차량: 예약 있는 차량 삭제 409 BUSY, 단가 변경', async () => {
  const s = createMockServer();
  const c = s.client(ADMIN);
  await assert.rejects(c.remove('/vehicles/1'), { status: 409, detail: 'BUSY' });
  const { id } = await c.post('/vehicles', { plate: '99바 0001', model: '스타리아' });
  await c.put(`/vehicles/${id}`, { plate: '99바 0002', model: '스타리아' });
  await c.remove(`/vehicles/${id}`);
  assert.ok(!(await c.get('/vehicles')).some((v) => v.id === id));
  await c.put('/rates/2026-12', { rate: 200 });
  assert.equal((await c.get('/rates/2026-12')).rate, 200);
  await assert.rejects(s.client(STAFF).put('/rates/2026-12', { rate: 1 }), { status: 403 });
});

test('정비 상태와 운영 통계 계산', async () => {
  assert.deepEqual(maintenanceStatus({ odo: 16123, interval: 10000, notice: 1000 }, 25214).label, '교환 임박');
  assert.equal(maintenanceStatus({ odo: 16123, interval: 10000, notice: 1000 }, 25214).remaining, 909);
  const s = createMockServer();
  const trips = await s.client(ADMIN).get('/trips?month=2026-12');
  const st = aggregateStats(trips);
  assert.equal(st.total.count, trips.length);
  assert.equal(st.card.corporate.amount + st.card.personal.amount, st.total.amount);
  assert.equal(trips.slice().sort(warningFirst)[0].review, 'attention');
  assert.equal(errorText({ status: 409, detail: 'SLOT_TAKEN' }), '같은 시간에 이미 예약이 있습니다.');
});

test('리뷰 반영: EXIF 시각, 오류 문구, 경비 등록분 합계, 단가 혼재, 입력 검증', async () => {
  const { fmtTime, monthsBetween } = await import('../web/src/desktop/lib/format.mjs');
  const { loadClaims } = await import('../web/src/desktop/screens/expense/claims.mjs');
  assert.equal(fmtTime('2026:12:19 09:05:00'), '09:05'); // 서버가 저장하는 EXIF 원문
  assert.deepEqual(monthsBetween('', '2026-12-19'), []);
  assert.equal(errorText({ status: 403, detail: 'LOCAL_DEMO_DISABLED' }), '데모 서버가 꺼져 있습니다.');
  assert.equal(errorText({ status: 404, detail: 'Not Found' }), '대상을 찾을 수 없습니다.');
  assert.equal(errorText({ status: 422, detail: 'VALIDATION' }), '입력값을 확인해 주세요.');

  const s = createMockServer();
  const c = s.client(STAFF);
  const vehicleMap = new Map(s.db.vehicles.map((v) => [v.id, v]));
  // 경비 미등록 운행은 합계에서 빠진다
  const target = s.db.trips.find((t) => t.driver === STAFF && t.km === 100 && t.vehicle === 4);
  s.db.expenses = s.db.expenses.filter((e) => e.trip !== target.id);
  const { rows, totals } = await loadClaims(c, { month: '2026-12', vehicleMap });
  assert.equal(rows.length, 2);
  assert.equal(totals.total, 39320);
  // 한 달에 단가가 섞이면 409 MIXED_RATES
  s.db.expenses.push({ trip: target.id, rate: 200, extras: 0 });
  await assert.rejects(c.get('/exports/personal?month=2026-12'), { status: 409, detail: 'MIXED_RATES' });
  // 월 형식, 누적거리 범위, 시간대 없는 시각은 422
  const admin = s.client(ADMIN);
  await assert.rejects(admin.put('/rates/bad', { rate: 200 }), { status: 422, detail: 'MONTH' });
  const t = s.db.trips[0];
  await assert.rejects(admin.patch(`/trips/${t.id}/review`, { version: t.version, review: 'checked', reason: 'x', odo1: -5 }), { status: 422 });
  await assert.rejects(admin.patch(`/trips/${t.id}/review`, { version: t.version, review: 'checked', reason: 'x', start: '2026-12-01T09:00:00' }), { status: 422 });
});

test('U2: 7종+ 경고 플래그 라벨, 오류 문구, warningFirst 정렬', () => {
  const expectedLabels = {
    EDITED: 'AI·최종 불일치',
    SAME_PHOTO: '동일 사진',
    ZERO: '0 km',
    MANUAL: '직접 입력',
    LOW_CONFIDENCE: 'AI 확인 필요',
    GAP: '직전 도착 불일치',
    ODO_GAP: '직전 도착 불일치',
    BIG_JUMP: '과다 주행거리',
    DUPLICATE_TRIP: '중복 운행',
    REVERSED: '역전 오류',
  };
  for (const [code, label] of Object.entries(expectedLabels)) {
    assert.equal(FLAG_LABEL[code], label);
  }
  assert.equal(flagTone('SAME_PHOTO'), 'danger');
  assert.equal(flagTone('ZERO'), 'danger');
  assert.equal(flagTone('REVERSED'), 'danger');
  assert.equal(flagTone('DUPLICATE_TRIP'), 'danger');
  assert.equal(flagTone('BIG_JUMP'), 'warning');
  assert.equal(flagTone('LOW_CONFIDENCE'), 'warning');
  assert.equal(flagTone('GAP'), 'warning');
  assert.equal(flagTone('EDITED'), 'warning');
  assert.equal(flagTone('MANUAL'), 'warning');

  assert.equal(errorText({ status: 422, detail: 'PHOTO_REQUIRED' }), '계기판 사진을 먼저 등록해 주세요.');
  assert.equal(errorText({ status: 409, detail: 'EXPENSE_ALREADY_SUBMITTED' }), '이미 경비가 등록된 운행입니다.');
  assert.equal(errorText({ status: 401, detail: 'UNAUTHORIZED' }), '사용자를 먼저 선택해 주세요.');

  const sample = [
    { id: 1, review: 'checked', flags: '', start: '2026-12-19T12:00:00+09:00' },
    { id: 2, review: 'pending', flags: '', start: '2026-12-19T13:00:00+09:00' },
    { id: 3, review: 'pending', flags: 'BIG_JUMP', start: '2026-12-19T09:00:00+09:00' },
    { id: 4, review: 'pending', flags: 'LOW_CONFIDENCE,GAP', start: '2026-12-19T11:00:00+09:00' },
    { id: 5, review: 'attention', flags: 'SAME_PHOTO,ZERO', start: '2026-12-19T08:00:00+09:00' },
  ];
  assert.deepEqual(sample.slice().sort(warningFirst).map((x) => x.id), [5, 4, 3, 2, 1]);
});

test('U2: POST /reviews/batch는 경고 없는 미확인만 일괄 확인하고 경고·재확인 건은 건너뛴다', async () => {
  const s = createMockServer();
  await assert.rejects(s.client(STAFF).post('/reviews/batch', { ids: [1], reason: '일괄 확인' }), { status: 403, detail: 'FORBIDDEN' });

  const admin = s.client(ADMIN);
  const all = await admin.get('/trips?month=2026-12');
  const cleanPending = all.filter((t) => t.review === 'pending' && !t.flags);
  const flaggedPending = all.find((t) => t.review === 'pending' && t.flags.includes('EDITED'));
  const attentionTrip = all.find((t) => t.review === 'attention');
  const checkedTrip = all.find((t) => t.review === 'checked');
  assert.ok(cleanPending.length >= 2);
  assert.ok(flaggedPending && attentionTrip && checkedTrip);

  const reqIds = [cleanPending[0].id, cleanPending[1].id, flaggedPending.id, attentionTrip.id, checkedTrip.id, 99999];
  const res = await admin.post('/reviews/batch', { ids: reqIds, reason: '일괄 확인' });
  assert.deepEqual(res.confirmed, [cleanPending[0].id, cleanPending[1].id]);
  assert.deepEqual(res.skipped, [
    { id: flaggedPending.id, reason: 'HAS_FLAGS' },
    { id: attentionTrip.id, reason: 'NOT_PENDING' },
    { id: checkedTrip.id, reason: 'NOT_PENDING' },
    { id: 99999, reason: 'NOT_FOUND' },
  ]);

  const confirmedDetail = await admin.get(`/trips/${cleanPending[0].id}`);
  assert.equal(confirmedDetail.review, 'checked');
  assert.equal(confirmedDetail.version, cleanPending[0].version + 1);
  assert.equal(confirmedDetail.edits.length, 1);
  assert.equal(confirmedDetail.edits[0].reason, '일괄 확인');

  const untouchedFlagged = await admin.get(`/trips/${flaggedPending.id}`);
  assert.equal(untouchedFlagged.review, 'pending');
});
