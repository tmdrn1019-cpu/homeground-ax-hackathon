import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';

process.env.DB_PATH = ':memory:';

const { db, run } = await import('../server/db.js');
const { sha256 } = await import('../server/photo.js');
const { tripFlags } = await import('../server/checks.js');
const { default: lookupRouter } = await import('../server/routes/lookup.js');
const { default: vehiclesRouter } = await import('../server/routes/vehicles.js');
const { default: tripsRouter } = await import('../server/routes/trips.js');

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadsDir = path.resolve(rootDir, 'uploads');

// Minimal 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

describe('T2 mobile trips, vehicles, lookup, checks API', () => {
  let server;
  let baseUrl;
  const createdFiles = [];

  function makeFakePhoto(seedText, overrides = {}) {
    const buf = Buffer.concat([TINY_PNG, Buffer.from(seedText)]);
    const hash = sha256(buf);
    const filename = `${hash.slice(0, 16)}.png`;
    const filePath = path.join(uploadsDir, filename);
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(filePath, buf);
    createdFiles.push(filePath);

    return {
      photo_path: `/uploads/${filename}`,
      photo_hash: hash,
      photo_taken_at: null,
      uploaded_at: '2026-12-19T09:00:00+09:00',
      ai_km: 25086,
      ai_confidence: 0.95,
      odo_status: '미확인',
      ...overrides,
    };
  }

  async function apiJson(urlPath, options = {}) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const body = await res.json();
    return { status: res.status, body };
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', lookupRouter);
    app.use('/api/vehicles', vehiclesRouter);
    app.use('/api/trips', tripsRouter);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const filePath of createdFiles) {
      fs.rmSync(filePath, { force: true });
    }
    db.close();
  });

  it('lookup endpoints return seeded users and projects', async () => {
    const usersRes = await apiJson('/api/users');
    assert.equal(usersRes.status, 200);
    assert.ok(Array.isArray(usersRes.body) && usersRes.body.length >= 3);
    assert.ok(usersRes.body[0].id && usersRes.body[0].name);

    const projectsRes = await apiJson('/api/projects');
    assert.equal(projectsRes.status, 200);
    assert.ok(Array.isArray(projectsRes.body) && projectsRes.body.length >= 2);
    assert.ok(projectsRes.body[0].code && projectsRes.body[0].name);
  });

  it('registers personal vehicle, rejects blank plate 400 and duplicate plate 409', async () => {
    const blankRes = await apiJson('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify({ plate: '   ', model: '아반떼', owner_user_id: 1 }),
    });
    assert.equal(blankRes.status, 400);
    assert.ok(blankRes.body.error);

    const createRes = await apiJson('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify({ plate: '12가 3456', model: '아반떼', owner_user_id: 1 }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.plate, '12가3456');
    assert.equal(createRes.body.kind, 'personal');
    assert.equal(createRes.body.owner_user_id, 1);
    assert.equal(createRes.body.last_odo_km, null);

    const dupRes = await apiJson('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify({ plate: '12가3456', model: '아반떼', owner_user_id: 2 }),
    });
    assert.equal(dupRes.status, 409);
    assert.ok(dupRes.body.error);

    // GET /api/vehicles?user_id=1 includes corporate + user 1 personal
    const list1 = await apiJson('/api/vehicles?user_id=1');
    assert.equal(list1.status, 200);
    assert.ok(list1.body.some((v) => v.kind === 'corporate'));
    assert.ok(list1.body.some((v) => v.plate === '12가3456'));

    // GET /api/vehicles?user_id=2 does NOT include user 1 personal
    const list2 = await apiJson('/api/vehicles?user_id=2');
    assert.equal(list2.status, 200);
    assert.ok(!list2.body.some((v) => v.plate === '12가3456'));
  });

  it('rejects invalid departure payloads (missing fields, 0 km, bad photo_path, odo_status 확인)', async () => {
    const validPhoto = makeFakePhoto('invalid-test-valid');

    // Missing required fields
    const missingRes = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({ user_id: 1 }),
    });
    assert.equal(missingRes.status, 400);

    // depart_final_km = 0 rejected
    const zeroKmRes = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 1,
        project_id: 1,
        depart_place: '사무실',
        depart_at: '2026-12-19T09:00:00+09:00',
        depart_final_km: 0,
        depart_photo: validPhoto,
      }),
    });
    assert.equal(zeroKmRes.status, 400);

    // Path traversal ../ in photo_path rejected
    const traversalRes = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 1,
        project_id: 1,
        depart_final_km: 25086,
        depart_photo: { ...validPhoto, photo_path: '/uploads/../../etc/passwd' },
      }),
    });
    assert.equal(traversalRes.status, 400);

    // Nonexistent photo file rejected
    const missingFileRes = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 1,
        project_id: 1,
        depart_final_km: 25086,
        depart_photo: {
          ...validPhoto,
          photo_path: '/uploads/0000000000000000.png',
        },
      }),
    });
    assert.equal(missingFileRes.status, 400);

    // odo_status: "확인" rejected
    const adminStatusRes = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 1,
        project_id: 1,
        depart_final_km: 25086,
        depart_photo: { ...validPhoto, odo_status: '확인' },
      }),
    });
    assert.equal(adminStatusRes.status, 400);
  });

  it('completes depart -> arrive flow, calculates distance_km (25086 -> 25214 = 128), enforces conflicts and arrival validations', async () => {
    const departPhoto = makeFakePhoto('trip1-depart', {
      ai_km: 25086,
      ai_confidence: 0.94,
      odo_status: '미확인',
      uploaded_at: '2026-12-19T09:00:00+09:00',
    });
    const arrivePhoto = makeFakePhoto('trip1-arrive', {
      ai_km: 25214,
      ai_confidence: 0.96,
      odo_status: '미확인',
      uploaded_at: '2026-12-19T11:30:00+09:00',
    });

    // 1. Depart
    const startRes = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 1,
        project_id: 1,
        depart_place: '본사',
        depart_at: '2026-12-19T09:00:00+09:00',
        depart_final_km: 25086,
        depart_photo: departPhoto,
      }),
    });
    assert.equal(startRes.status, 201);
    const tripId = startRes.body.id;
    assert.equal(startRes.body.depart_final_km, 25086);
    assert.deepEqual(startRes.body.flags, []);

    // 2. Same user trying to depart again -> 409
    const dupUserTrip = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 2,
        project_id: 1,
        depart_final_km: 10000,
        depart_photo: makeFakePhoto('trip-dup-user'),
      }),
    });
    assert.equal(dupUserTrip.status, 409);

    // 3. Different user trying to use same active vehicle -> 409
    const dupVehicleTrip = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 2,
        vehicle_id: 1,
        project_id: 1,
        depart_final_km: 25086,
        depart_photo: makeFakePhoto('trip-dup-vehicle'),
      }),
    });
    assert.equal(dupVehicleTrip.status, 409);

    // 4. Arrive < depart km -> 400
    const negDistRes = await apiJson(`/api/trips/${tripId}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '판교 고객사',
        arrive_at: '2026-12-19T11:30:00+09:00',
        arrive_final_km: 25000,
        arrive_photo: arrivePhoto,
      }),
    });
    assert.equal(negDistRes.status, 400);
    assert.match(negDistRes.body.error, /도착 주행거리가 출발보다 작습니다/);

    // 5. Same photo hash as depart -> 400
    const samePhotoRes = await apiJson(`/api/trips/${tripId}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '판교 고객사',
        arrive_at: '2026-12-19T11:30:00+09:00',
        arrive_final_km: 25214,
        arrive_photo: departPhoto,
      }),
    });
    assert.equal(samePhotoRes.status, 400);
    assert.match(samePhotoRes.body.error, /출발 사진과 같은 사진/);

    // 6. Arrive time earlier than depart time -> 400
    const earlyTimeRes = await apiJson(`/api/trips/${tripId}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '판교 고객사',
        arrive_at: '2026-12-19T08:00:00+09:00',
        arrive_final_km: 25214,
        arrive_photo: arrivePhoto,
      }),
    });
    assert.equal(earlyTimeRes.status, 400);
    assert.match(earlyTimeRes.body.error, /도착 시각이 출발보다 이릅니다/);

    // 7. Valid arrival -> 200, distance_km = 128
    const arriveRes = await apiJson(`/api/trips/${tripId}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '판교 고객사',
        arrive_at: '2026-12-19T11:30:00+09:00',
        arrive_final_km: 25214,
        arrive_photo: arrivePhoto,
      }),
    });
    assert.equal(arriveRes.status, 200);
    assert.equal(arriveRes.body.distance_km, 128);
    assert.equal(arriveRes.body.destination, '판교 고객사');
    assert.deepEqual(arriveRes.body.flags, []);

    // 8. Duplicate arrival -> 409
    const dupArriveRes = await apiJson(`/api/trips/${tripId}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '판교 고객사',
        arrive_at: '2026-12-19T12:00:00+09:00',
        arrive_final_km: 25220,
        arrive_photo: makeFakePhoto('trip1-arrive-again'),
      }),
    });
    assert.equal(dupArriveRes.status, 409);

    // 9. Context defaults after last trip
    const ctxRes = await apiJson('/api/trips/context?user_id=1');
    assert.equal(ctxRes.status, 200);
    assert.equal(ctxRes.body.active_trip, null);
    assert.equal(ctxRes.body.defaults.vehicle_id, 1);
    assert.equal(ctxRes.body.defaults.project_id, 1);
    assert.equal(ctxRes.body.defaults.depart_place, '판교 고객사');
    assert.equal(ctxRes.body.fuel_rate_per_km, 190);
    assert.ok(Array.isArray(ctxRes.body.recent_trips) && ctxRes.body.recent_trips.length >= 1);

    // 10. Vehicle list now shows last_odo_km = 25214 for vehicle 1
    const vehiclesRes = await apiJson('/api/vehicles?user_id=1');
    const corpVehicle = vehiclesRes.body.find((v) => v.id === 1);
    assert.equal(corpVehicle.last_odo_km, 25214);
  });

  it('saves fuel log with receipt and rejects missing/invalid fuel fields with 400', async () => {
    // Missing fields -> 400
    const emptyForm = new FormData();
    const badRes = await fetch(`${baseUrl}/api/trips/1/fuel`, {
      method: 'POST',
      body: emptyForm,
    });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.ok(badBody.error);

    // Valid fuel log with receipt image
    const receiptBuf = Buffer.concat([TINY_PNG, Buffer.from('receipt-sample-1')]);
    const expectedReceiptHash = sha256(receiptBuf);
    const expectedReceiptPath = path.join(uploadsDir, `${expectedReceiptHash.slice(0, 16)}.png`);
    createdFiles.push(expectedReceiptPath);

    const form = new FormData();
    form.append('liters', '42.5');
    form.append('amount', '72000');
    form.append('card', '법인');
    form.append('receipt', new Blob([receiptBuf], { type: 'image/png' }), 'receipt.png');

    const okRes = await fetch(`${baseUrl}/api/trips/1/fuel`, {
      method: 'POST',
      body: form,
    });
    assert.equal(okRes.status, 201);
    const fuelBody = await okRes.json();
    assert.equal(fuelBody.trip_id, 1);
    assert.equal(fuelBody.liters, 42.5);
    assert.equal(fuelBody.amount, 72000);
    assert.equal(fuelBody.card, '법인');
    assert.equal(fuelBody.receipt_path, `/uploads/${expectedReceiptHash.slice(0, 16)}.png`);
    assert.ok(fs.existsSync(expectedReceiptPath));

    // GET /api/trips/1 includes fuel_logs
    const tripRes = await apiJson('/api/trips/1');
    assert.equal(tripRes.status, 200);
    assert.equal(tripRes.body.fuel_logs.length, 1);
    assert.equal(tripRes.body.fuel_logs[0].amount, 72000);
  });

  it('tripFlags detects ai_changed, odo_gap, and low_confidence', async () => {
    // Previous corporate trip on vehicle 1 ended at 25214 km.
    // Start a new corporate trip with depart_final_km = 25300 (gap!), ai_km = 25290 (changed!), confidence = 0.55 (low!)
    const departPhoto = makeFakePhoto('trip2-depart-flags', {
      ai_km: 25290,
      ai_confidence: 0.55,
      odo_status: '확인 필요',
      uploaded_at: '2026-12-19T13:00:00+09:00',
    });

    const startRes = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 2,
        vehicle_id: 1,
        project_id: 2,
        depart_place: '판교 고객사',
        depart_at: '2026-12-19T13:00:00+09:00',
        depart_final_km: 25300,
        depart_photo: departPhoto,
      }),
    });
    assert.equal(startRes.status, 201);

    const flags = tripFlags(startRes.body);
    const codes = flags.map((f) => f.code);
    assert.ok(codes.includes('low_confidence'), `expected low_confidence in ${JSON.stringify(codes)}`);
    assert.ok(codes.includes('ai_changed'), `expected ai_changed in ${JSON.stringify(codes)}`);
    assert.ok(codes.includes('odo_gap'), `expected odo_gap in ${JSON.stringify(codes)}`);

    const aiChangedFlag = flags.find((f) => f.code === 'ai_changed');
    assert.match(aiChangedFlag.message, /25,290/);
    assert.match(aiChangedFlag.message, /25,300/);

    const odoGapFlag = flags.find((f) => f.code === 'odo_gap');
    assert.match(odoGapFlag.message, /25,214/);
    assert.match(odoGapFlag.message, /25,300/);
  });

  it('returns active reservation_now in context and saves personal vehicle arrival settlement fields', async () => {
    const now = Date.now();
    const startIso = new Date(now - 10 * 60 * 1000).toISOString();
    const endIso = new Date(now + 50 * 60 * 1000).toISOString();

    run(
      `INSERT INTO reservations (vehicle_id, user_id, project_id, destination, start_at, end_at, status)
       VALUES (1, 1, 2, '수원 사업장', ?, ?, 'active')`,
      startIso,
      endIso,
    );

    const ctxRes = await apiJson('/api/trips/context?user_id=1');
    assert.equal(ctxRes.status, 200);
    assert.ok(ctxRes.body.reservation_now);
    assert.equal(ctxRes.body.reservation_now.destination, '수원 사업장');
    assert.equal(ctxRes.body.defaults.vehicle_id, 1);

    // Personal vehicle (id 2 created earlier for user 1) trip with settlement fields
    const depPhoto = makeFakePhoto('personal-dep', {
      ai_km: 10000,
      ai_confidence: 0.92,
      odo_status: '미확인',
      uploaded_at: '2026-12-19T14:00:00+09:00',
    });
    const arrPhoto = makeFakePhoto('personal-arr', {
      ai_km: 10050,
      ai_confidence: 0.91,
      odo_status: '미확인',
      uploaded_at: '2026-12-19T15:00:00+09:00',
    });

    const startPersonal = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 2,
        project_id: 1,
        depart_place: '사무실',
        depart_at: '2026-12-19T14:00:00+09:00',
        depart_final_km: 10000,
        depart_photo: depPhoto,
      }),
    });
    assert.equal(startPersonal.status, 201);

    const arrivePersonal = await apiJson(`/api/trips/${startPersonal.body.id}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '인천 공항',
        arrive_at: '2026-12-19T15:00:00+09:00',
        arrive_final_km: 10050,
        arrive_photo: arrPhoto,
        waypoint: '광명역',
        work_doc_no: 'DOC-2026-001',
        trip_type: '출장',
        company: '인스케이프 협력사',
        toll: 6600,
        parking: 4000,
      }),
    });
    assert.equal(arrivePersonal.status, 200);
    assert.equal(arrivePersonal.body.distance_km, 50);
    assert.equal(arrivePersonal.body.waypoint, '광명역');
    assert.equal(arrivePersonal.body.work_doc_no, 'DOC-2026-001');
    assert.equal(arrivePersonal.body.trip_type, '출장');
    assert.equal(arrivePersonal.body.company, '인스케이프 협력사');
    assert.equal(arrivePersonal.body.toll, 6600);
    assert.equal(arrivePersonal.body.parking, 4000);
  });

  it('tripFlags detects big_jump, duplicate_photo, and zero_distance', async () => {
    const reusedPhoto = makeFakePhoto('reused-photo-hash', {
      ai_km: 10050,
      ai_confidence: 0.95,
      odo_status: '미확인',
      uploaded_at: '2026-12-19T16:00:00+09:00',
    });
    const bigArrivePhoto = makeFakePhoto('big-jump-arr', {
      ai_km: 10500,
      ai_confidence: 0.95,
      odo_status: '미확인',
      uploaded_at: '2026-12-19T18:00:00+09:00',
    });

    // Trip A: big_jump (450 km > 300 km)
    const startA = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 2,
        project_id: 1,
        depart_place: '인천 공항',
        depart_at: '2026-12-19T16:00:00+09:00',
        depart_final_km: 10050,
        depart_photo: reusedPhoto,
      }),
    });
    assert.equal(startA.status, 201);

    const arriveA = await apiJson(`/api/trips/${startA.body.id}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '부산 지사',
        arrive_at: '2026-12-19T18:00:00+09:00',
        arrive_final_km: 10500,
        arrive_photo: bigArrivePhoto,
      }),
    });
    assert.equal(arriveA.status, 200);
    assert.equal(arriveA.body.distance_km, 450);
    assert.ok(arriveA.body.flags.some((f) => f.code === 'big_jump'));

    // Trip B: reuses reusedPhoto (duplicate_photo) and ends at same km (zero_distance)
    const zeroArrivePhoto = makeFakePhoto('zero-dist-arr', {
      ai_km: 10500,
      ai_confidence: 0.95,
      odo_status: '미확인',
      uploaded_at: '2026-12-19T19:00:00+09:00',
    });
    const startB = await apiJson('/api/trips', {
      method: 'POST',
      body: JSON.stringify({
        user_id: 1,
        vehicle_id: 2,
        project_id: 1,
        depart_place: '부산 지사',
        depart_at: '2026-12-19T18:30:00+09:00',
        depart_final_km: 10500,
        depart_photo: reusedPhoto,
      }),
    });
    assert.equal(startB.status, 201);

    const arriveB = await apiJson(`/api/trips/${startB.body.id}/arrive`, {
      method: 'PUT',
      body: JSON.stringify({
        destination: '부산 지사 주차장',
        arrive_at: '2026-12-19T19:00:00+09:00',
        arrive_final_km: 10500,
        arrive_photo: zeroArrivePhoto,
      }),
    });
    assert.equal(arriveB.status, 200);
    assert.equal(arriveB.body.distance_km, 0);
    const codesB = arriveB.body.flags.map((f) => f.code);
    assert.ok(codesB.includes('duplicate_photo'), `expected duplicate_photo in ${JSON.stringify(codesB)}`);
    assert.ok(codesB.includes('zero_distance'), `expected zero_distance in ${JSON.stringify(codesB)}`);
  });
});
