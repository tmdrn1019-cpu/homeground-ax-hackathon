import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import express from 'express';

process.env.DB_PATH = ':memory:';

const { db, get, run } = await import('../server/db.js');
const { default: adminRouter } = await import('../server/routes/admin.js');
const { default: employeeRouter } = await import('../server/routes/employee.js');

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use('/api/employee', employeeRouter);
  app.use((err, _req, res, _next) => {
    const status = err?.status || 500;
    res.status(status).json({ error: err?.message || '서버 오류가 발생했습니다.' });
  });
  return app;
}

function insertTrip(overrides = {}) {
  const defaults = {
    user_id: 1,
    vehicle_id: 1,
    project_id: 1,
    depart_at: '2026-12-19T00:00:00Z', // 2026-12-19 09:00 KST
    arrive_at: '2026-12-19T02:00:00Z', // 2026-12-19 11:00 KST
    depart_place: '사무실',
    waypoint: null,
    destination: '오창공장',
    work_doc_no: null,
    depart_photo_path: '/uploads/1111111111111111.jpg',
    depart_photo_hash: null,
    depart_photo_taken_at: null,
    depart_uploaded_at: '2026-12-19T00:01:00Z',
    depart_ai_km: 25000,
    depart_ai_confidence: 0.95,
    depart_final_km: 25000,
    depart_odo_status: '미확인',
    arrive_photo_path: '/uploads/2222222222222222.jpg',
    arrive_photo_hash: null,
    arrive_photo_taken_at: null,
    arrive_uploaded_at: '2026-12-19T02:01:00Z',
    arrive_ai_km: 25100,
    arrive_ai_confidence: 0.95,
    arrive_final_km: 25100,
    arrive_odo_status: '미확인',
    distance_km: 100,
    trip_type: null,
    company: null,
    account: null,
    toll: 0,
    parking: 0,
    per_diem: 0,
    holiday: 0,
    etc_amount: 0,
    memo: null,
    admin_status: '미확인',
  };

  const t = { ...defaults, ...overrides };
  const info = run(
    `INSERT INTO trips (
       user_id, vehicle_id, project_id,
       depart_at, arrive_at, depart_place, waypoint, destination, work_doc_no,
       depart_photo_path, depart_photo_hash, depart_photo_taken_at, depart_uploaded_at,
       depart_ai_km, depart_ai_confidence, depart_final_km, depart_odo_status,
       arrive_photo_path, arrive_photo_hash, arrive_photo_taken_at, arrive_uploaded_at,
       arrive_ai_km, arrive_ai_confidence, arrive_final_km, arrive_odo_status,
       distance_km, trip_type, company, account,
       toll, parking, per_diem, holiday, etc_amount, memo, admin_status
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     )`,
    t.user_id, t.vehicle_id, t.project_id,
    t.depart_at, t.arrive_at, t.depart_place, t.waypoint, t.destination, t.work_doc_no,
    t.depart_photo_path, t.depart_photo_hash, t.depart_photo_taken_at, t.depart_uploaded_at,
    t.depart_ai_km, t.depart_ai_confidence, t.depart_final_km, t.depart_odo_status,
    t.arrive_photo_path, t.arrive_photo_hash, t.arrive_photo_taken_at, t.arrive_uploaded_at,
    t.arrive_ai_km, t.arrive_ai_confidence, t.arrive_final_km, t.arrive_odo_status,
    t.distance_km, t.trip_type, t.company, t.account,
    t.toll, t.parking, t.per_diem, t.holiday, t.etc_amount, t.memo, t.admin_status,
  );
  return Number(info.lastInsertRowid);
}

