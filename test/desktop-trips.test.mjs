import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMockServer } from '../web/src/desktop/mock/mockServer.mjs';
import {
  FILTER_STORAGE_KEY,
  buildLogbookRows,
  buildTripWarningNotices,
  buildTripsQuery,
  bulkConfirmableTrips,
  continuityComparison,
  defaultTripFilter,
  diffEditRecord,
  filterAndSortTrips,
  findNextReviewTripId,
  findPreviousTrip,
  latestPhoto,
  loadTripFilter,
  logbookExportPath,
  mergeUniqueTrips,
  odoDiffMessage,
  routeText,
  saveTripFilter,
  summarizeAdminTrips,
  summarizeLogbook,
  validateEditForm,
} from '../web/src/desktop/screens/trips/logic.mjs';

function makeMemoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

test('S31 필터 기본값과 sessionStorage 저장·복원', () => {
  const storage = makeMemoryStorage();
  const def = defaultTripFilter('2026-12-19');
  assert.deepEqual(def, {
    kind: 'all',
    vehicle: '',
    driver: '',
    from: '2026-12-01',
    to: '2026-12-19',
    review: 'all',
    page: 1,
  });

  const saved = { kind: 'personal', vehicle: '4', driver: '1', from: '2026-12-05', to: '2026-12-19', review: 'pending', page: 2 };
  saveTripFilter(storage, saved);
  assert.deepEqual(loadTripFilter(storage, '2026-12-19'), saved);

  // 깨진 JSON은 기본값으로 복구
  storage.setItem(FILTER_STORAGE_KEY, '{broken');
  assert.deepEqual(loadTripFilter(storage, '2026-12-19'), def);
});

test('S31 다중 월 조회 병합, 구분·날짜 필터, 경고 우선 정렬, 일괄 확인 대상', async () => {
  const s = createMockServer();
  const admin = s.client(9);
  const vehicles = await admin.get('/vehicles');
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
  const decTrips = await admin.get(buildTripsQuery({ month: '2026-12', review: 'all' }));

  // 중복 병합 확인
  const merged = mergeUniqueTrips([decTrips, decTrips.slice(0, 3)]);
  assert.equal(merged.length, decTrips.length);

  // 구분 필터(법인 / 개인)
  const corp = filterAndSortTrips(merged, { kind: 'corporate', from: '2026-12-01', to: '2026-12-19' }, vehicleMap);
  const personal = filterAndSortTrips(merged, { kind: 'personal', from: '2026-12-01', to: '2026-12-19' }, vehicleMap);
  assert.ok(corp.length > 0 && personal.length > 0);
  assert.equal(corp.length + personal.length, merged.length);

  // 날짜 범위 필터
  const narrow = filterAndSortTrips(merged, { kind: 'all', from: '2026-12-18', to: '2026-12-19' }, vehicleMap);
  assert.ok(narrow.length > 0);
  assert.ok(narrow.every((t) => t.start.slice(0, 10) >= '2026-12-18' && t.start.slice(0, 10) <= '2026-12-19'));
  // 경고 우선: 재확인(attention)이 가장 앞
  assert.equal(narrow[0].review, 'attention');

  // 일괄 확인 대상: 경고 없고 미확인(pending)인 건만
  const confirmable = bulkConfirmableTrips(merged);
  assert.ok(confirmable.length > 0);
  assert.ok(confirmable.every((t) => t.review === 'pending' && !t.flags));
  // EDITED/MANUAL 플래그가 있는 건 제외됨
  assert.ok(!confirmable.some((t) => t.flags && t.flags.length > 0));
});

