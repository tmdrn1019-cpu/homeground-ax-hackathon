import assert from 'node:assert/strict';
import test from 'node:test';
import { makeTestPng, startTestServer } from './helpers.js';

test('Corporate trip normal flow, in-trip edit, continuity check, and admin review + batch (Scenarios 1, 11)', async () => {
  const srv = await startTestServer({
    ocrOptions: {
      customDashboardAnalyzer: async (_buf, _mime, ctx) => ({
        odometer: ctx.kind === 'start' ? 25086 : 25214,
        unit: 'km',
        readable: true,
        confidence: 0.96,
        evidence: 'ODO 25086/25214',
        reason: null,
      }),
    },
  });

  try {
    // 1. Draft -> Start photo -> Start
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '판교' },
    });
    assert.equal(draft.status, 200);
    const id = draft.data.id;

    const p1 = await srv.uploadPhoto(id, 'start', makeTestPng(1));
    assert.equal(p1.status, 200);
    assert.equal(p1.data.first_odo, 25086);

    const started = await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 25086 },
    });
    assert.equal(started.status, 200);
    assert.equal(started.data.state, 'running');

    // In-trip destination edit (S15)
    const editedDetails = await srv.req(`/trips/${id}/details`, {
      method: 'PATCH',
      user: 1,
      body: { destination: '판교 테크노밸리' },
    });
    assert.equal(editedDetails.status, 200);
    assert.equal(editedDetails.data.destination, '판교 테크노밸리');

    // End photo -> Finish
    const p2 = await srv.uploadPhoto(id, 'end', makeTestPng(2));
    assert.equal(p2.status, 200);
    assert.equal(p2.data.first_odo, 25214);

    const finished = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T11:30:00+09:00', odo: 25214 },
    });
    assert.equal(finished.status, 200);
    assert.equal(finished.data.km, 128);
    assert.equal(finished.data.flags, '');
    assert.equal(finished.data.review, 'pending');

    // Duplicate finish blocked with 409
    const dupFinish = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T11:30:00+09:00', odo: 25214 },
    });
    assert.equal(dupFinish.status, 409);

    // Authorization: user 2 cannot view user 1's trip or photo
    assert.equal((await srv.req(`/trips/${id}`, { user: 2 })).status, 403);
    assert.equal((await srv.req(`/photos/${p1.data.id}`, { user: 2 })).status, 403);

    // Non-admin cannot review -> 403
    assert.equal(
      (
        await srv.req(`/trips/${id}/review`, {
          method: 'PATCH',
          user: 1,
          body: { version: finished.data.version, review: 'checked', reason: '확인' },
        })
      ).status,
      403
    );

    // Batch confirm clean trip
    const batch = await srv.req('/reviews/batch', {
      method: 'POST',
      user: 3,
      body: { reason: '이상 없음 일괄 확인' },
    });
    assert.equal(batch.status, 200);
    assert.deepEqual(batch.data.confirmed, [id]);

    // Admin edits and verifies optimistic locking (409 STALE) + audit log + immutable first_odo
    const afterBatch = await srv.req(`/trips/${id}`, { user: 3 });
    assert.equal(afterBatch.data.review, 'checked');

    const rev1 = await srv.req(`/trips/${id}/review`, {
      method: 'PATCH',
      user: 3,
      body: { version: afterBatch.data.version, review: 'checked', reason: '원본 재확인 후 1km 보정', odo2: 25215 },
    });
    assert.equal(rev1.status, 200);
    assert.equal(rev1.data.km, 129);
    assert.equal(rev1.data.ai_summary.end_first_odo, 25214); // Immutable AI reading!
    assert.ok(rev1.data.flags_list.includes('EDITED'));
    assert.equal(rev1.data.edits.length, 2); // batch + manual review

    // Stale version rejected with 409 STALE
    const stale = await srv.req(`/trips/${id}/review`, {
      method: 'PATCH',
      user: 3,
      body: { version: afterBatch.data.version, review: 'checked', reason: '중복' },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'STALE');

    // Second trip on same vehicle with non-matching start ODO triggers CONTINUITY_MISMATCH warning
    const trip2 = await srv.req('/trips', {
      method: 'POST',
      user: 2,
      body: { vehicle: 1, project: 1, origin: '판교', destination: '서울' },
    });
    const pStart2 = await srv.uploadPhoto(trip2.data.id, 'start', makeTestPng(3), { user: 2 });
    assert.equal(pStart2.status, 200);
    const started2 = await srv.req(`/trips/${trip2.data.id}/start`, {
      method: 'POST',
      user: 2,
      body: { at: '2026-12-19T14:00:00+09:00', odo: 25300 },
    });
    assert.equal(started2.status, 200);
    assert.equal(started2.data.prev_arrival_odo, 25215);
    assert.ok(started2.data.flags_list.includes('CONTINUITY_MISMATCH'));
  } finally {
    await srv.stop();
  }
});

