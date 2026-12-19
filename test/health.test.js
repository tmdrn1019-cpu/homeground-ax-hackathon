import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

process.env.DB_PATH = ':memory:';

const { app } = await import('../server/index.js');
const { all, db } = await import('../server/db.js');

describe('health and seed', () => {
  let server;
  let baseUrl;

  before(async () => {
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

  it('GET /api/health returns { ok: true }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { ok: true });
  });

  it('seeds at least one vehicle', () => {
    const vehicles = all('SELECT * FROM vehicles');
    assert.ok(vehicles.length >= 1, `expected at least 1 vehicle, got ${vehicles.length}`);
  });
});
