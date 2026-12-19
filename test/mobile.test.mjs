import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createMockApi } from '../web/src/mobile/mock/mockAdapter.js';
import {
  buildCompletionSummary,
  buildRecentMonthOptions,
  buildVehicleAvailabilityList,
  classifyHomeState,
  computeAllowance,
  computeDistance,
  computePersonalExpense,
  defaultReserveWindowKst,
  extractExifCapturedTime,
  findSlotConflict,
  formatReviewStatus,
  resizeImageForAi,
  resolveDefaultOrigin,
  suggestAlternativeSlot,
  suggestAlternativeVehicles,
  todayKst,
  validateFinishReading,
} from '../web/src/mobile/utils/format.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const mobileDir = path.join(repoRoot, 'web', 'src', 'mobile');

const EXPECTED_36_SCREENS = [
  'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10',
  'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20',
  'S21', 'S22', 'S23', 'S24', 'S42', 'S43', 'S44', 'S45', 'S46', 'S47',
  'S52', 'S53', 'S54', 'S55', 'S56', 'S57',
];

function buildMinimalJpegWithExif(dateTimeStr) {
  // Construct valid little-endian JPEG APP1 Exif header with tag 0x0132 (DateTime)
  const strBytes = Buffer.from(`${dateTimeStr}\0`, 'ascii');
  // TIFF header (8) + IFD0 count (2) + 1 entry (12) + next IFD (4) = 26 bytes -> value at offset 26
  const tiff = Buffer.alloc(26 + strBytes.length);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0132, 10); // DateTime tag
  tiff.writeUInt16LE(2, 12); // ASCII
  tiff.writeUInt32LE(strBytes.length, 14);
  tiff.writeUInt32LE(26, 18); // offset from TIFF start
  tiff.writeUInt32LE(0, 22);
  strBytes.copy(tiff, 26);

  const exifHeader = Buffer.from('Exif\0\0', 'ascii');
  const app1Payload = Buffer.concat([exifHeader, tiff]);
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(app1Payload.length + 2, 0);

  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), app1Len, app1Payload, Buffer.from([0xff, 0xd9])]);
}

test('Static audit: all 36 mobile screens wired, proper default export, no secrets or real names', () => {
  const indexSrc = fs.readFileSync(path.join(mobileDir, 'index.jsx'), 'utf8');
  assert.match(indexSrc, /export default function MobileApp\(\{\s*api,\s*actor,\s*navigate\s*\}\)/);

  for (const id of EXPECTED_36_SCREENS) {
    assert.match(indexSrc, new RegExp(`\\b${id}:\\s*Screen${id}\\b`), `Missing ${id} in SCREEN_MAP`);
  }

  // Ensure no forbidden secrets, direct AI calls, or real names from prototype images
  const allFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else allFiles.push(full);
    }
  }
  walk(mobileDir);

  for (const file of allFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /AIza[0-9A-Za-z\-_]{20,}/, `Possible API key in ${file}`);
    assert.doesNotMatch(content, /@google\/genai/, `Frontend must not call Gemini SDK directly (${file})`);
    assert.doesNotMatch(content, /윤찬혁|박지훈|김서연/, `Real prototype name leaked in ${file}`);
  }
});

test('Domain utilities: distance, validation, expense, allowance, EXIF parsing', () => {
  assert.deepEqual(computeDistance(25086, 25214), { valid: true, km: 128, error: null });
  assert.equal(computeDistance(25086, 25076).error, 'ODO_REVERSED');

  const reversed = validateFinishReading({
    startAt: '2026-12-19T09:00:00+09:00',
    stopAt: '2026-12-19T08:30:00+09:00',
    odo1: 25086,
    odo2: 25076,
  });
  assert.equal(reversed.blocking, true);
  assert.equal(reversed.timeReversed, true);
  assert.equal(reversed.odoReversed, true);

  const zeroNeedAck = validateFinishReading({
    startAt: '2026-12-19T09:00:00+09:00',
    stopAt: '2026-12-19T10:00:00+09:00',
    odo1: 25086,
    odo2: 25086,
    samePhoto: true,
    acknowledged: false,
  });
  assert.equal(zeroNeedAck.blocking, false);
  assert.equal(zeroNeedAck.needsAck, true);

  const exp = computePersonalExpense({ km: 128, rate: 190, toll: 3000, parking: 2000, daily: 10000 });
  assert.equal(exp.fuel, 24320);
  assert.equal(exp.total, 39320);

  assert.deepEqual(computeAllowance({ dailyRate: 10000, holidayRate: 50000, isHolidayWork: false }), {
    daily: 10000,
    holiday: 0,
    expected: 10000,
  });
  assert.deepEqual(computeAllowance({ dailyRate: 10000, holidayRate: 50000, isHolidayWork: true }), {
    daily: 10000,
    holiday: 50000,
    expected: 60000,
  });

  // EXIF extraction present vs missing
  const jpegWithExif = buildMinimalJpegWithExif('2026:12:19 09:05:00');
  const ab = jpegWithExif.buffer.slice(jpegWithExif.byteOffset, jpegWithExif.byteOffset + jpegWithExif.byteLength);
  assert.equal(extractExifCapturedTime(ab), '2026-12-19T09:05:00+09:00');
  assert.equal(extractExifCapturedTime(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer), null);
});

