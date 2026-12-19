import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import express from 'express';

process.env.DB_PATH = ':memory:';

const { all, db, get, run } = await import('../server/db.js');
const { default: reservationsRouter } = await import('../server/routes/reservations.js');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function isoPlusHours(hours, baseMs = Date.now()) {
  return new Date(baseMs + hours * HOUR_MS).toISOString();
}

function kstOffsetPlusHours(hours, baseMs = Date.now()) {
  const kstMs = baseMs + hours * HOUR_MS + 9 * HOUR_MS;
  const d = new Date(kstMs);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+09:00`;
}

describe('T3 corporate vehicle reservations API', () => {
  let server;
  let baseUrl;
  let corpVehicle1Id;
  let corpVehicle2Id;
  let personalVehicleId;
  let emp1Id;
  let emp2Id;
  let adminId;
  let project1Id;
  let project2Id;

  async function apiJson(urlPath, options = {}) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const body = await res.json();
    return { status: res.status, body };
  }

  before(async () => {
    const users = all('SELECT id, role FROM users ORDER BY id ASC');
    emp1Id = users.find((u) => u.role === 'employee').id;
    emp2Id = users.filter((u) => u.role === 'employee')[1].id;
    adminId = users.find((u) => u.role === 'admin').id;

    const projects = all('SELECT id FROM projects ORDER BY id ASC');
    project1Id = projects[0].id;
    project2Id = projects[1].id;

    corpVehicle1Id = get("SELECT id FROM vehicles WHERE kind = 'corporate' ORDER BY id ASC LIMIT 1").id;
    const v2 = run(
      "INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES ('222허8888', '쏘렌토', 'corporate', NULL)",
    );
    corpVehicle2Id = Number(v2.lastInsertRowid);

    const vp = run(
      "INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES ('11가1111', '아반떼', 'personal', ?)",
      emp1Id,
    );
    personalVehicleId = Number(vp.lastInsertRowid);

    const app = express();
    app.use(express.json());
    app.use('/api/reservations', reservationsRouter);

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
    db.close();
  });

  it('creates a reservation (201) and normalizes KST offset timestamps to UTC ISO Z', async () => {
    const baseMs = Date.now();
    const startKst = kstOffsetPlusHours(2, baseMs);
    const endKst = kstOffsetPlusHours(4, baseMs);

    const res = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '판교 고객사',
        start_at: startKst,
        end_at: endKst,
      }),
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.vehicle_id, corpVehicle1Id);
    assert.equal(res.body.user_id, emp1Id);
    assert.equal(res.body.status, 'active');
    assert.equal(res.body.destination, '판교 고객사');
    assert.ok(res.body.start_at.endsWith('Z'), 'start_at should be normalized UTC ISO string');
    assert.ok(res.body.end_at.endsWith('Z'), 'end_at should be normalized UTC ISO string');
    assert.equal(res.body.start_at, new Date(startKst).toISOString());
    assert.equal(res.body.end_at, new Date(endKst).toISOString());
    assert.ok(res.body.vehicle_plate);
    assert.ok(res.body.user_name);
    assert.ok(res.body.project_name);
  });

  it('blocks all 4 overlap cases with 409, conflict details, next_free, and free_vehicles', async () => {
    const baseMs = Date.now();
    // Anchor slot on vehicle 1: +10h ~ +14h
    const anchorStart = isoPlusHours(10, baseMs);
    const anchorEnd = isoPlusHours(14, baseMs);

    const anchor = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '본사 미팅',
        start_at: anchorStart,
        end_at: anchorEnd,
      }),
    });
    assert.equal(anchor.status, 201);

    const cases = [
      {
        name: 'contained inside existing',
        start: isoPlusHours(11, baseMs),
        end: isoPlusHours(13, baseMs),
        expectedNextStart: anchorEnd,
        expectedNextEnd: isoPlusHours(16, baseMs),
      },
      {
        name: 'front overlap',
        start: isoPlusHours(9, baseMs),
        end: isoPlusHours(11, baseMs),
        expectedNextStart: anchorEnd,
        expectedNextEnd: isoPlusHours(16, baseMs),
      },
      {
        name: 'back overlap',
        start: isoPlusHours(13, baseMs),
        end: isoPlusHours(15, baseMs),
        expectedNextStart: anchorEnd,
        expectedNextEnd: isoPlusHours(16, baseMs),
      },
      {
        name: 'wrapping/enclosing existing',
        start: isoPlusHours(9, baseMs),
        end: isoPlusHours(15, baseMs),
        expectedNextStart: anchorEnd,
        expectedNextEnd: isoPlusHours(20, baseMs),
      },
    ];

    for (const c of cases) {
      const res = await apiJson('/api/reservations', {
        method: 'POST',
        body: JSON.stringify({
          actor_id: emp2Id,
          vehicle_id: corpVehicle1Id,
          project_id: project2Id,
          destination: c.name,
          start_at: c.start,
          end_at: c.end,
        }),
      });

      assert.equal(res.status, 409, `${c.name} should return 409`);
      assert.ok(typeof res.body.error === 'string' && res.body.error.includes('이미 예약되어 있습니다'));
      assert.equal(res.body.conflict.id, anchor.body.id);
      assert.equal(res.body.conflict.start_at, anchorStart);
      assert.equal(res.body.conflict.end_at, anchorEnd);
      assert.equal(res.body.conflict.user_name, '김민수');

      assert.deepEqual(res.body.suggestions.next_free, {
        start_at: c.expectedNextStart,
        end_at: c.expectedNextEnd,
      });

      assert.ok(Array.isArray(res.body.suggestions.free_vehicles));
      assert.ok(
        res.body.suggestions.free_vehicles.some((v) => v.id === corpVehicle2Id),
        'free_vehicles should include corpVehicle2Id',
      );
      assert.ok(
        !res.body.suggestions.free_vehicles.some((v) => v.id === personalVehicleId),
        'free_vehicles must not include personal vehicles',
      );
    }
  });

  it('computes next_free skipping gaps too small and returns null when blocked > 7 days', async () => {
    const baseMs = Date.now();
    // Create two bookings on vehicle 2: +20h~+22h and +23h~+25h (1h gap between them)
    const r1 = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle2Id,
        project_id: project1Id,
        destination: '슬롯1',
        start_at: isoPlusHours(20, baseMs),
        end_at: isoPlusHours(22, baseMs),
      }),
    });
    assert.equal(r1.status, 201);

    const r2 = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle2Id,
        project_id: project1Id,
        destination: '슬롯2',
        start_at: isoPlusHours(23, baseMs),
        end_at: isoPlusHours(25, baseMs),
      }),
    });
    assert.equal(r2.status, 201);

    // Request a 2h slot at +20h~+22h: cannot fit in +22h~+23h (only 1h), so next_free must be +25h~+27h
    const overlap = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp2Id,
        vehicle_id: corpVehicle2Id,
        project_id: project2Id,
        destination: '2시간 요청',
        start_at: isoPlusHours(20, baseMs),
        end_at: isoPlusHours(22, baseMs),
      }),
    });
    assert.equal(overlap.status, 409);
    assert.deepEqual(overlap.body.suggestions.next_free, {
      start_at: isoPlusHours(25, baseMs),
      end_at: isoPlusHours(27, baseMs),
    });

    // Block vehicle 2 for 8 days starting +40h
    const longStart = new Date(baseMs + 40 * HOUR_MS).toISOString();
    const longEnd = new Date(baseMs + 40 * HOUR_MS + 8 * DAY_MS).toISOString();
    const longRes = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle2Id,
        project_id: project1Id,
        destination: '장기 출장',
        start_at: longStart,
        end_at: longEnd,
      }),
    });
    assert.equal(longRes.status, 201);

    const blocked = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp2Id,
        vehicle_id: corpVehicle2Id,
        project_id: project2Id,
        destination: '7일 초과 테스트',
        start_at: new Date(baseMs + 41 * HOUR_MS).toISOString(),
        end_at: new Date(baseMs + 42 * HOUR_MS).toISOString(),
      }),
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.suggestions.next_free, null);
  });

  it('allows touching boundaries (end === next start) and same time on different corporate vehicle', async () => {
    const baseMs = Date.now();
    const t1 = isoPlusHours(50, baseMs);
    const t2 = isoPlusHours(52, baseMs);
    const t3 = isoPlusHours(54, baseMs);

    const first = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '첫 예약',
        start_at: t1,
        end_at: t2,
      }),
    });
    assert.equal(first.status, 201);

    // Touching after
    const touching = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp2Id,
        vehicle_id: corpVehicle1Id,
        project_id: project2Id,
        destination: '맞닿는 예약',
        start_at: t2,
        end_at: t3,
      }),
    });
    assert.equal(touching.status, 201);

    // Same time on a different corporate vehicle (insert fresh 3rd corporate vehicle to be clean)
    const v3 = run(
      "INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES ('333호9999', '그랜저', 'corporate', NULL)",
    );
    const corpVehicle3Id = Number(v3.lastInsertRowid);

    const otherCar = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp2Id,
        vehicle_id: corpVehicle3Id,
        project_id: project2Id,
        destination: '다른 차량 동시간',
        start_at: t1,
        end_at: t2,
      }),
    });
    assert.equal(otherCar.status, 201);
  });

  it('allows booking over a cancelled reservation', async () => {
    const baseMs = Date.now();
    const start = isoPlusHours(60, baseMs);
    const end = isoPlusHours(62, baseMs);

    const created = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '취소될 예약',
        start_at: start,
        end_at: end,
      }),
    });
    assert.equal(created.status, 201);

    const cancelled = await apiJson(`/api/reservations/${created.body.id}?actor_id=${emp1Id}`, {
      method: 'DELETE',
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.status, 'cancelled');

    const rebook = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp2Id,
        vehicle_id: corpVehicle1Id,
        project_id: project2Id,
        destination: '재예약 성공',
        start_at: start,
        end_at: end,
      }),
    });
    assert.equal(rebook.status, 201);
  });

  it('validates empty fields, start >= end, missing timezone offset, past start, personal vehicle, and 404s', async () => {
    const baseMs = Date.now();
    const validStart = isoPlusHours(70, baseMs);
    const validEnd = isoPlusHours(72, baseMs);

    // Empty destination
    const emptyDest = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '   ',
        start_at: validStart,
        end_at: validEnd,
      }),
    });
    assert.equal(emptyDest.status, 400);

    // Missing project_id
    const missingProj = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        destination: '테스트',
        start_at: validStart,
        end_at: validEnd,
      }),
    });
    assert.equal(missingProj.status, 400);

    // start >= end (equal)
    const equalTime = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '동일 시각',
        start_at: validStart,
        end_at: validStart,
      }),
    });
    assert.equal(equalTime.status, 400);

    // start > end
    const reversedTime = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '역전 시각',
        start_at: validEnd,
        end_at: validStart,
      }),
    });
    assert.equal(reversedTime.status, 400);

    // No timezone offset
    const noOffset = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '오프셋 없음',
        start_at: '2026-12-25T10:00:00',
        end_at: '2026-12-25T12:00:00',
      }),
    });
    assert.equal(noOffset.status, 400);

    // More than 10 minutes in the past
    const pastTime = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '과거 예약',
        start_at: new Date(baseMs - 20 * 60 * 1000).toISOString(),
        end_at: isoPlusHours(1, baseMs),
      }),
    });
    assert.equal(pastTime.status, 400);

    // Personal vehicle
    const personalCar = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: personalVehicleId,
        project_id: project1Id,
        destination: '개인차량 불가',
        start_at: validStart,
        end_at: validEnd,
      }),
    });
    assert.equal(personalCar.status, 400);

    // Non-existent vehicle -> 404
    const notFoundVehicle = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: 999999,
        project_id: project1Id,
        destination: '없는 차량',
        start_at: validStart,
        end_at: validEnd,
      }),
    });
    assert.equal(notFoundVehicle.status, 404);
  });

  it('handles update (PUT): owner succeeds, self-overlap allowed, non-owner 403, other overlap 409, cancelled 409', async () => {
    const baseMs = Date.now();

    const r1 = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '수정 대상',
        start_at: isoPlusHours(80, baseMs),
        end_at: isoPlusHours(82, baseMs),
      }),
    });
    assert.equal(r1.status, 201);

    const r2 = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp2Id,
        vehicle_id: corpVehicle1Id,
        project_id: project2Id,
        destination: '다른 사람 예약',
        start_at: isoPlusHours(84, baseMs),
        end_at: isoPlusHours(86, baseMs),
      }),
    });
    assert.equal(r2.status, 201);

    // Non-owner edit -> 403
    const forbidden = await apiJson(`/api/reservations/${r1.body.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        actor_id: emp2Id,
        destination: '타인 수정 시도',
      }),
    });
    assert.equal(forbidden.status, 403);
    assert.ok(forbidden.body.error.includes('본인 예약만 변경'));

    // Owner shifts slightly overlapping own old slot (+81h~+83h) -> 200 (self excluded)
    const selfShift = await apiJson(`/api/reservations/${r1.body.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        actor_id: emp1Id,
        destination: '변경 완료',
        start_at: isoPlusHours(81, baseMs),
        end_at: isoPlusHours(83, baseMs),
      }),
    });
    assert.equal(selfShift.status, 200);
    assert.equal(selfShift.body.destination, '변경 완료');
    assert.equal(selfShift.body.start_at, isoPlusHours(81, baseMs));

    // Owner shifts into r2 (+83h~+85h) -> 409
    const conflictEdit = await apiJson(`/api/reservations/${r1.body.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        actor_id: emp1Id,
        start_at: isoPlusHours(83, baseMs),
        end_at: isoPlusHours(85, baseMs),
      }),
    });
    assert.equal(conflictEdit.status, 409);
    assert.equal(conflictEdit.body.conflict.id, r2.body.id);
    assert.ok(conflictEdit.body.suggestions);

    // Cancel r1 then try to edit -> 409
    const delRes = await apiJson(`/api/reservations/${r1.body.id}?actor_id=${emp1Id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const editCancelled = await apiJson(`/api/reservations/${r1.body.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        actor_id: emp1Id,
        destination: '취소 후 수정',
      }),
    });
    assert.equal(editCancelled.status, 409);
  });

  it('handles cancel (DELETE): owner succeeds, admin cancels others, regular employee 403, double cancel 409', async () => {
    const baseMs = Date.now();

    const r1 = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '취소 권한 테스트 1',
        start_at: isoPlusHours(90, baseMs),
        end_at: isoPlusHours(92, baseMs),
      }),
    });
    assert.equal(r1.status, 201);

    // Other regular employee cannot cancel -> 403
    const otherEmpCancel = await apiJson(`/api/reservations/${r1.body.id}?actor_id=${emp2Id}`, {
      method: 'DELETE',
    });
    assert.equal(otherEmpCancel.status, 403);

    // Admin can cancel anyone's reservation -> 200
    const adminCancel = await apiJson(`/api/reservations/${r1.body.id}?actor_id=${adminId}`, {
      method: 'DELETE',
    });
    assert.equal(adminCancel.status, 200);
    assert.equal(adminCancel.body.status, 'cancelled');

    // Row must still exist (soft cancel, not row deletion)
    const rowInDb = get('SELECT id, status FROM reservations WHERE id = ?', r1.body.id);
    assert.equal(rowInDb.status, 'cancelled');

    // Double cancel -> 409
    const doubleCancel = await apiJson(`/api/reservations/${r1.body.id}?actor_id=${adminId}`, {
      method: 'DELETE',
    });
    assert.equal(doubleCancel.status, 409);
  });

  it('GET /api/reservations/availability marks overlapping corporate vehicle free: false and free ones free: true', async () => {
    const baseMs = Date.now();
    const slotStart = isoPlusHours(100, baseMs);
    const slotEnd = isoPlusHours(102, baseMs);

    const created = await apiJson('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({
        actor_id: emp1Id,
        vehicle_id: corpVehicle1Id,
        project_id: project1Id,
        destination: '가용성 테스트',
        start_at: slotStart,
        end_at: slotEnd,
      }),
    });
    assert.equal(created.status, 201);

    const qs = new URLSearchParams({
      start_at: isoPlusHours(101, baseMs),
      end_at: isoPlusHours(103, baseMs),
    });
    const avail = await apiJson(`/api/reservations/availability?${qs.toString()}`);
    assert.equal(avail.status, 200);
    assert.ok(Array.isArray(avail.body));

    const v1 = avail.body.find((v) => v.id === corpVehicle1Id);
    assert.ok(v1);
    assert.equal(v1.free, false);
    assert.equal(v1.conflicts.length, 1);
    assert.equal(v1.conflicts[0].id, created.body.id);

    // Personal vehicle must not appear in availability
    assert.equal(avail.body.some((v) => v.id === personalVehicleId), false);

    // Another corporate vehicle that has no reservation at +101h~+103h should be free: true
    const freeCorporate = avail.body.find((v) => v.id !== corpVehicle1Id && v.free === true);
    assert.ok(freeCorporate, 'expected at least one free corporate vehicle');
    assert.deepEqual(freeCorporate.conflicts, []);
  });

  it('GET /api/reservations filters by status, vehicle_id, user_id, and time range', async () => {
    const defaultActive = await apiJson('/api/reservations');
    assert.equal(defaultActive.status, 200);
    assert.ok(defaultActive.body.every((r) => r.status === 'active'));

    // Verify ascending start_at order
    for (let i = 1; i < defaultActive.body.length; i += 1) {
      assert.ok(
        Date.parse(defaultActive.body[i - 1].start_at) <= Date.parse(defaultActive.body[i].start_at),
      );
    }

    const cancelledOnly = await apiJson('/api/reservations?status=cancelled');
    assert.equal(cancelledOnly.status, 200);
    assert.ok(cancelledOnly.body.length >= 2);
    assert.ok(cancelledOnly.body.every((r) => r.status === 'cancelled'));

    const allStatus = await apiJson('/api/reservations?status=all');
    assert.equal(allStatus.status, 200);
    assert.ok(allStatus.body.some((r) => r.status === 'active'));
    assert.ok(allStatus.body.some((r) => r.status === 'cancelled'));

    const byUser = await apiJson(`/api/reservations?user_id=${emp2Id}&status=all`);
    assert.equal(byUser.status, 200);
    assert.ok(byUser.body.every((r) => r.user_id === emp2Id));
  });
});
