import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMockServer } from '../web/src/desktop/mock/mockServer.mjs';
import {
  computeConflictInfo,
  corporateVehicles,
  filterAdminReservations,
  filterTimelineVehicles,
  formatConflictMessage,
  formatDuration,
  formatRangeKst,
  personalVehicles,
  reservationStatus,
  resolveServerConflict,
  shiftDay,
  slotReservation,
  toFormParts,
  validateReservationForm,
  validateVehicleForm,
  vehicleReservationStatus,
} from '../web/src/desktop/screens/reservations/logic.mjs';

const ADMIN = 9;
const DEMO_A = 1;
const DEMO_D = 4;

test('날짜 이동 및 타임라인 슬롯/탭 필터링', () => {
  assert.equal(shiftDay('2026-12-19', -1), '2026-12-18');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');

  const s = createMockServer();
  const { vehicles, reservations } = s.db;

  const corp = corporateVehicles(vehicles);
  const pers = personalVehicles(vehicles);
  assert.equal(corp.length, 3);
  assert.equal(pers.length, 2);

  // 카니발(id=1): 09~12 데모A, 12~14 데모D, 14시 이후 가능
  assert.equal(slotReservation(reservations, 1, '2026-12-19', 9)?.driver, DEMO_A);
  assert.equal(slotReservation(reservations, 1, '2026-12-19', 12)?.driver, DEMO_D);
  assert.equal(slotReservation(reservations, 1, '2026-12-19', 14), null);

  // 탭: 내 예약(데모A) -> 12/19엔 카니발만
  const mine = filterTimelineVehicles(vehicles, reservations, '2026-12-19', 'mine', DEMO_A);
  assert.deepEqual(mine.map((v) => v.id), [1]);

  // 탭: 예약 가능 -> 세 대 모두 빈 슬롯 있음
  const avail = filterTimelineVehicles(vehicles, reservations, '2026-12-19', 'available', DEMO_A);
  assert.equal(avail.length, 3);
});