test('Mock Adapter: corporate trip E2E (S01 -> S02 -> S10 -> S12 -> S53 -> S13 -> S15 -> S16/S42 -> S56 -> S17 -> S52)', async () => {
  const api = createMockApi({ ocrDelayMs: 0 });

  // S01: Users search including homonyms
  const users = await api.get('/users?q=데모A');
  assert.equal(users.length, 2);
  assert.notEqual(users[0].dept, users[1].dept);

  // S10: Create draft trip linked to reservation #1
  const draft = await api.post('/trips', {
    vehicle: 1,
    project: 1,
    origin: '본사',
    destination: '판교',
    reservation: 1,
  });
  assert.equal(draft.state, 'draft');

  // S12 -> S53 -> S13: Upload start photo & verify AI first_odo
  const startFile = new File([new Uint8Array([1, 2, 3, 4])], 'start_odo_25086.jpg', { type: 'image/jpeg' });
  const startPhoto = await api.upload(draft.id, 'start', startFile);
  assert.equal(startPhoto.first_odo, 25086);
  assert.equal(startPhoto.captured, null); // Corporate vehicles do not require EXIF capture time

  // S13 -> S15: Confirm start
  const running = await api.post(`/trips/${draft.id}/start`, {
    at: '2026-12-19T09:00:00+09:00',
    odo: 25086,
    acknowledge: false,
  });
  assert.equal(running.state, 'running');

  // S15: Update destination mid-trip
  const updated = await api.patch(`/trips/${draft.id}/details`, { destination: '분당' });
  assert.equal(updated.destination, '분당');

  // S42 -> S43 & S44: Fuel receipt OCR success and partial failure
  const receiptOk = await api.upload(draft.id, 'receipt', new File(['r1'], 'receipt.jpg', { type: 'image/jpeg' }));
  assert.equal(receiptOk.receipt.liters, 20);
  assert.equal(receiptOk.receipt.amount, 32000);

  const receiptPartial = await api.upload(draft.id, 'receipt', new File(['r2'], 'receipt_partial.jpg', { type: 'image/jpeg' }));
  assert.equal(receiptPartial.receipt.liters, null);
  assert.equal(receiptPartial.receipt.amount, 32000);

  // Save fuel via PUT /trips/{id}/fuel
  const fueled = await api.put(`/trips/${draft.id}/fuel`, { liters: 20, amount: 32000, card: 'corporate' });
  assert.equal(fueled.details.amount, 32000);

  // S56 -> S17: Arrival photo with misread -> user corrects -> finish
  const endFile = new File([new Uint8Array([9, 8, 7, 6])], 'end_misread.jpg', { type: 'image/jpeg' });
  const endPhoto = await api.upload(draft.id, 'end', endFile);
  assert.equal(endPhoto.first_odo, 25274);

  const done = await api.post(`/trips/${draft.id}/finish`, {
    at: '2026-12-19T11:30:00+09:00',
    odo: 25214,
    acknowledge: false,
  });
  assert.equal(done.state, 'done');
  assert.equal(done.km, 128);
  assert.match(done.flags, /EDITED/);

  // Idempotent double-finish guard: does not create a second trip
  const doneAgain = await api.post(`/trips/${draft.id}/finish`, {
    at: '2026-12-19T11:30:00+09:00',
    odo: 25214,
    acknowledge: false,
  });
  assert.equal(doneAgain.id, done.id);
});