test('Negative distance, reversed time, same photo & 0km acknowledgment (Scenarios 5, 6, 7)', async () => {
  const srv = await startTestServer();
  try {
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '판교' },
    });
    const id = draft.data.id;
    const sameImg = makeTestPng(99);

    await srv.uploadPhoto(id, 'start', sameImg);
    await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 25086 },
    });
    await srv.uploadPhoto(id, 'end', sameImg);

    // Scenario 5: Negative distance -> 422 REVERSED
    const neg = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T10:00:00+09:00', odo: 25000 },
    });
    assert.equal(neg.status, 422);
    assert.equal(neg.data.code, 'REVERSED');

    // Scenario 6: Reversed time -> 422 REVERSED
    const revTime = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T08:30:00+09:00', odo: 25100 },
    });
    assert.equal(revTime.status, 422);
    assert.equal(revTime.data.code, 'REVERSED');

    // Scenario 7: Same photo + 0 km without acknowledge -> 422 ACK_REQUIRED
    const noAck = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T10:00:00+09:00', odo: 25086 },
    });
    assert.equal(noAck.status, 422);
    assert.equal(noAck.data.code, 'ACK_REQUIRED');
    assert.ok(noAck.data.flags.includes('ZERO'));
    assert.ok(noAck.data.flags.includes('SAME_PHOTO'));

    // With acknowledge=true -> succeeds with ZERO & SAME_PHOTO flags preserved for admin review
    const withAck = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T10:00:00+09:00', odo: 25086, acknowledge: true },
    });
    assert.equal(withAck.status, 200);
    assert.equal(withAck.data.km, 0);
    assert.ok(withAck.data.flags_list.includes('ZERO'));
    assert.ok(withAck.data.flags_list.includes('SAME_PHOTO'));

    // Batch confirm must SKIP this flagged trip
    const batch = await srv.req('/reviews/batch', { method: 'POST', user: 3, body: { tripIds: [id] } });
    assert.equal(batch.status, 200);
    assert.equal(batch.data.confirmed.length, 0);
    assert.equal(batch.data.skipped[0].reason, 'HAS_FLAGS');
  } finally {
    await srv.stop();
  }
});

