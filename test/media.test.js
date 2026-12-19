import assert from 'node:assert/strict';
import test from 'node:test';
import { makeTestJpegWithExif, makeTestPng, startTestServer } from './helpers.js';

test('AI OCR failure returns null (never 0) and supports manual entry (Scenario 3)', async () => {
  const srv = await startTestServer({
    ocrOptions: {
      customDashboardAnalyzer: async () => ({
        odometer: null,
        unit: 'km',
        readable: false,
        confidence: 0,
        evidence: null,
        reason: '계기판 반사로 숫자를 읽을 수 없습니다.',
      }),
    },
  });

  try {
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '판교' },
    });
    const p1 = await srv.uploadPhoto(draft.data.id, 'start', makeTestPng(1));
    assert.equal(p1.status, 200);
    assert.equal(p1.data.first_odo, null);
    assert.equal(p1.data.status, '확인 필요');
    assert.equal(p1.data.ocr.odometer, null);

    // User enters odometer manually and completes trip
    await srv.req(`/trips/${draft.data.id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 25086 },
    });
    await srv.uploadPhoto(draft.data.id, 'end', makeTestPng(2));
    const done = await srv.req(`/trips/${draft.data.id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T11:30:00+09:00', odo: 25214 },
    });
    assert.equal(done.status, 200);
    assert.equal(done.data.km, 128);
    assert.ok(done.data.flags_list.includes('MANUAL'));
    assert.equal(done.data.ai_summary.start_first_odo, null);
  } finally {
    await srv.stop();
  }
});

test('User edit preserves immutable AI first value & retake race condition protection (Scenario 4)', async () => {
  let callIndex = 0;
  const srv = await startTestServer({
    ocrOptions: {
      customDashboardAnalyzer: async (_buf, _mime, ctx) => {
        callIndex += 1;
        if (ctx.kind === 'start' && callIndex === 1) {
          // Simulate slow first photo that finishes AFTER retake
          await new Promise((r) => setTimeout(r, 80));
          return { odometer: 11111, unit: 'km', readable: true, confidence: 0.7, evidence: 'old', reason: null };
        }
        if (ctx.kind === 'start') {
          return { odometer: 25086, unit: 'km', readable: true, confidence: 0.95, evidence: 'new retake', reason: null };
        }
        return { odometer: 25274, unit: 'km', readable: true, confidence: 0.92, evidence: 'AI misread 74', reason: null };
      },
    },
  });

  try {
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '판교' },
    });
    const id = draft.data.id;

    // Fire first upload and immediately fire retake before first completes
    const req1 = srv.uploadPhoto(id, 'start', makeTestPng(10));
    await new Promise((r) => setTimeout(r, 15));
    const req2 = srv.uploadPhoto(id, 'start', makeTestPng(11));

    const [res1, res2] = await Promise.all([req1, req2]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.equal(res1.data.stale, true);
    assert.equal(res2.data.stale, false);
    assert.equal(res2.data.active, 1);
    assert.equal(res2.data.first_odo, 25086);

    await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 25086 },
    });

    // Arrival AI reads 25274, user corrects to 25214
    await srv.uploadPhoto(id, 'end', makeTestPng(12));
    const done = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T11:30:00+09:00', odo: 25214 },
    });
    assert.equal(done.status, 200);
    assert.equal(done.data.km, 128);
    assert.equal(done.data.ai_summary.start_first_odo, 25086);
    assert.equal(done.data.ai_summary.end_first_odo, 25274);
    assert.equal(done.data.ai_summary.end_final_odo, 25214);
    assert.ok(done.data.flags_list.includes('EDITED'));
  } finally {
    await srv.stop();
  }
});