test('Mock Adapter: reservation conflict (409), self-excluded edit, cancel & rebook (S05-S09, S54)', async () => {
  const api = createMockApi({ ocrDelayMs: 0 });
  const list = await api.get('/reservations');
  assert.ok(list.length >= 3);

  // Conflict: 데모A tries to edit reservation #1 (09-12) to 10-13 -> overlaps 데모D (12-14)
  await assert.rejects(
    api.put('/reservations/1', {
      vehicle: 1,
      start: '2026-12-19T10:00:00+09:00',
      stop: '2026-12-19T13:00:00+09:00',
      project: 1,
      destination: '판교',
    }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.detail, 'SLOT_TAKEN');
      assert.equal(err.alternativeSlot.startHour, '14:00');
      assert.equal(err.alternativeSlot.stopHour, '17:00');
      assert.ok(err.alternativeVehicles.some((v) => v.id === 3));
      return true;
    },
  );

  // Valid edit to suggested 14:00-17:00 succeeds
  const edited = await api.put('/reservations/1', {
    vehicle: 1,
    start: '2026-12-19T14:00:00+09:00',
    stop: '2026-12-19T17:00:00+09:00',
    project: 1,
    destination: '판교',
  });
  assert.equal(edited.id, 1);

  // Cancel reservation #1 -> frees 14:00-17:00 -> rebooking same slot succeeds
  const cancelled = await api.remove('/reservations/1');
  assert.equal(cancelled.cancelled, true);

  const rebooked = await api.post('/reservations', {
    vehicle: 1,
    start: '2026-12-19T14:00:00+09:00',
    stop: '2026-12-19T17:00:00+09:00',
    project: 1,
    destination: '판교',
  });
  assert.ok(rebooked.id > 1);
});

test('Mock Adapter: personal vehicle E2E, owner isolation, EXIF, expense & duplicate guard (S04, S19-S22, S45-S46, S57)', async () => {
  const api = createMockApi({ ocrDelayMs: 0 });

  // S04: Register personal car for user 1
  const createdCar = await api.post('/vehicles', { plate: '78라 4567', model: '아반떼', personal: true });
  assert.ok(createdCar.id);

  // Owner isolation: user 2 must NOT see user 1's personal car
  api.setUser(2);
  const user2Vehicles = await api.get('/vehicles');
  assert.equal(user2Vehicles.some((v) => v.id === createdCar.id), false);

  api.setUser(1);
  const user1Vehicles = await api.get('/vehicles');
  assert.equal(user1Vehicles.some((v) => v.id === createdCar.id), true);

  // Run personal trip
  const draft = await api.post('/trips', {
    vehicle: createdCar.id,
    project: 1,
    origin: '본사',
    destination: '본사',
  });
  const startJpeg = buildMinimalJpegWithExif('2026:12:19 09:00:00');
  const startPhoto = await api.upload(draft.id, 'start', new File([startJpeg], 'start_odo_25086.jpg', { type: 'image/jpeg' }));
  assert.equal(startPhoto.captured, '2026-12-19T09:00:00+09:00');

  await api.post(`/trips/${draft.id}/start`, { at: '2026-12-19T09:00:00+09:00', odo: 25086 });

  // End photo without EXIF -> captured is null (미확인), distinct from uploaded time
  const endNoExif = await api.upload(draft.id, 'end', new File([new Uint8Array([5, 6, 7])], 'end_noexif.jpg', { type: 'image/jpeg' }));
  assert.equal(endNoExif.captured, null);
  assert.ok(endNoExif.uploaded);

  const done = await api.post(`/trips/${draft.id}/finish`, { at: '2026-12-19T11:30:00+09:00', odo: 25214 });
  assert.equal(done.km, 128);

  // S19: Replace arrival photo with EXIF-bearing file
  const replacementData = new FormData();
  replacementData.append('file', new File([buildMinimalJpegWithExif('2026:12:19 11:30:00')], 'end_fixed.jpg', { type: 'image/jpeg' }));
  const replaced = await api.call('POST', `/trips/${draft.id}/evidence-replacement`, replacementData);
  assert.equal(replaced.captured, '2026-12-19T11:30:00+09:00');

  // S21: Fetch rate & submit expense
  const rateRes = await api.get('/rates/2026-12');
  assert.equal(rateRes.rate, 190);

  const expRes = await api.post(`/trips/${draft.id}/expenses`, {
    document: 'EN-2026-1219',
    waypoint: '오창',
    account: '여비교통비',
    purpose: '국내출장',
    company: '예시 고객사',
    memo: '현장 설비 점검',
    toll: 3000,
    parking: 2000,
    daily: 10000,
    holiday: 0,
    other: 0,
  });
  assert.equal(expRes.total, 39320);

  // Prevent double expense submission
  await assert.rejects(
    api.post(`/trips/${draft.id}/expenses`, {
      document: 'EN-2026-1219',
      account: '여비교통비',
      purpose: '국내출장',
      company: '예시 고객사',
      memo: '중복 테스트',
    }),
    (err) => err.status === 409 && err.detail === 'EXPENSE_ALREADY_SUBMITTED',
  );

  // S57: Empty month returns 0 trips
  const novTrips = await api.get('/trips?month=2026-11');
  assert.equal(novTrips.length, 0);
});