test('Reservation concurrency, rollback on failed PUT, boundary slots, cancel & rebook (Scenarios 8, 9, 10)', async () => {
  const srv = await startTestServer();
  try {
    const slot = {
      vehicle: 1,
      project: 1,
      destination: '판교',
      start: '2026-12-19T09:00:00+09:00',
      stop: '2026-12-19T12:00:00+09:00',
    };

    // Scenario 8: Concurrent booking race -> one 200, one 409 SLOT_TAKEN with alternatives
    const [r1, r2] = await Promise.all([
      srv.req('/reservations', { method: 'POST', user: 1, body: slot }),
      srv.req('/reservations', { method: 'POST', user: 2, body: slot }),
    ]);
    const sorted = [r1, r2].sort((a, b) => a.status - b.status);
    assert.equal(sorted[0].status, 200);
    assert.equal(sorted[1].status, 409);
    assert.equal(sorted[1].data.code, 'SLOT_TAKEN');
    assert.ok(sorted[1].data.alternatives.nearestSlot);
    assert.ok(Array.isArray(sorted[1].data.alternatives.otherVehicles));
    assert.ok(sorted[1].data.alternatives.otherVehicles.length >= 1);

    const winnerId = sorted[0].data.id;
    const winnerUser = sorted[0].data.driver;
    const otherUser = winnerUser === 1 ? 2 : 1;

    for (const vehicle of [slot.vehicle, sorted[1].data.alternatives.otherVehicles[0].id]) {
      const duplicate = await srv.req('/reservations', {
        method: 'POST', user: winnerUser, body: { ...slot, vehicle, start: '2026-12-19T10:00:00+09:00' },
      });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.data.code, 'DRIVER_BUSY');
    }

    // Adjacent boundary slot [12:00, 14:00) is allowed
    const adj = await srv.req('/reservations', {
      method: 'POST',
      user: otherUser,
      body: { ...slot, start: '2026-12-19T12:00:00+09:00', stop: '2026-12-19T14:00:00+09:00' },
    });
    assert.equal(adj.status, 200);

    // Scenario 9: PUT change overlapping adjacent slot -> 409 and original reservation preserved!
    const failedPut = await srv.req(`/reservations/${winnerId}`, {
      method: 'PUT',
      user: winnerUser,
      body: { ...slot, stop: '2026-12-19T12:30:00+09:00' },
    });
    assert.equal(failedPut.status, 409);

    const listAfterFail = await srv.req('/reservations', { user: winnerUser });
    const orig = listAfterFail.data.find((x) => x.id === winnerId);
    assert.equal(orig.stop, '2026-12-19T12:00:00+09:00');

    // Self-overlap PUT (shrinking own booking) succeeds
    const okPut = await srv.req(`/reservations/${winnerId}`, {
      method: 'PUT',
      user: winnerUser,
      body: { ...slot, start: '2026-12-19T09:30:00+09:00', stop: '2026-12-19T11:30:00+09:00' },
    });
    assert.equal(okPut.status, 200);

    // Scenario 10: Other non-admin user cannot cancel -> 403; owner cancels -> slot freed for rebooking
    assert.equal((await srv.req(`/reservations/${winnerId}`, { method: 'DELETE', user: otherUser })).status, 403);
    const cancelled = await srv.req(`/reservations/${winnerId}`, { method: 'DELETE', user: winnerUser });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.cancelled, true);

    // Rebooking the freed slot succeeds
    const rebook = await srv.req('/reservations', { method: 'POST', user: otherUser, body: slot });
    assert.equal(rebook.status, 200);

    // Admin can cancel any user's reservation
    const adminCancel = await srv.req(`/reservations/${rebook.data.id}`, { method: 'DELETE', user: 3 });
    assert.equal(adminCancel.status, 200);

    // Availability endpoint returns vehicles & slots
    const avail = await srv.req('/reservations/availability?date=2026-12-19&vehicle=1&start=2026-12-19T12:00:00%2B09:00&stop=2026-12-19T13:00:00%2B09:00', { user: 1 });
    assert.equal(avail.status, 200);
    assert.ok(avail.data.alternatives.nearestSlot.start >= '2026-12-19T14:00:00+09:00');
  } finally {
    await srv.stop();
  }
});

test('Return issue report is saved on finish, flagged as ISSUE_REPORTED for admin, and excluded from batch confirm', async () => {
  const srv = await startTestServer({
    ocrOptions: {
      customDashboardAnalyzer: async (_buf, _mime, ctx) => ({
        odometer: ctx.kind === 'start' ? 25000 : 25050,
        unit: 'km',
        readable: true,
        confidence: 0.98,
        evidence: 'clear',
        reason: null,
      }),
    },
  });

  try {
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '판교' },
    });
    const id = draft.data.id;
    await srv.uploadPhoto(id, 'start', makeTestPng(71));
    await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 25000 },
    });
    await srv.uploadPhoto(id, 'end', makeTestPng(72));

    const finished = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: {
        at: '2026-12-19T10:30:00+09:00',
        odo: 25050,
        issueReport: '우측 범퍼 스크래치, 타이어 공기압 경고등 점등',
      },
    });
    assert.equal(finished.status, 200);
    assert.equal(finished.data.issue_report, '우측 범퍼 스크래치, 타이어 공기압 경고등 점등');
    assert.ok(finished.data.flags_list.includes('ISSUE_REPORTED'));
    assert.ok(finished.data.warnings.some((w) => w.code === 'ISSUE_REPORTED' && w.message.includes('우측 범퍼 스크래치')));

    // Admin list & detail both expose issue_report
    const adminList = await srv.req('/trips?month=2026-12&sort=review', { user: 3 });
    assert.equal(adminList.status, 200);
    const listed = adminList.data.find((t) => t.id === id);
    assert.equal(listed.issue_report, '우측 범퍼 스크래치, 타이어 공기압 경고등 점등');
    assert.ok(listed.flags_list.includes('ISSUE_REPORTED'));

    // Batch confirm must SKIP this trip because ISSUE_REPORTED flag requires manual admin check
    const batch = await srv.req('/reviews/batch', { method: 'POST', user: 3, body: { tripIds: [id] } });
    assert.equal(batch.status, 200);
    assert.equal(batch.data.confirmed.length, 0);
    assert.equal(batch.data.skipped[0].reason, 'HAS_FLAGS');

    // Admin manual review confirms and preserves issue_report
    const reviewed = await srv.req(`/trips/${id}/review`, {
      method: 'PATCH',
      user: 3,
      body: { version: finished.data.version, review: 'checked', reason: '정비팀 전달 완료' },
    });
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.data.review, 'checked');
    assert.equal(reviewed.data.issue_report, '우측 범퍼 스크래치, 타이어 공기압 경고등 점등');
  } finally {
    await srv.stop();
  }
});