test('예약 폼 검증, 자동 시간 계산, 충돌 문구 및 KST 대안 슬롯 계산', () => {
  const emptyCheck = validateReservationForm({
    vehicle: null, startDate: '', startTime: '', stopDate: '', stopTime: '', destination: ' ', project: null,
  });
  assert.equal(emptyCheck.valid, false);
  assert.deepEqual(emptyCheck.missing, ['차량', '시작 일시', '종료 일시', '목적지', '프로젝트']);

  const reversed = validateReservationForm({
    vehicle: 1, startDate: '2026-12-19', startTime: '14:00', stopDate: '2026-12-19', stopTime: '12:00',
    destination: '판교', project: 1,
  });
  assert.equal(reversed.valid, false);
  assert.match(reversed.timeError, /늦어야/);

  const ok = validateReservationForm({
    vehicle: 1, startDate: '2026-12-19', startTime: '10:00', stopDate: '2026-12-19', stopTime: '13:00',
    destination: '판교', project: 1,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.hours, 3);
  assert.equal(formatDuration(ok.hours), '3시간');
  assert.equal(ok.startIso, '2026-12-19T10:00:00+09:00');
  assert.equal(ok.stopIso, '2026-12-19T13:00:00+09:00');

  const s = createMockServer();
  const userMap = new Map(s.db.users.map((u) => [u.id, u]));
  // 데모A 기존 예약(id=1, 09~12)을 10~13으로 변경 시도 -> 12~14 데모D 예약과 충돌
  const info = computeConflictInfo(s.db.reservations, corporateVehicles(s.db.vehicles), {
    vehicleId: 1,
    startIso: '2026-12-19T10:00:00+09:00',
    stopIso: '2026-12-19T13:00:00+09:00',
    excludeId: 1,
  });
  assert.equal(info.conflicts.length, 1);
  assert.equal(
    formatConflictMessage(info.conflicts, userMap, '2026-12-19T10:00:00+09:00'),
    '12시부터 데모D 님의 예약과 겹칩니다.',
  );
  // 가장 가까운 빈 시간: KST +09:00 형식 14:00 ~ 17:00
  assert.equal(info.nearestSlot.start, '2026-12-19T14:00:00+09:00');
  assert.equal(info.nearestSlot.stop, '2026-12-19T17:00:00+09:00');
  // 같은 시간(10~13) 빈 차량: 쏘나타(id=3)
  assert.ok(info.altVehicles.some((v) => v.id === 3));
  assert.ok(!info.altVehicles.some((v) => v.id === 2)); // 그랜저는 10~11 예약 있음
});

test('관리자 예약 목록 필터와 상태 배지 계산', () => {
  const s = createMockServer();
  s.db.reservations[2].cancelled = 1; // id=3 취소됨
  const now = '2026-12-19T10:30:00+09:00';

  assert.equal(reservationStatus(s.db.reservations[0], now).label, '예약 중');
  assert.equal(reservationStatus(s.db.reservations[1], now).label, '예약 확정');
  assert.equal(reservationStatus(s.db.reservations[2], now).label, '취소됨');

  const onlyCancelled = filterAdminReservations(s.db.reservations, { status: 'cancelled' }, now);
  assert.deepEqual(onlyCancelled.map((r) => r.id), [3]);

  const byVehicle1 = filterAdminReservations(s.db.reservations, { vehicle: '1', status: 'all' }, now);
  assert.deepEqual(byVehicle1.map((r) => r.id), [1, 2]);

  const byDateRange = filterAdminReservations(
    s.db.reservations,
    { from: '2026-12-22', to: '2026-12-23', status: 'all' },
    now,
  );
  assert.deepEqual(byDateRange.map((r) => r.id), [4, 5]);
});

test('S38 법인차량 예약 상태(예약 중 / 예약 확정 / 사용 가능) 및 폼 검증', () => {
  const s = createMockServer();
  const { reservations } = s.db;

  // 08:30 -> 카니발(09~12) 예약 확정, 그랜저(10~11) 예약 확정, 쏘나타(오늘 없음, 12/23 있음) 사용 가능
  const at0830 = '2026-12-19T08:30:00+09:00';
  assert.equal(vehicleReservationStatus(1, reservations, at0830).label, '예약 확정');
  assert.equal(vehicleReservationStatus(1, reservations, at0830).nextText, '09:00');
  assert.equal(vehicleReservationStatus(2, reservations, at0830).label, '예약 확정');
  assert.equal(vehicleReservationStatus(2, reservations, at0830).nextText, '10:00');
  assert.equal(vehicleReservationStatus(3, reservations, at0830).label, '사용 가능');
  assert.match(vehicleReservationStatus(3, reservations, at0830).nextText, /12\.23/);

  // 10:30 -> 카니발(09~12) 예약 중, 그랜저(10~11) 예약 중
  const at1030 = '2026-12-19T10:30:00+09:00';
  assert.equal(vehicleReservationStatus(1, reservations, at1030).label, '예약 중');
  assert.equal(vehicleReservationStatus(1, reservations, at1030).nextText, '12:00');
  assert.equal(vehicleReservationStatus(2, reservations, at1030).label, '예약 중');

  // 빈 값 검증
  assert.equal(validateVehicleForm({ plate: '', model: '스타리아' }).valid, false);
  assert.equal(validateVehicleForm({ plate: '99바 0001', model: '  ' }).valid, false);
  assert.equal(validateVehicleForm({ plate: '99바 0001', model: '스타리아' }).valid, true);
  assert.equal(formatRangeKst('2026-12-19T09:00:00+09:00', '2026-12-19T12:00:00+09:00'), '12.19 토 09:00 – 12:00');
  assert.deepEqual(toFormParts('2026-12-19T09:30:00+09:00'), { date: '2026-12-19', time: '09:30' });
});

test('완료 증거 전체 흐름: 차량 등록·수정 → 예약·충돌·대안 성공 → 변경 충돌 → 취소 → 타인 차단 → 관리자 취소 → 예약 차량 삭제 409', async () => {
  const s = createMockServer();
  const admin = s.client(ADMIN);
  const staff = s.client(DEMO_A);

  // 1. S38 관리자 차량 등록 → 수정
  const { id: carId } = await admin.post('/vehicles', { plate: '77사 7777', model: '스타리아', personal: false });
  await admin.put(`/vehicles/${carId}`, { plate: '77사 7778', model: '스타리아 라운지', personal: false });
  const vehicles = await staff.get('/vehicles');
  assert.ok(vehicles.some((v) => v.id === carId && v.plate === '77사 7778'));

  // 2. S28 사원(데모A) 그 차량 예약 (09:00~11:00)
  const first = await staff.post('/reservations', {
    vehicle: carId,
    start: '2026-12-20T09:00:00+09:00',
    stop: '2026-12-20T11:00:00+09:00',
    project: 1,
    destination: '판교',
  });
  assert.ok(first.id);

  // 3. 같은 차량 같은 시간 다른 예약 시도 -> 409 SLOT_TAKEN -> 대안(nearestSlot) 한 번으로 성공
  const clashBody = {
    vehicle: carId,
    start: '2026-12-20T09:00:00+09:00',
    stop: '2026-12-20T11:00:00+09:00',
    project: 2,
    destination: '수원',
  };
  await assert.rejects(staff.post('/reservations', clashBody), { status: 409, detail: 'SLOT_TAKEN' });
  const list1 = await staff.get('/reservations');
  const alt = computeConflictInfo(list1, corporateVehicles(vehicles), {
    vehicleId: carId,
    startIso: clashBody.start,
    stopIso: clashBody.stop,
  });
  assert.equal(alt.nearestSlot.start, '2026-12-20T11:00:00+09:00');
  const second = await staff.post('/reservations', {
    ...clashBody,
    start: alt.nearestSlot.start,
    stop: alt.nearestSlot.stop,
  });
  assert.ok(second.id);

  // 4. S29 내 예약 변경 충돌 (second를 10:00~12:00으로 -> first와 충돌 409)
  await assert.rejects(
    staff.put(`/reservations/${second.id}`, {
      ...clashBody,
      start: '2026-12-20T10:00:00+09:00',
      stop: '2026-12-20T12:00:00+09:00',
    }),
    { status: 409, detail: 'SLOT_TAKEN' },
  );

  // 5. S30 내 예약 취소
  const cancelled = await staff.remove(`/reservations/${second.id}`);
  assert.equal(cancelled.cancelled, true);

  // 6. 타인 예약 목적지 null(비공개) 및 변경·취소 403 차단
  const list2 = await staff.get('/reservations');
  const otherRes = list2.find((r) => r.driver !== DEMO_A && !r.cancelled);
  assert.equal(otherRes.destination, null);
  await assert.rejects(
    staff.put(`/reservations/${otherRes.id}`, {
      vehicle: otherRes.vehicle,
      start: otherRes.start,
      stop: otherRes.stop,
      project: otherRes.project,
      destination: '임의변경',
    }),
    { status: 403, detail: 'FORBIDDEN' },
  );

  // 7. S36 관리자 타인 예약 취소 -> 취소 배지로 목록에 유지
  const adminCancel = await admin.remove(`/reservations/${otherRes.id}`);
  assert.equal(adminCancel.cancelled, true);
  const adminList = await admin.get('/reservations');
  assert.equal(adminList.find((r) => r.id === otherRes.id).cancelled, 1);

  // 8. S38 예약 있는 차량(carId, first 예약 활성) 삭제 -> 409 BUSY
  await assert.rejects(admin.remove(`/vehicles/${carId}`), { status: 409, detail: 'BUSY' });
});

test('U2: 서버 409 alternativeSlot / alternativeVehicles 우선 반영 및 미제공 시 클라이언트 폴백', async () => {
  const s = createMockServer();
  const corp = corporateVehicles(s.db.vehicles);
  const userMap = new Map(s.db.users.map((u) => [u.id, u]));

  // 1) 서버가 alternativeSlot과 alternativeVehicles를 함께 내려준 경우: 서버 값을 우선 사용
  const serverErr = {
    status: 409,
    detail: 'SLOT_TAKEN',
    conflict: {
      id: 2,
      vehicle: 1,
      driver: 4,
      driverName: '데모D',
      start: '2026-12-19T12:00:00+09:00',
      stop: '2026-12-19T14:00:00+09:00',
    },
    alternativeSlot: {
      start: '2026-12-19T14:30:00+09:00',
      stop: '2026-12-19T16:30:00+09:00',
      startHour: '14:30',
      stopHour: '16:30',
      label: '14:30 – 16:30',
    },
    alternativeVehicles: [{ id: 3, plate: '56다 1234', model: '쏘나타' }],
  };
  const resolved = resolveServerConflict(serverErr, s.db.reservations, corp, {
    vehicleId: 1,
    startIso: '2026-12-19T11:00:00+09:00',
    stopIso: '2026-12-19T13:00:00+09:00',
  });
  assert.equal(resolved.fromServer, true);
  assert.deepEqual(resolved.nearestSlot, {
    start: '2026-12-19T14:30:00+09:00',
    stop: '2026-12-19T16:30:00+09:00',
  });
  assert.deepEqual(resolved.altVehicles.map((v) => v.id), [3]);

  // 2) 서버가 대안 필드를 생략한 경우: 클라이언트 계산으로 폴백
  const fallback = resolveServerConflict({ status: 409, detail: 'SLOT_TAKEN' }, s.db.reservations, corp, {
    vehicleId: 1,
    startIso: '2026-12-19T11:00:00+09:00',
    stopIso: '2026-12-19T13:00:00+09:00',
  });
  assert.equal(fallback.nearestSlot.start, '2026-12-19T14:00:00+09:00');
  assert.equal(fallback.nearestSlot.stop, '2026-12-19T16:00:00+09:00');
  assert.ok(fallback.altVehicles.some((v) => v.id === 3));

  // 3) Mock 서버의 409 응답도 conflict / alternativeSlot / alternativeVehicles를 포함 (다른 직원 시도 -> SLOT_TAKEN)
  let caught = null;
  try {
    await s.client(2).post('/reservations', {
      vehicle: 1,
      start: '2026-12-19T11:00:00+09:00',
      stop: '2026-12-19T13:00:00+09:00',
      project: 1,
      destination: '판교',
    });
  } catch (e) {
    caught = e;
  }
  assert.equal(caught?.status, 409);
  assert.equal(caught?.detail, 'SLOT_TAKEN');
  assert.ok(caught?.alternativeSlot?.start);
  assert.ok(Array.isArray(caught?.alternativeVehicles));
  assert.match(formatConflictMessage([caught.conflict], userMap, '2026-12-19T11:00:00+09:00'), /겹칩니다/);

  // 4) origin/main api.js의 err.data 래핑 및 driver_name(snake_case) 응답 호환
  const wrappedErr = {
    status: 409,
    detail: 'SLOT_TAKEN',
    data: {
      conflict: {
        id: 2,
        vehicle: 1,
        driver: 99,
        driver_name: '데모D',
        start: '2026-12-19T12:00:00+09:00',
        stop: '2026-12-19T14:00:00+09:00',
      },
      alternativeSlot: {
        start: '2026-12-19T15:00:00+09:00',
        stop: '2026-12-19T17:00:00+09:00',
      },
      alternativeVehicles: [{ id: 3, plate: '56다 1234', model: '쏘나타' }],
    },
  };
  const wrappedResolved = resolveServerConflict(wrappedErr, [], corp, {
    vehicleId: 1,
    startIso: '2026-12-19T11:00:00+09:00',
    stopIso: '2026-12-19T13:00:00+09:00',
  });
  assert.equal(wrappedResolved.nearestSlot.start, '2026-12-19T15:00:00+09:00');
  assert.deepEqual(wrappedResolved.altVehicles.map((v) => v.id), [3]);
  assert.match(formatConflictMessage(wrappedResolved.conflicts, new Map(), '2026-12-19T11:00:00+09:00'), /데모D/);
});