test('Personal vehicle EXIF capture time vs missing EXIF (미확인) & evidence replacement', async () => {
  const srv = await startTestServer();
  try {
    // Vehicle 2 is user 1's personal vehicle
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 2, project: 1, origin: '본사', destination: '오창' },
    });
    const id = draft.data.id;

    // Start photo WITH EXIF DateTimeOriginal
    const jpegWithExif = makeTestJpegWithExif('2026:12:19 09:00:00');
    const p1 = await srv.uploadPhoto(id, 'start', jpegWithExif, { filename: 'start.jpg', mime: 'image/jpeg' });
    assert.equal(p1.status, 200);
    assert.ok(p1.data.captured && p1.data.captured.includes('2026-12-19'));
    assert.equal(p1.data.captured_status, 'verified');

    await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 25086 },
    });

    // End photo WITHOUT EXIF (PNG) -> captured = null, status = 미확인, kept distinct from uploaded
    const p2 = await srv.uploadPhoto(id, 'end', makeTestPng(50));
    assert.equal(p2.status, 200);
    assert.equal(p2.data.captured, null);
    assert.equal(p2.data.captured_status, '미확인');
    assert.ok(p2.data.uploaded);

    const done = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T11:30:00+09:00', odo: 25214 },
    });
    assert.equal(done.status, 200);
    assert.ok(done.data.flags_list.includes('EXIF_MISSING'));

    // Replace end photo with EXIF JPEG (S19)
    const replaced = await srv.uploadPhoto(id, 'end', makeTestJpegWithExif('2026:12:19 11:30:00'), {
      filename: 'end_exif.jpg',
      mime: 'image/jpeg',
      pathSuffix: 'evidence-replacement',
    });
    assert.equal(replaced.status, 200);
    assert.equal(replaced.data.captured_status, 'verified');

    const detail = await srv.req(`/trips/${id}`, { user: 1 });
    assert.equal(detail.data.edits.some((e) => e.action === 'evidence_replacement'), true);
  } finally {
    await srv.stop();
  }
});

test('Optional features O-01 (fuel receipt), O-02 (maintenance alerts & reset), O-03 (stats)', async () => {
  const srv = await startTestServer({
    ocrOptions: {
      customReceiptAnalyzer: async () => ({
        liters: 20.5,
        amount: 33000,
        card: 'corporate',
        readable: true,
        confidence: 0.94,
        evidence: '법인카드 20.5L 33,000원',
        reason: null,
      }),
    },
  });

  try {
    // Complete a corporate trip with fuel
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '대전' },
    });
    const id = draft.data.id;
    await srv.uploadPhoto(id, 'start', makeTestPng(1));
    await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 25000 },
    });

    // O-01: Analyze receipt standalone
    const form = new FormData();
    form.append('file', new Blob([makeTestPng(77)], { type: 'image/png' }), 'receipt.png');
    const rec = await srv.req('/receipts/analyze', { method: 'POST', user: 1, body: form });
    assert.equal(rec.status, 200);
    assert.equal(rec.data.liters, 20.5);
    assert.equal(rec.data.amount, 33000);
    assert.equal(rec.data.card, 'corporate');
    assert.equal(rec.data.suggested_trip.id, id);

    // Save confirmed fuel + finish trip at 25,214 km
    await srv.req(`/trips/${id}/fuel`, {
      method: 'PUT',
      user: 1,
      body: { liters: 20.5, amount: 33000, card: 'corporate', ai_liters: 20.5, ai_amount: 33000, ai_card: 'corporate' },
    });
    await srv.uploadPhoto(id, 'end', makeTestPng(2));
    await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T12:00:00+09:00', odo: 25214 },
    });

    // O-02: Add older engine oil replacement at 16,123 km -> remaining = 909 km (< 1000 alert threshold -> due_soon!)
    const oldMaint = await srv.req('/maintenance', {
      method: 'POST',
      user: 3,
      body: {
        vehicle_id: 1,
        item_type: 'engine_oil',
        item_label: '엔진오일',
        service_date: '2026-11-02',
        odo_at_service: 16123,
        cost: 85000,
        interval_km: 10000,
        alert_before_km: 1000,
      },
    });
    assert.equal(oldMaint.status, 200);
    const oilStatusBefore = oldMaint.data.status.statuses.find((s) => s.item_type === 'engine_oil');
    assert.equal(oilStatusBefore.remaining_km, 909);
    assert.equal(oilStatusBefore.status, 'due_soon');

    const alertsBefore = await srv.req('/maintenance/alerts?vehicle=1', { user: 3 });
    assert.equal(alertsBefore.data.alerts.some((a) => a.item_type === 'engine_oil'), true);

    // Entering a new replacement resets cumulative distance & clears alert
    const resetMaint = await srv.req('/maintenance', {
      method: 'POST',
      user: 3,
      body: {
        vehicle_id: 1,
        item_type: 'engine_oil',
        item_label: '엔진오일',
        service_date: '2026-12-19',
        odo_at_service: 25214,
        cost: 90000,
        interval_km: 10000,
        alert_before_km: 1000,
      },
    });
    assert.equal(resetMaint.status, 200);
    const oilStatusAfter = resetMaint.data.status.statuses.find((s) => s.item_type === 'engine_oil');
    assert.equal(oilStatusAfter.since_last_km, 0);
    assert.equal(oilStatusAfter.remaining_km, 10000);
    assert.equal(oilStatusAfter.status, 'ok');

    // O-03: Operations stats
    const stats = await srv.req('/stats?month=2026-12', { user: 3 });
    assert.equal(stats.status, 200);
    assert.equal(stats.data.totals.trip_count, 1);
    assert.equal(stats.data.totals.total_km, 214);
    assert.equal(stats.data.totals.fuel_liters, 20.5);
    assert.equal(stats.data.totals.corporate_card_amount, 33000);
    assert.equal(stats.data.totals.personal_card_amount, 0);
    assert.equal(stats.data.by_vehicle[0].vehicle_id, 1);
  } finally {
    await srv.stop();
  }
});