test('S32 다음 미확인 건 탐색, 사진·AI 차이 문구, 직전 반납 거리 비교', async () => {
  const s = createMockServer();
  const admin = s.client(9);
  const vehicles = await admin.get('/vehicles');
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
  const trips = filterAndSortTrips(
    await admin.get('/trips?month=2026-12'),
    { kind: 'all', from: '2026-12-01', to: '2026-12-19' },
    vehicleMap,
  );

  // 다음 미확인 건: 현재 건 이후 첫 미확인(checked 제외) 반환
  const firstId = trips[0].id;
  const nextId = findNextReviewTripId(trips, firstId);
  assert.ok(nextId != null && nextId !== firstId);
  const nextTrip = trips.find((t) => t.id === nextId);
  assert.notEqual(nextTrip.review, 'checked');

  // 모두 확인 완료이면 null
  const allChecked = trips.map((t) => ({ ...t, review: 'checked' }));
  assert.equal(findNextReviewTripId(allChecked, firstId), null);

  // 마지막 카니발 운행: 직원이 도착 값을 60 km 낮게 수정
  const edited = trips.find((t) => t.flags.includes('EDITED'));
  const detail = await admin.get(`/trips/${edited.id}`);
  const endPhoto = latestPhoto(detail.photos, 'end');
  assert.equal(
    odoDiffMessage('도착', endPhoto.first_odo, detail.odo2),
    '직원이 도착 값을 60 km 낮게 수정했습니다.',
  );
  assert.equal(odoDiffMessage('출발', null, detail.odo1), null);
  assert.equal(odoDiffMessage('도착', 1000, 1025), '직원이 도착 값을 25 km 높게 수정했습니다.');

  // 직전 반납 거리 비교: 시드 데이터는 연속되므로 일치
  const vehTrips = await admin.get(`/trips?vehicle=${detail.vehicle}&month=2026-12`);
  const prev = findPreviousTrip(vehTrips, detail);
  assert.ok(prev && prev.id !== detail.id);
  const match = continuityComparison(prev, detail.odo1);
  assert.equal(match.status, 'match');
  assert.match(match.text, /일치/);

  const mismatch = continuityComparison(prev, detail.odo1 + 15);
  assert.equal(mismatch.status, 'mismatch');
  assert.equal(mismatch.diff, 15);
  assert.match(mismatch.text, /불일치 15 km/);
  assert.equal(continuityComparison(null, detail.odo1).status, 'none');

  // 경유지 포함 경로 문자열
  const withVia = trips.find((t) => t.details && t.details.includes('오창'));
  assert.equal(routeText(withVia), '본사 → 오창 → 본사');
});

test('S33 기록 수정 검증, 바뀐 값만 PATCH 페이로드 생성, 변경 이력 diff', async () => {
  const s = createMockServer();
  const admin = s.client(9);
  const target = (await admin.get('/trips?month=2026-12')).find((t) => t.flags.includes('EDITED'));

  // 도착 < 출발이면 차단
  const reversed = validateEditForm(target, {
    start: '2026-12-19T09:00',
    stop: '2026-12-19T11:30',
    odo1: String(target.odo1),
    odo2: String(target.odo1 - 10),
    reason: '테스트',
  });
  assert.equal(reversed.valid, false);
  assert.ok(reversed.errors.odo2);

  // 도착 시각 < 출발 시각 차단
  const reversedTime = validateEditForm(target, {
    start: '2026-12-19T11:30',
    stop: '2026-12-19T09:00',
    odo1: String(target.odo1),
    odo2: String(target.odo2),
    reason: '테스트',
  });
  assert.equal(reversedTime.valid, false);
  assert.ok(reversedTime.errors.stop);

  // 변경 사유 누락 차단
  const noReason = validateEditForm(target, {
    start: '2026-12-19T09:00',
    stop: '2026-12-19T11:30',
    odo1: String(target.odo1),
    odo2: String(target.odo2 + 5),
    reason: '   ',
  });
  assert.equal(noReason.valid, false);
  assert.ok(noReason.errors.reason);

  // odo2만 변경 시 odo2만 PATCH에 포함
  const ok = validateEditForm(target, {
    start: '2026-12-19T09:00',
    stop: '2026-12-19T11:30',
    odo1: String(target.odo1),
    odo2: String(target.odo2 + 10),
    reason: '원본 계기판 대조',
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.nextKm, target.km + 10);
  assert.deepEqual(ok.patch, {
    version: target.version,
    review: target.review,
    reason: '원본 계기판 대조',
    odo2: target.odo2 + 10,
  });

  // 실제 Mock PATCH 후 edits diff 검증
  await admin.patch(`/trips/${target.id}/review`, ok.patch);
  const after = await admin.get(`/trips/${target.id}`);
  assert.equal(after.edits.length, 1);
  const diffs = diffEditRecord(after.edits[0]);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].key, 'odo2');
  assert.match(diffs[0].text, /^도착 누적거리: .+ → .+$/);
});

