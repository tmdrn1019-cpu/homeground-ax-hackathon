import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createRoutePreview } from '../server/routePreview.js';

async function appFor(t, request, key = 'mock') {
  const app = express();
  app.use(express.json());
  app.use(createRoutePreview({ request, key }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  return (payload, suffix = '') => fetch('http://127.0.0.1:' + server.address().port + '/route-preview' + suffix, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
}

const points = { start: { x: 127.1, y: 37.2 }, end: { x: 127.3, y: 37.4 } };

test('HQ uses exact Yongin road address and preserves the display label', async t => {
  const address = '경기도 용인시 기흥구 지삼로201번길 26';
  const post = await appFor(t, async url => {
    assert.equal(url.pathname, '/v2/local/search/address.json');
    assert.equal(url.searchParams.get('query'), address);
    return Response.json({ documents: [{ x: '127.1', y: '37.2', road_address: { address_name: address } }] });
  });
  const res = await post({ query: '본사' }, '/places');
  assert.deepEqual(await res.json(), [{ label: '본사', address, ...points.start }]);
});

test('Place search falls back to an address when keyword search is empty', async t => {
  const post = await appFor(t, async url => Response.json({
    documents: url.pathname.endsWith('/keyword.json') ? [] : [{ address_name: 'A', ...points.end }],
  }));
  assert.equal((await (await post({ query: 'A' }, '/places')).json())[0].label, 'A');
});

test('Routes are queried in both directions and only outbound geometry is returned', async t => {
  const post = await appFor(t, async url => {
    const outgoing = url.searchParams.get('origin') === '127.1,37.2';
    assert.equal(url.searchParams.get('destination'), outgoing ? '127.3,37.4' : '127.1,37.2');
    return Response.json({ routes: [{ result_code: 0,
      summary: { distance: 18400, duration: outgoing ? 2040 : 2280 },
      sections: [{ roads: [{ vertexes: [127.1, 37.2, 127.3, 37.4] }] }],
    }] });
  });
  assert.deepEqual(await (await post(points)).json(), {
    meters: 18400, outbound: 2040, inbound: 2280, path: [points.start, points.end],
  });
});

test('Invalid points, missing key and upstream failures are handled', async t => {
  const post = await appFor(t, async () => new Response(null, { status: 429 }));
  assert.equal((await post({ ...points, end: points.start })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await post(points)).status, 502);
  const noKey = await appFor(t, null, '');
  assert.equal((await noKey(points)).status, 503);
});

test('Recommended return time rounds up to 15-minute intervals including stay duration', async t => {
  const post = await appFor(t, async url => {
    const outgoing = url.searchParams.get('origin') === '127.1,37.2';
    return Response.json({
      routes: [{
        result_code: 0,
        summary: { distance: 25430, duration: outgoing ? 2580 : 2340 }, // 43m + 39m = 82m
      }],
    });
  });
  const res = await post(
    { ...points, departureAt: '2026-12-19T09:00:00+09:00', stayMinutes: 60 },
    '/recommend-return',
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  // 09:00 + 82m + 60m = 11:22 -> rounds up to 11:30
  assert.equal(data.outboundMin, 43);
  assert.equal(data.inboundMin, 39);
  assert.equal(data.roundTripMin, 82);
  assert.equal(data.recommendedReturnTime, '11:30');
  assert.equal(data.recommendedReturnAt, '2026-12-19T11:30:00+09:00');
});