test('Mock Adapter: failure cases (S14 OCR fail, S18 reversed, 0km/same photo ACK, S55 duplicate, S23/S24 projects)', async () => {
  const api = createMockApi({ ocrDelayMs: 0 });
  const draft = await api.post('/trips', { vehicle: 1, project: 1, origin: '본사', destination: '판교' });

  // S14: OCR failure returns first_odo: null (never 0)
  const failedPhoto = await api.upload(draft.id, 'start', new File(['glare'], 'start_fail_glare.jpg', { type: 'image/jpeg' }));
  assert.equal(failedPhoto.first_odo, null);
  assert.match(failedPhoto.reason, /반사/);

  // Same-bytes file used for start and end -> triggers ACK_REQUIRED on 0km/same photo
  const identicalBytes = new Uint8Array([42, 42, 42, 42, 42]);
  await api.upload(draft.id, 'start', new File([identicalBytes], 'ok_start.jpg', { type: 'image/jpeg' }));
  await api.post(`/trips/${draft.id}/start`, { at: '2026-12-19T09:00:00+09:00', odo: 25086 });
  await api.upload(draft.id, 'end', new File([identicalBytes], 'same_end.jpg', { type: 'image/jpeg' }));

  // S18: Negative distance rejected (422 REVERSED)
  await assert.rejects(
    api.post(`/trips/${draft.id}/finish`, { at: '2026-12-19T10:00:00+09:00', odo: 25076 }),
    (err) => err.status === 422 && err.detail === 'REVERSED',
  );

  // S18: Reversed time rejected (422 REVERSED)
  await assert.rejects(
    api.post(`/trips/${draft.id}/finish`, { at: '2026-12-19T08:30:00+09:00', odo: 25214 }),
    (err) => err.status === 422 && err.detail === 'REVERSED',
  );

  // 0 km + same photo without acknowledge -> 422 ACK_REQUIRED
  await assert.rejects(
    api.post(`/trips/${draft.id}/finish`, { at: '2026-12-19T10:00:00+09:00', odo: 25086, acknowledge: false }),
    (err) => err.status === 422 && err.detail === 'ACK_REQUIRED',
  );

  // S55: Duplicate trip overlap -> 409 DUPLICATE_TRIP
  api.setConfig({ forceDuplicateTrip: true });
  await assert.rejects(
    api.post(`/trips/${draft.id}/finish`, { at: '2026-12-19T10:00:00+09:00', odo: 25214, acknowledge: true }),
    (err) => err.status === 409 && err.detail === 'DUPLICATE_TRIP',
  );
  api.setConfig({ forceDuplicateTrip: false });

  // Acknowledge=true succeeds with ZERO and SAME_PHOTO flags
  const ackDone = await api.post(`/trips/${draft.id}/finish`, {
    at: '2026-12-19T10:00:00+09:00',
    odo: 25086,
    acknowledge: true,
  });
  assert.equal(ackDone.km, 0);
  assert.match(ackDone.flags, /ZERO/);
  assert.match(ackDone.flags, /SAME_PHOTO/);

  // S23: Project empty search
  const emptyProjects = await api.get('/projects?q=AX-999');
  assert.equal(emptyProjects.length, 0);

  // S24: Project API failure
  api.setConfig({ failProjects: true });
  await assert.rejects(api.get('/projects'), (err) => err.status === 503);
  api.setConfig({ failProjects: false });

  // Oversized file -> 413 TOO_LARGE
  const draft2 = await api.post('/trips', { vehicle: 2, project: 1, origin: '본사', destination: '판교' });
  const fakeBig = { name: 'huge.jpg', size: 9 * 1024 * 1024 };
  await assert.rejects(api.call('POST', `/trips/${draft2.id}/photos?kind=start`, { file: fakeBig }), (err) => err.status === 413);
});

