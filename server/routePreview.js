import { Router } from 'express';

const HQ = '경기도 용인시 기흥구 지삼로201번길 26';
const LOCAL = 'https://dapi.kakao.com/v2/local/search/';
const DIRECTIONS = 'https://apis-navi.kakaomobility.com/v1/directions';
const FUTURE_DIRECTIONS = 'https://apis-navi.kakaomobility.com/v1/future/directions';
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function coordinates(p) {
  if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y) ||
      p.x < 124 || p.x > 132 || p.y < 33 || p.y > 39) return null;
  return p.x + ',' + p.y;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toKakaoFutureStamp(ms) {
  const kst = new Date(ms + KST_OFFSET_MS);
  return (
    String(kst.getUTCFullYear()) +
    pad2(kst.getUTCMonth() + 1) +
    pad2(kst.getUTCDate()) +
    pad2(kst.getUTCHours()) +
    pad2(kst.getUTCMinutes())
  );
}

function formatKstIso(ms) {
  const kst = new Date(ms + KST_OFFSET_MS);
  return (
    `${kst.getUTCFullYear()}-${pad2(kst.getUTCMonth() + 1)}-${pad2(kst.getUTCDate())}` +
    `T${pad2(kst.getUTCHours())}:${pad2(kst.getUTCMinutes())}:00+09:00`
  );
}

export function roundUpTo15Minutes(ms) {
  const step = 15 * 60 * 1000;
  return Math.ceil(ms / step) * step;
}

export function createRoutePreview({ key = process.env.KAKAO_REST_API_KEY, request = fetch } = {}) {
  const router = Router();

  async function kakao(endpoint, params) {
    const url = new URL(endpoint);
    url.search = new URLSearchParams(params);
    const res = await request(url, {
      headers: { Authorization: 'KakaoAK ' + key },
      signal: AbortSignal.timeout(5500),
      redirect: 'error',
    });
    if (!res.ok) throw new Error('Kakao unavailable');
    return res.json();
  }

  router.post('/route-preview/places', async (req, res) => {
    const q = req.body?.query;
    if (typeof q !== 'string' || !q.trim() || q.length > 100) return res.sendStatus(400);
    if (!key) return res.sendStatus(503);
    const hq = q.trim() === '본사';
    const query = hq ? HQ : q.trim();
    try {
      const search = async type => (await kakao(LOCAL + type + '.json', { query, size: '5' })).documents;
      let rows = await search(hq ? 'address' : 'keyword');
      if (!hq && !rows.length) rows = await search('address');
      const places = rows.map(row => ({
        label: hq ? '본사' : row.place_name || row.address_name,
        address: row.road_address?.address_name || row.road_address_name || row.address_name,
        x: Number(row.x), y: Number(row.y),
      })).filter(coordinates);
      res.json(hq ? places.filter(p => /지삼로201번길 26(?:$|\s)/.test(p.address)) : places);
    } catch {
      res.sendStatus(502);
    }
  });

  async function drive(origin, destination, summary, futureMs = null) {
    const useFuture = Number.isFinite(futureMs) && futureMs > Date.now() + 5 * 60 * 1000;
    const params = { origin, destination, summary: String(summary) };
    let data;
    if (useFuture) {
      try {
        data = await kakao(FUTURE_DIRECTIONS, {
          ...params,
          departure_time: toKakaoFutureStamp(futureMs),
        });
      } catch {
        data = await kakao(DIRECTIONS, params);
      }
    } else {
      data = await kakao(DIRECTIONS, params);
    }
    const route = data.routes?.[0];
    const totals = route?.summary;
    if (route?.result_code !== 0 || !Number.isFinite(totals?.duration) ||
        !Number.isFinite(totals.distance) || totals.duration < 0 || totals.distance < 0) {
      throw new Error('No route');
    }
    return route;
  }

  router.post('/route-preview', async (req, res) => {
    const start = coordinates(req.body?.start);
    const end = coordinates(req.body?.end);
    if (!start || !end || start === end) return res.sendStatus(400);
    if (!key) return res.sendStatus(503);
    try {
      const [outbound, inbound] = await Promise.all([
        drive(start, end, false), drive(end, start, true),
      ]);
      const path = [];
      for (const section of outbound.sections ?? []) {
        for (const road of section.roads ?? []) {
          const v = road.vertexes ?? [];
          for (let i = 0; i + 1 < v.length; i += 2) {
            const point = { x: v[i], y: v[i + 1] };
            if (coordinates(point)) path.push(point);
          }
        }
      }
      res.json({ meters: outbound.summary.distance, outbound: outbound.summary.duration,
        inbound: inbound.summary.duration, path });
    } catch {
      res.sendStatus(502);
    }
  });

  router.post('/route-preview/recommend-return', async (req, res) => {
    const start = coordinates(req.body?.start);
    const end = coordinates(req.body?.end);
    const departureMs = Date.parse(req.body?.departureAt || '');
    const stayMinutes = Number(req.body?.stayMinutes ?? 0);
    if (!start || !end || start === end || !Number.isFinite(departureMs) ||
        !Number.isFinite(stayMinutes) || stayMinutes < 0 || stayMinutes > 720) {
      return res.sendStatus(400);
    }
    if (!key) return res.sendStatus(503);
    try {
      const outbound = await drive(start, end, true, departureMs);
      const outboundMin = Math.ceil(outbound.summary.duration / 60);
      const returnStartMs = departureMs + (outboundMin + stayMinutes) * 60 * 1000;
      const inbound = await drive(end, start, true, returnStartMs);
      const inboundMin = Math.ceil(inbound.summary.duration / 60);
      const roundTripMin = outboundMin + inboundMin;
      const rawReturnMs = departureMs + (roundTripMin + stayMinutes) * 60 * 1000;
      const roundedMs = roundUpTo15Minutes(rawReturnMs);
      const recommendedReturnAt = formatKstIso(roundedMs);
      res.json({
        meters: outbound.summary.distance,
        outboundMin,
        inboundMin,
        roundTripMin,
        stayMinutes: Math.round(stayMinutes),
        recommendedReturnAt,
        recommendedReturnTime: recommendedReturnAt.slice(11, 16),
      });
    } catch {
      res.sendStatus(502);
    }
  });

  return router;
}
