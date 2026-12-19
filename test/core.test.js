import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { makeTestPng, startTestServer } from './helpers.js';

test('Health, providers, vehicles CRUD, authorization (Scenario 12)', async () => {
  const srv = await startTestServer();
  try {
    // Health & public users
    const h = await srv.req('/health', { user: null });
    assert.equal(h.status, 200);
    assert.equal(h.data.ok, true);
    assert.equal(h.data.db, 'connected');

    const users = await srv.req('/users', { user: null });
    assert.equal(users.status, 200);
    assert.ok(users.data.length >= 3);

    // Unauthenticated call to protected route -> 401
    const unauth = await srv.req('/vehicles', { user: null });
    assert.equal(unauth.status, 401);

    // Projects search
    const projs = await srv.req('/projects?q=AX', { user: 1 });
    assert.equal(projs.status, 200);
    assert.ok(projs.data.length >= 2);

    // Non-admin cannot register corporate vehicle -> 403
    const forbiddenCorp = await srv.req('/vehicles', {
      method: 'POST',
      user: 1,
      body: { plate: '99하 9999', model: 'G80', personal: false },
    });
    assert.equal(forbiddenCorp.status, 403);

    // Staff CAN register personal vehicle
    const myCar = await srv.req('/vehicles', {
      method: 'POST',
      user: 2,
      body: { plate: '88바 8888', model: 'K5', personal: true },
    });
    assert.equal(myCar.status, 200);
    assert.equal(myCar.data.personal, true);

    // User 1 cannot see User 2's personal vehicle
    const u1Vehicles = await srv.req('/vehicles', { user: 1 });
    assert.equal(u1Vehicles.data.some((v) => v.plate === '88바 8888'), false);

    // Admin registers, updates, and soft-deletes corporate vehicle while preserving history
    const newCorp = await srv.req('/vehicles', {
      method: 'POST',
      user: 3,
      body: { plate: '99하 9999', model: 'G80', personal: false },
    });
    assert.equal(newCorp.status, 200);
    const corpId = newCorp.data.id;

    const edited = await srv.req(`/vehicles/${corpId}`, {
      method: 'PUT',
      user: 3,
      body: { plate: '99하 9998', model: 'G80 EV', personal: false },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.model, 'G80 EV');

    // Complete a trip on this vehicle, then delete vehicle -> trip history preserved
    const draft = await srv.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: corpId, project: 1, origin: '본사', destination: '판교' },
    });
    await srv.uploadPhoto(draft.data.id, 'start', makeTestPng(10));
    await srv.req(`/trips/${draft.data.id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T09:00:00+09:00', odo: 1000 },
    });
    // Cannot retire while running -> 409 BUSY
    const busyDel = await srv.req(`/vehicles/${corpId}`, { method: 'DELETE', user: 3 });
    assert.equal(busyDel.status, 409);

    await srv.uploadPhoto(draft.data.id, 'end', makeTestPng(11));
    await srv.req(`/trips/${draft.data.id}/finish`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-19T10:00:00+09:00', odo: 1050 },
    });

    const delOk = await srv.req(`/vehicles/${corpId}`, { method: 'DELETE', user: 3 });
    assert.equal(delOk.status, 200);
    assert.equal(delOk.data.archived, true);

    // Past trip still queryable with vehicle plate/model intact
    const tripAfterDelete = await srv.req(`/trips/${draft.data.id}`, { user: 3 });
    assert.equal(tripAfterDelete.status, 200);
    assert.equal(tripAfterDelete.data.plate, '99하 9998');
    assert.equal(tripAfterDelete.data.km, 50);
  } finally {
    await srv.stop();
  }
});

test('Data persists cleanly across server restarts (Scenario 15)', async () => {
  const sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ax-drive-persist-'));
  const dbPath = path.join(sharedDir, 'persist.db');
  const uploadDir = path.join(sharedDir, 'uploads');

  try {
    // Boot #1: create reservation, trip, photo
    const srv1 = await startTestServer({ tmpDir: sharedDir, dbPath, uploadDir });
    const resv = await srv1.req('/reservations', {
      method: 'POST',
      user: 1,
      body: {
        vehicle: 1,
        project: 1,
        destination: '수원',
        start: '2026-12-20T09:00:00+09:00',
        stop: '2026-12-20T12:00:00+09:00',
      },
    });
    assert.equal(resv.status, 200);

    const trip = await srv1.req('/trips', {
      method: 'POST',
      user: 1,
      body: { vehicle: 1, project: 1, origin: '본사', destination: '수원', reservation: resv.data.id },
    });
    const photo = await srv1.uploadPhoto(trip.data.id, 'start', makeTestPng(21));
    assert.equal(photo.status, 200);
    await srv1.req(`/trips/${trip.data.id}/start`, {
      method: 'POST',
      user: 1,
      body: { at: '2026-12-20T09:00:00+09:00', odo: 25000 },
    });
    await srv1.stop({ cleanup: false });

    // Boot #2: verify DB records AND uploaded photo binary survive restart
    const srv2 = await startTestServer({ tmpDir: sharedDir, dbPath, uploadDir });
    const detail = await srv2.req(`/trips/${trip.data.id}`, { user: 1 });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.state, 'running');
    assert.equal(detail.data.odo1, 25000);
    assert.equal(detail.data.reservation, resv.data.id);

    const imgRes = await srv2.req(`/photos/${photo.data.id}`, { user: 1 });
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.isBuffer(imgRes.data) && imgRes.data.length > 20);
    await srv2.stop({ cleanup: false });
  } finally {
    fs.rmSync(sharedDir, { recursive: true, force: true });
  }
});