test('Reservation fallback: DRIVER_BUSY & SLOT_TAKEN return alternativeSlot avoiding both vehicle and driver overlaps', async () => {
  const srv = await startTestServer();
  try {
    const vehiclesRes = await srv.req('/vehicles', { user: 1 });
    const corpCars = vehiclesRes.data.filter((v) => v.owner == null && v.active !== 0);
    assert.ok(corpCars.length >= 2, 'need at least 2 corporate vehicles');
    const carA = corpCars[0].id;
    const carB = corpCars[1].id;

    // User 1 books carA from 09:00 to 11:00
    const r1 = await srv.req('/reservations', {
      method: 'POST',
      user: 1,
      body: {
        vehicle: carA,
        start: '2026-12-21T09:00:00+09:00',
        stop: '2026-12-21T11:00:00+09:00',
        project: 1,
        destination: '판교',
      },
    });
    assert.equal(r1.status, 200);

    // User 2 books carB from 11:00 to 13:00
    const r2 = await srv.req('/reservations', {
      method: 'POST',
      user: 2,
      body: {
        vehicle: carB,
        start: '2026-12-21T11:00:00+09:00',
        stop: '2026-12-21T13:00:00+09:00',
        project: 1,
        destination: '수원',
      },
    });
    assert.equal(r2.status, 200);

    // User 1 tries to book carB from 09:00 to 11:00 -> 409 DRIVER_BUSY
    // Nearest free slot for User 1 on carB must skip BOTH 09:00-11:00 (user 1 busy) AND 11:00-13:00 (carB busy) -> 13:00-15:00!
    const driverBusy = await srv.req('/reservations', {
      method: 'POST',
      user: 1,
      body: {
        vehicle: carB,
        start: '2026-12-21T09:00:00+09:00',
        stop: '2026-12-21T11:00:00+09:00',
        project: 1,
        destination: '강남',
      },
    });
    assert.equal(driverBusy.status, 409);
    assert.equal(driverBusy.data.code, 'DRIVER_BUSY');
    assert.ok(driverBusy.data.conflict);
    assert.equal(driverBusy.data.alternativeSlot.start, '2026-12-21T13:00:00+09:00');
    assert.equal(driverBusy.data.alternativeSlot.stop, '2026-12-21T15:00:00+09:00');
    assert.deepEqual(driverBusy.data.alternativeVehicles, []);

    // Applying the server-suggested alternativeSlot succeeds in 1 tap!
    const bookedAlt = await srv.req('/reservations', {
      method: 'POST',
      user: 1,
      body: {
        vehicle: carB,
        start: driverBusy.data.alternativeSlot.start,
        stop: driverBusy.data.alternativeSlot.stop,
        project: 1,
        destination: '강남',
      },
    });
    assert.equal(bookedAlt.status, 200);

    // User 2 tries carA from 09:00-11:00 -> 409 SLOT_TAKEN with driverName + alternativeSlot + alternativeVehicles
    const slotTaken = await srv.req('/reservations', {
      method: 'POST',
      user: 2,
      body: {
        vehicle: carA,
        start: '2026-12-21T09:00:00+09:00',
        stop: '2026-12-21T11:00:00+09:00',
        project: 1,
        destination: '용인',
      },
    });
    assert.equal(slotTaken.status, 409);
    assert.equal(slotTaken.data.code, 'SLOT_TAKEN');
    assert.ok(slotTaken.data.conflict.driverName);
    assert.ok(slotTaken.data.alternativeVehicles.some((v) => v.id === carB));
    // Nearest slot for user 2 on carA must skip 09-11 (carA busy) AND 11-13 (user 2 busy!) -> 13:00-15:00!
    assert.equal(slotTaken.data.alternativeSlot.start, '2026-12-21T13:00:00+09:00');
    assert.equal(slotTaken.data.alternativeSlot.stop, '2026-12-21T15:00:00+09:00');
  } finally {
    await srv.stop();
  }
});