test('S35 법인 운행기록부 12열 행 생성, 일자 필터, 27건 초과 경고, 내보내기 경로', async () => {
  const s = createMockServer();
  const admin = s.client(9);
  const users = await admin.get('/users');
  const userMap = new Map(users.map((u) => [u.id, u]));

  const checked = await admin.get('/trips?vehicle=1&month=2026-12&review=checked');
  const all = await admin.get('/trips?vehicle=1&month=2026-12');
  const rows = buildLogbookRows(checked, { userMap });

  assert.equal(rows.length, checked.length);
  assert.equal(rows[0].startDate, '12/02');
  assert.equal(rows[0].startTime, '09:00');
  assert.equal(rows[0].fuelText, '20L / 32,000');
  assert.equal(rows[0].cardText, '법인');
  assert.equal(rows[1].cardText, '개인');

  const summary = summarizeLogbook(rows, all);
  assert.equal(summary.count, rows.length);
  assert.equal(summary.fuelAmount, 32000 + 32000 + 40000);
  assert.ok(summary.unconfirmedCount >= 2);
  assert.equal(summary.overLimit, false);

  // 일자 필터
  const day2Rows = buildLogbookRows(checked, { day: '2', userMap });
  assert.equal(day2Rows.length, 1);
  assert.equal(day2Rows[0].destination, '판교');

  // 27건 초과 경고
  const many = Array.from({ length: 28 }, (_, i) => ({ ...rows[0], id: i + 1 }));
  assert.equal(summarizeLogbook(many, all).overLimit, true);

  assert.equal(
    logbookExportPath({ month: '2026-12', vehicle: '1', day: '2' }),
    '/exports/corporate?month=2026-12&vehicle=1&day=2',
  );
  assert.equal(
    logbookExportPath({ month: '2026-12', vehicle: '1', day: '' }),
    '/exports/corporate?month=2026-12&vehicle=1',
  );
});

test('U2: S31 요약 카운트 및 S32/S34 전 경고 플래그 배너 생성', () => {
  const rows = [
    { id: 1, state: 'done', review: 'attention', flags: 'SAME_PHOTO,ZERO' },
    { id: 2, state: 'done', review: 'pending', flags: 'BIG_JUMP,LOW_CONFIDENCE' },
    { id: 3, state: 'done', review: 'pending', flags: '' },
    { id: 4, state: 'done', review: 'pending', flags: '' },
    { id: 5, state: 'done', review: 'checked', flags: '' },
  ];
  assert.deepEqual(summarizeAdminTrips(rows), {
    attentionCount: 2,
    confirmableCount: 2,
    checkedCount: 1,
  });

  const notices = buildTripWarningNotices({
    trip: { odo1: 25100, odo2: 25800, km: 700 },
    flags: ['SAME_PHOTO', 'ZERO', 'BIG_JUMP', 'LOW_CONFIDENCE', 'MANUAL', 'GAP', 'EDITED', 'DUPLICATE_TRIP', 'REVERSED'],
    startPhoto: { first_odo: 25086 },
    endPhoto: { first_odo: 25800 },
    continuity: { status: 'mismatch', prevOdo: 25050, diff: 50, text: '25,050 km · 불일치 50 km' },
  });
  assert.deepEqual(
    notices.map((n) => n.key),
    ['REVERSED', 'DUPLICATE_TRIP', 'SAME_PHOTO', 'ZERO', 'BIG_JUMP', 'LOW_CONFIDENCE', 'MANUAL', 'GAP', 'EDITED'],
  );
  const gapNotice = notices.find((n) => n.key === 'GAP');
  assert.match(gapNotice.text, /25,050 km/);
  assert.match(gapNotice.text, /25,100 km/);
  const editedNotice = notices.find((n) => n.key === 'EDITED');
  assert.match(editedNotice.text, /25,086 km/);
  assert.match(editedNotice.text, /25,100 km/);
  const bigJumpNotice = notices.find((n) => n.key === 'BIG_JUMP');
  assert.match(bigJumpNotice.text, /700 km/);

  // origin/main 백엔드 플래그 코드(LARGE_JUMP, CONTINUITY_MISMATCH, EXIF_MISSING) 호환
  const mainNotices = buildTripWarningNotices({
    trip: { odo1: 25100, odo2: 25800, km: 700, prev_arrival_odo: 25040 },
    flags: ['LARGE_JUMP', 'CONTINUITY_MISMATCH', 'EXIF_MISSING'],
  });
  assert.deepEqual(
    mainNotices.map((n) => n.key),
    ['BIG_JUMP', 'GAP', 'EXIF_MISSING'],
  );
  assert.match(mainNotices.find((n) => n.key === 'GAP').text, /25,040 km/);
});