test('U1 Home state classification: running > available reservation > upcoming reservation > empty', () => {
  const reservations = [
    {
      id: 101,
      vehicle: 1,
      driver: 1,
      start: '2026-12-20T09:00:00+09:00',
      stop: '2026-12-20T12:00:00+09:00',
      project: 1,
      destination: '판교',
      cancelled: 0,
    },
    {
      id: 102,
      vehicle: 2,
      driver: 1,
      start: '2026-12-20T14:00:00+09:00',
      stop: '2026-12-20T16:00:00+09:00',
      project: 2,
      destination: '수원',
      cancelled: 0,
    },
  ];

  // Priority 1: running trip always wins over active reservation
  const p1 = classifyHomeState({
    runningTrip: { id: 55, state: 'running', vehicle: 1, odo1: 25086 },
    reservations,
    trips: [],
    actorId: 1,
    nowIso: '2026-12-20T10:00:00+09:00',
  });
  assert.equal(p1.mode, 'running');
  assert.equal(p1.badge, '운행 중');
  assert.equal(p1.primaryAction, '도착하기');

  // Priority 2a: active reservation within [start, stop)
  const p2a = classifyHomeState({
    runningTrip: null,
    reservations,
    trips: [],
    actorId: 1,
    nowIso: '2026-12-20T09:30:00+09:00',
  });
  assert.equal(p2a.mode, 'reservation_available');
  assert.equal(p2a.reservation.id, 101);
  assert.equal(p2a.badge, '이용 가능');
  assert.equal(p2a.primaryAction, '운행 시작');

  // Priority 2b: upcoming reservation today (before start)
  const p2b = classifyHomeState({
    runningTrip: null,
    reservations,
    trips: [],
    actorId: 1,
    nowIso: '2026-12-20T08:15:00+09:00',
  });
  assert.equal(p2b.mode, 'reservation_upcoming');
  assert.equal(p2b.reservation.id, 101);
  assert.equal(p2b.badge, '예약 시작 전');
  assert.equal(p2b.primaryAction, '예약 상세');

  // Completed reservation #101 is excluded -> falls through to upcoming #102
  const afterDone = classifyHomeState({
    runningTrip: null,
    reservations,
    trips: [{ id: 88, reservation: 101, state: 'done' }],
    actorId: 1,
    nowIso: '2026-12-20T10:00:00+09:00',
  });
  assert.equal(afterDone.mode, 'reservation_upcoming');
  assert.equal(afterDone.reservation.id, 102);

  // Priority 3: after all reservations ended -> empty
  const p3 = classifyHomeState({
    runningTrip: null,
    reservations,
    trips: [],
    actorId: 1,
    nowIso: '2026-12-20T17:00:00+09:00',
  });
  assert.equal(p3.mode, 'empty');
  assert.equal(p3.primaryAction, '차량 예약');
});