test('Low-confidence OCR (< 0.8) requires retake or explicit manual confirmation before start/finish', async () => {
  let startUploads = 0;
  const srv = await startTestServer({
    ocrOptions: {
      customDashboardAnalyzer: async (_buf, _mime, ctx) => {
        if (ctx.kind === 'start') {
          startUploads += 1;
          if (startUploads === 1) {
            return { odometer: 30521, unit: 'km', readable: true, confidence: 0.62, evidence: 'blurry', reason: null };
          }
          return { odometer: 30252, unit: 'km', readable: true, confidence: 0.96, evidence: 'sharp retake', reason: null };
        }
        return { odometer: 30400, unit: 'km', readable: true, confidence: 0.55, evidence: 'glare', reason: null };
      },
    },
  });

  try {
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '판교' },
    });
    const id = draft.data.id;

    // 1. Low-confidence start photo -> status '확인 필요', low_confidence=true, blocks /start
    const p1Low = await srv.uploadPhoto(id, 'start', makeTestPng(1));
    assert.equal(p1Low.status, 200);
    assert.equal(p1Low.data.status, '확인 필요');
    assert.equal(p1Low.data.low_confidence, true);
    assert.equal(p1Low.data.needs_manual_or_retake, true);

    const blockedStart = await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 30521 },
    });
    assert.equal(blockedStart.status, 422);
    assert.equal(blockedStart.data.code, 'LOW_CONFIDENCE_ACK_REQUIRED');

    // 2. Retake with sharp photo (confidence 0.96) -> unblocks /start without manualConfirmed
    const p1Sharp = await srv.uploadPhoto(id, 'start', makeTestPng(2));
    assert.equal(p1Sharp.status, 200);
    assert.equal(p1Sharp.data.low_confidence, false);
    assert.equal(p1Sharp.data.status, 'ok');

    const okStart = await srv.req(`/trips/${id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 30252 },
    });
    assert.equal(okStart.status, 200);

    // 3. Low-confidence arrival photo -> blocks /finish until explicit manualConfirmed=true
    const p2Low = await srv.uploadPhoto(id, 'end', makeTestPng(3));
    assert.equal(p2Low.status, 200);
    assert.equal(p2Low.data.low_confidence, true);

    const blockedFinish = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T10:30:00+09:00', odo: 30400 },
    });
    assert.equal(blockedFinish.status, 422);
    assert.equal(blockedFinish.data.code, 'LOW_CONFIDENCE_ACK_REQUIRED');

    // Manual entry confirmation succeeds, preserves immutable first_odo, and flags LOW_CONFIDENCE + EDITED
    const okFinish = await srv.req(`/trips/${id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T10:30:00+09:00', odo: 30380, manualConfirmed: true },
    });
    assert.equal(okFinish.status, 200);
    assert.equal(okFinish.data.km, 128);
    assert.equal(okFinish.data.ai_summary.end_first_odo, 30400);
    assert.ok(okFinish.data.flags_list.includes('LOW_CONFIDENCE'));
    assert.ok(okFinish.data.flags_list.includes('EDITED'));
  } finally {
    await srv.stop();
  }
});