describe('T4 admin & employee server API', () => {
  let server;
  let baseUrl;
  let personalVehicleId;
  let otherPersonalVehicleId;
  let cleanTripId;
  let flaggedTripId;
  let unarrivedTripId;
  let personalTripId;
  let otherUserPersonalTripId;

  before(async () => {
    const app = createTestApp();
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Seed personal vehicles for users 1 and 2
    personalVehicleId = Number(
      run(
        "INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES ('12가3456', '아반떼', 'personal', 1)",
      ).lastInsertRowid,
    );
    otherPersonalVehicleId = Number(
      run(
        "INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES ('34나5678', '쏘나타', 'personal', 2)",
      ).lastInsertRowid,
    );

    // 1. Clean corporate trip on 2026-12-18 16:00Z (= 2026-12-19 01:00 KST)
    cleanTripId = insertTrip({
      user_id: 1,
      vehicle_id: 1,
      depart_at: '2026-12-18T16:00:00Z', // 2026-12-19 KST!
      arrive_at: '2026-12-18T18:00:00Z',
      depart_ai_km: 25000,
      depart_final_km: 25000,
      arrive_ai_km: 25086,
      arrive_final_km: 25086,
      distance_km: 86,
      destination: '용인시청',
    });

    // 2. Flagged corporate trip on 2026-12-15 (older than cleanTripId, but flagged via ai_changed)
    flaggedTripId = insertTrip({
      user_id: 2,
      vehicle_id: 1,
      depart_at: '2026-12-15T01:00:00Z',
      arrive_at: '2026-12-15T03:00:00Z',
      depart_ai_km: 24800,
      depart_final_km: 24900, // ai_changed!
      arrive_ai_km: 25000,
      arrive_final_km: 25000,
      distance_km: 100,
      destination: '천안공장',
    });

    // Add fuel log to flagged trip
    run(
      "INSERT INTO fuel_logs (trip_id, liters, amount, card, receipt_path) VALUES (?, 45.2, 80000, '법인', '/uploads/receipt1.jpg')",
      flaggedTripId,
    );

    // 3. Unarrived corporate trip
    unarrivedTripId = insertTrip({
      user_id: 1,
      vehicle_id: 1,
      depart_at: '2026-12-20T01:00:00Z',
      arrive_at: null,
      depart_ai_km: 25086,
      depart_final_km: 25086,
      arrive_photo_path: null,
      arrive_uploaded_at: null,
      arrive_ai_km: null,
      arrive_ai_confidence: null,
      arrive_final_km: null,
      distance_km: null,
      destination: '판교',
    });

    // 4. Personal trip for user 1 in 2026-12
    personalTripId = insertTrip({
      user_id: 1,
      vehicle_id: personalVehicleId,
      depart_at: '2026-12-19T01:00:00Z',
      arrive_at: '2026-12-19T04:00:00Z',
      depart_place: '사무실',
      waypoint: '용인',
      destination: '오창',
      work_doc_no: 'DOC-2026-101',
      depart_photo_taken_at: null, // 미확인 test
      depart_ai_km: 25086,
      depart_final_km: 25086,
      arrive_ai_km: 25214,
      arrive_final_km: 25214,
      distance_km: 128,
      trip_type: '외근',
      company: '(주)엘지에너지솔루션',
      toll: 3000,
      parking: 2000,
    });

    // 5. Personal trip for user 2 in 2026-12
    otherUserPersonalTripId = insertTrip({
      user_id: 2,
      vehicle_id: otherPersonalVehicleId,
      depart_at: '2026-12-19T02:00:00Z',
      arrive_at: '2026-12-19T03:00:00Z',
      depart_ai_km: 10000,
      depart_final_km: 10000,
      arrive_ai_km: 10050,
      arrive_final_km: 10050,
      distance_km: 50,
      destination: '아산',
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('GET /api/admin/summary returns unconfirmed, flagged, and today counts', async () => {
    const res = await fetch(`${baseUrl}/api/admin/summary`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.unconfirmed_count, 5);
    assert.ok(body.flagged_count >= 1);
    assert.equal(typeof body.today_count, 'number');
  });

  it('GET /api/admin/trips filters by kind, vehicle, user, KST date range and sorts flagged first', async () => {
    // All trips: flagged trips must appear before unflagged trips
    const allRes = await fetch(`${baseUrl}/api/admin/trips`);
    assert.equal(allRes.status, 200);
    const allTrips = await allRes.json();
    assert.equal(allTrips.length, 5);

    let seenUnflagged = false;
    for (const trip of allTrips) {
      if (trip.flags.length === 0) {
        seenUnflagged = true;
      } else {
        assert.equal(seenUnflagged, false, 'flagged trip appeared after unflagged trip');
      }
    }
    // flaggedTripId (2026-12-15) must come before cleanTripId (2026-12-19) even though it is older
    const flaggedIdx = allTrips.findIndex((t) => t.id === flaggedTripId);
    const cleanIdx = allTrips.findIndex((t) => t.id === cleanTripId);
    assert.ok(flaggedIdx < cleanIdx, 'flagged trip should precede newer unflagged trip');

    // Filter by kind=personal
    const personalRes = await fetch(`${baseUrl}/api/admin/trips?kind=personal`);
    const personalTrips = await personalRes.json();
    assert.equal(personalTrips.length, 2);
    assert.ok(personalTrips.every((t) => t.vehicle_kind === 'personal'));

    // Filter by vehicle_id and user_id
    const filteredRes = await fetch(`${baseUrl}/api/admin/trips?vehicle_id=1&user_id=2`);
    const filteredTrips = await filteredRes.json();
    assert.equal(filteredTrips.length, 1);
    assert.equal(filteredTrips[0].id, flaggedTripId);

    // Filter by KST date: cleanTripId is 2026-12-18T16:00:00Z = 2026-12-19 01:00 KST!
    const kstRes = await fetch(`${baseUrl}/api/admin/trips?from=2026-12-19&to=2026-12-19&kind=corporate`);
    const kstTrips = await kstRes.json();
    assert.equal(kstTrips.length, 1);
    assert.equal(kstTrips[0].id, cleanTripId);
  });

  it('GET /api/admin/trips/:id returns photos, photo_taken_at null, work_doc_no, and fuel_logs', async () => {
    const res1 = await fetch(`${baseUrl}/api/admin/trips/${flaggedTripId}`);
    assert.equal(res1.status, 200);
    const detail1 = await res1.json();
    assert.equal(detail1.depart_photo_path, '/uploads/1111111111111111.jpg');
    assert.equal(detail1.arrive_photo_path, '/uploads/2222222222222222.jpg');
    assert.equal(detail1.fuel_logs.length, 1);
    assert.equal(detail1.fuel_logs[0].receipt_path, '/uploads/receipt1.jpg');
    assert.ok(detail1.flags.some((f) => f.code === 'ai_changed'));

    const res2 = await fetch(`${baseUrl}/api/admin/trips/${personalTripId}`);
    assert.equal(res2.status, 200);
    const detail2 = await res2.json();
    assert.equal(detail2.depart_photo_taken_at, null);
    assert.equal(detail2.depart_uploaded_at, '2026-12-19T00:01:00Z');
    assert.equal(detail2.work_doc_no, 'DOC-2026-101');
    assert.equal(detail2.waypoint, '용인');
  });

  it('PUT /api/admin/trips/:id recalculates distance, rejects inversions/zeros, and preserves ai_km', async () => {
    // Distance inversion -> 400
    const badKmRes = await fetch(`${baseUrl}/api/admin/trips/${flaggedTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ depart_final_km: 26000, arrive_final_km: 25500 }),
    });
    assert.equal(badKmRes.status, 400);

    // Time inversion -> 400
    const badTimeRes = await fetch(`${baseUrl}/api/admin/trips/${flaggedTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        depart_at: '2026-12-15T05:00:00Z',
        arrive_at: '2026-12-15T04:00:00Z',
      }),
    });
    assert.equal(badTimeRes.status, 400);

    // Zero or empty km -> 400
    const zeroKmRes = await fetch(`${baseUrl}/api/admin/trips/${flaggedTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ depart_final_km: 0 }),
    });
    assert.equal(zeroKmRes.status, 400);

    const emptyDestRes = await fetch(`${baseUrl}/api/admin/trips/${flaggedTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ destination: '   ' }),
    });
    assert.equal(emptyDestRes.status, 400);

    // Valid edit: recalculate distance_km, keep depart_ai_km/arrive_ai_km unchanged
    const okRes = await fetch(`${baseUrl}/api/admin/trips/${flaggedTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        depart_final_km: 24850,
        arrive_final_km: 25000,
        destination: '천안 제2공장',
        memo: '관리자 보정',
        depart_ai_km: 99999, // ignored!
      }),
    });
    assert.equal(okRes.status, 200);
    const updated = await okRes.json();
    assert.equal(updated.distance_km, 150);
    assert.equal(updated.destination, '천안 제2공장');
    assert.equal(updated.memo, '관리자 보정');
    assert.equal(updated.depart_ai_km, 24800, 'depart_ai_km must never change');
    assert.equal(updated.arrive_ai_km, 25000, 'arrive_ai_km must never change');
  });

  it('POST /api/admin/trips/:id/confirm confirms arrived trip and rejects unarrived with 409', async () => {
    const unarrivedRes = await fetch(`${baseUrl}/api/admin/trips/${unarrivedTripId}/confirm`, {
      method: 'POST',
    });
    assert.equal(unarrivedRes.status, 409);

    const okRes = await fetch(`${baseUrl}/api/admin/trips/${flaggedTripId}/confirm`, {
      method: 'POST',
    });
    assert.equal(okRes.status, 200);
    const confirmed = await okRes.json();
    assert.equal(confirmed.admin_status, '확인');
    assert.equal(confirmed.depart_odo_status, '확인');
    assert.equal(confirmed.arrive_odo_status, '확인');
  });

  it('POST /api/admin/trips/confirm-bulk confirms only unflagged arrived trips and skips flagged ones', async () => {
    // Create a brand new flagged trip (low confidence)
    const lowConfTripId = insertTrip({
      user_id: 1,
      vehicle_id: personalVehicleId,
      depart_at: '2026-12-19T05:00:00Z',
      arrive_at: '2026-12-19T06:00:00Z',
      depart_ai_km: 25214,
      depart_ai_confidence: 0.4,
      depart_final_km: 25214,
      depart_odo_status: '확인 필요',
      arrive_ai_km: 25250,
      arrive_final_km: 25250,
      distance_km: 36,
      destination: '수원',
    });

    const res = await fetch(`${baseUrl}/api/admin/trips/confirm-bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: [cleanTripId, lowConfTripId, unarrivedTripId, 99999],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.confirmed, [cleanTripId]);
    assert.equal(body.skipped.length, 3);
    assert.ok(body.skipped.some((s) => s.id === lowConfTripId && s.reason.includes('AI')));
    assert.ok(body.skipped.some((s) => s.id === unarrivedTripId));
    assert.ok(body.skipped.some((s) => s.id === 99999));

    const cleanRow = get('SELECT admin_status, depart_odo_status, arrive_odo_status FROM trips WHERE id = ?', cleanTripId);
    assert.equal(cleanRow.admin_status, '확인');
    assert.equal(cleanRow.depart_odo_status, '확인');
    assert.equal(cleanRow.arrive_odo_status, '확인');

    const lowConfRow = get('SELECT admin_status FROM trips WHERE id = ?', lowConfTripId);
    assert.equal(lowConfRow.admin_status, '미확인');
  });

  it('Vehicle CRUD: lists all, strips spaces, blocks duplicate 409 and deletion with trips/reservations 409', async () => {
    const listRes = await fetch(`${baseUrl}/api/admin/vehicles`);
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.ok(list.some((v) => v.kind === 'corporate'));
    assert.ok(list.some((v) => v.kind === 'personal'));

    // Empty plate -> 400
    const badRes = await fetch(`${baseUrl}/api/admin/vehicles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plate: '   ', model: '쏘렌토' }),
    });
    assert.equal(badRes.status, 400);

    // Create corporate vehicle with spaces in plate
    const createRes = await fetch(`${baseUrl}/api/admin/vehicles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plate: ' 223 하 4567 ', model: '쏘렌토' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.plate, '223하4567');
    assert.equal(created.kind, 'corporate');

    // Duplicate plate -> 409
    const dupRes = await fetch(`${baseUrl}/api/admin/vehicles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plate: '223하 4567', model: '카니발' }),
    });
    assert.equal(dupRes.status, 409);

    // Update vehicle
    const putRes = await fetch(`${baseUrl}/api/admin/vehicles/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plate: '223 하 9999', model: '그랜저' }),
    });
    assert.equal(putRes.status, 200);
    const updated = await putRes.json();
    assert.equal(updated.plate, '223하9999');
    assert.equal(updated.model, '그랜저');

    // Deleting vehicle with trips -> 409
    const delWithTrips = await fetch(`${baseUrl}/api/admin/vehicles/1`, { method: 'DELETE' });
    assert.equal(delWithTrips.status, 409);
    const delWithTripsBody = await delWithTrips.json();
    assert.ok(delWithTripsBody.error.includes('운행 기록이 있는 차량은 삭제할 수 없습니다'));

    // Add active reservation to created vehicle -> delete blocked with 409
    const resvId = Number(
      run(
        `INSERT INTO reservations (vehicle_id, user_id, start_at, end_at, status)
         VALUES (?, 1, '2026-12-21T01:00:00Z', '2026-12-21T03:00:00Z', 'active')`,
        created.id,
      ).lastInsertRowid,
    );
    const delWithResv = await fetch(`${baseUrl}/api/admin/vehicles/${created.id}`, { method: 'DELETE' });
    assert.equal(delWithResv.status, 409);

    // Cancel reservation -> delete succeeds
    run("UPDATE reservations SET status = 'cancelled' WHERE id = ?", resvId);
    const delOk = await fetch(`${baseUrl}/api/admin/vehicles/${created.id}`, { method: 'DELETE' });
    assert.equal(delOk.status, 200);
  });

  it('Settings GET/PUT updates fuel_rate_per_km and rejects invalid values', async () => {
    const getRes = await fetch(`${baseUrl}/api/admin/settings`);
    assert.equal(getRes.status, 200);
    assert.deepEqual(await getRes.json(), { fuel_rate_per_km: 190 });

    const badZero = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fuel_rate_per_km: 0 }),
    });
    assert.equal(badZero.status, 400);

    const badFloat = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fuel_rate_per_km: 190.5 }),
    });
    assert.equal(badFloat.status, 400);

    const okPut = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fuel_rate_per_km: 200 }),
    });
    assert.equal(okPut.status, 200);
    assert.deepEqual(await okPut.json(), { fuel_rate_per_km: 200 });

    // Restore 190 for subsequent employee test assertions
    await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fuel_rate_per_km: 190 }),
    });
  });

  it('Employee API returns personal trips with fuel calculations and enforces ownership 403', async () => {
    const getRes = await fetch(`${baseUrl}/api/employee/trips?actor_id=1&month=2026-12`);
    assert.equal(getRes.status, 200);
    const data = await getRes.json();
    assert.equal(data.fuel_rate_per_km, 190);
    assert.ok(data.trips.length >= 1);
    const pTrip = data.trips.find((t) => t.id === personalTripId);
    assert.ok(pTrip);
    assert.equal(pTrip.fuel_amount, 128 * 190);
    assert.equal(pTrip.row_total, 128 * 190 + 3000 + 2000);

    // Editing another user's trip -> 403
    const otherRes = await fetch(`${baseUrl}/api/employee/trips/${otherUserPersonalTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_id: 1, toll: 1000 }),
    });
    assert.equal(otherRes.status, 403);

    // Editing a corporate vehicle trip -> 403
    const corpRes = await fetch(`${baseUrl}/api/employee/trips/${cleanTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_id: 1, toll: 1000 }),
    });
    assert.equal(corpRes.status, 403);

    // Negative amount -> 400
    const negRes = await fetch(`${baseUrl}/api/employee/trips/${personalTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_id: 1, toll: -100 }),
    });
    assert.equal(negRes.status, 400);

    // Invalid account -> 400
    const badAccountRes = await fetch(`${baseUrl}/api/employee/trips/${personalTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_id: 1, account: '존재하지않는계정' }),
    });
    assert.equal(badAccountRes.status, 400);

    // Valid employee update (normalizes trip_type and allows custom company)
    const okRes = await fetch(`${baseUrl}/api/employee/trips/${personalTripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor_id: 1,
        account: '여비교통비',
        trip_type: '외근',
        company: '신규협력사(주)',
        waypoint: '수원',
        toll: 3000,
        parking: 0,
        per_diem: 10000,
        holiday: 0,
        etc_amount: 500,
        memo: '현장 점검',
        work_doc_no: 'DOC-2026-202',
      }),
    });
    assert.equal(okRes.status, 200);
    const updated = await okRes.json();
    assert.equal(updated.trip_type, '외    근');
    assert.equal(updated.company, '신규협력사(주)');
    assert.equal(updated.per_diem, 10000);
    assert.equal(updated.row_total, 128 * 190 + 3000 + 10000 + 500);
    assert.equal(updated.work_doc_no, 'DOC-2026-202');
  });
});