test('U1 Vehicle availability sorting, conflict reasons, origin fallback, completion summary & live KST helpers', async () => {
  const corporateVehicles = [
    { id: 1, plate: '12가 3456', model: '기아 카니발', owner: null, active: 1 },
    { id: 2, plate: '34나 7890', model: '현대 그랜저', owner: null, active: 1 },
    { id: 3, plate: '56다 1234', model: '현대 쏘나타', owner: null, active: 1 },
  ];
  const users = [
    { id: 1, name: '데모A', dept: '개발팀' },
    { id: 2, name: '데모B', dept: '기획팀' },
  ];
  const reservations = [
    {
      id: 1,
      vehicle: 1,
      driver: 2,
      start: '2026-12-20T10:00:00+09:00',
      stop: '2026-12-20T12:00:00+09:00',
      cancelled: 0,
    },
  ];

  // Available vehicles sorted FIRST (id 2, 3), unavailable AFTER (id 1) with exact reason
  const avail = buildVehicleAvailabilityList({
    corporateVehicles,
    reservations,
    users,
    start: '2026-12-20T10:00:00+09:00',
    stop: '2026-12-20T11:00:00+09:00',
  });
  assert.deepEqual(
    avail.map((v) => ({ id: v.id, available: v.available })),
    [
      { id: 2, available: true },
      { id: 3, available: true },
      { id: 1, available: false },
    ],
  );
  assert.equal(avail[2].reason, '10:00–12:00 데모B 예약 충돌');

  // origin/main server availability format (bookings + driver_name) maps into conflict reason
  const serverAvail = buildVehicleAvailabilityList({
    corporateVehicles,
    users,
    start: '2026-12-20T10:00:00+09:00',
    stop: '2026-12-20T11:00:00+09:00',
    serverAvailability: [
      {
        id: 1,
        plate: '12가 3456',
        model: '기아 카니발',
        available: false,
        bookings: [
          {
            id: 99,
            driver: 2,
            driver_name: '데모B',
            start: '2026-12-20T10:00:00+09:00',
            stop: '2026-12-20T12:00:00+09:00',
          },
        ],
      },
      { id: 2, plate: '34나 7890', model: '현대 그랜저', available: true, bookings: [] },
    ],
  });
  assert.equal(serverAvail[0].id, 2);
  assert.equal(serverAvail[0].available, true);
  assert.equal(serverAvail[1].id, 1);
  assert.equal(serverAvail[1].reason, '10:00–12:00 데모B 예약 충돌');

  // Mock GET /reservations/availability returns same available-first contract
  const api = createMockApi({ ocrDelayMs: 0 });
  const mockAvail = await api.get(
    '/reservations/availability?start=2026-12-19T10:00:00%2B09:00&stop=2026-12-19T11:00:00%2B09:00',
  );
  assert.equal(mockAvail.length, 3);
  assert.equal(mockAvail[0].available, true);
  assert.equal(mockAvail[0].id, 3);
  assert.equal(mockAvail[1].available, false);
  assert.match(mockAvail[1].reason, /예약 충돌/);

  // Origin fallback: '사무실' when no done trips, else latest done trip's destination
  assert.equal(resolveDefaultOrigin([], 1), '사무실');
  assert.equal(
    resolveDefaultOrigin(
      [
        { id: 1, driver: 1, state: 'done', stop: '2026-12-18T11:00:00+09:00', destination: '판교' },
        { id: 2, driver: 1, state: 'done', stop: '2026-12-19T15:00:00+09:00', destination: '분당' },
        { id: 3, driver: 1, state: 'running', stop: null, destination: '인천' },
      ],
      1,
    ),
    '분당',
  );

  // Completion summary & review status formatting
  assert.deepEqual(formatReviewStatus('pending'), { label: '미확인', tone: 'info' });
  assert.deepEqual(formatReviewStatus('checked'), { label: '확인', tone: 'success' });
  assert.deepEqual(formatReviewStatus('attention'), { label: '재확인', tone: 'warn' });

  const summary = buildCompletionSummary({
    trip: {
      origin: '사무실',
      destination: '판교',
      start: '2026-12-20T09:00:00+09:00',
      stop: '2026-12-20T11:30:00+09:00',
      odo1: 25086,
      odo2: 25214,
      km: 128,
      review: 'pending',
      details: { liters: 20, amount: 32000, card: 'corporate' },
    },
    vehicle: corporateVehicles[0],
    project: { id: 1, name: 'AX 설비 점검' },
  });
  assert.equal(summary.vehicleLabel, '기아 카니발 · 12가 3456');
  assert.equal(summary.route, '사무실 → 판교');
  assert.equal(summary.odoRange, '25,086 km → 25,214 km');
  assert.equal(summary.kmText, '128 km');
  assert.equal(summary.reviewStatus.label, '미확인');
  assert.deepEqual(summary.fuel, { liters: 20, amount: 32000, card: 'corporate' });

  // Live KST helpers & safe Node fallback for resizeImageForAi
  assert.match(todayKst(), /^\d{4}-\d{2}-\d{2}$/);
  const lateNight = defaultReserveWindowKst(Date.parse('2026-12-20T23:15:00+09:00'));
  assert.equal(lateNight.date, '2026-12-20');
  assert.equal(lateNight.startTime, '20:00');
  assert.equal(lateNight.stopTime, '22:00');
  const earlyMorning = defaultReserveWindowKst(Date.parse('2026-12-20T06:30:00+09:00'));
  assert.equal(earlyMorning.startTime, '09:00');
  assert.equal(earlyMorning.stopTime, '11:00');
  assert.equal(buildRecentMonthOptions('2026-02', 3)[2].value, '2025-12');
  assert.equal(await resizeImageForAi(null), null);
});
