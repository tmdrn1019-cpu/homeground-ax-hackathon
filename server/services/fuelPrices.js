// 한국석유공사 오피넷(Opinet) 실시간 휘발유·경유·LPG 평균 유가 API 서비스
// 공식 Open API:
// - 전국 평균: https://www.opinet.co.kr/api/avgAllPrice.do?out=json&code=OPINET_API_KEY
// - 시도별 평균: https://www.opinet.co.kr/api/avgSidoPrice.do?out=json&code=OPINET_API_KEY&sido=01
// API 키는 서버(process.env.OPINET_API_KEY 또는 관리자 런타임 설정)에서만 사용하며 클라이언트에 노출하지 않는다.
import { nowKst } from '../utils/time.js';

export const OPINET_SETUP_URL = 'https://www.opinet.co.kr/user/custapi/custApiInfo.do';

export const OPINET_REGIONS = [
  { code: '00', name: '전국 평균' },
  { code: '01', name: '서울' },
  { code: '02', name: '경기' },
  { code: '15', name: '인천' },
  { code: '10', name: '부산' },
  { code: '14', name: '대구' },
  { code: '17', name: '대전' },
  { code: '16', name: '광주' },
  { code: '18', name: '울산' },
  { code: '19', name: '세종' },
  { code: '03', name: '강원' },
  { code: '04', name: '충북' },
  { code: '05', name: '충남' },
  { code: '06', name: '전북' },
  { code: '07', name: '전남' },
  { code: '08', name: '경북' },
  { code: '09', name: '경남' },
  { code: '11', name: '제주' },
];

const REGION_MAP = new Map(OPINET_REGIONS.map((r) => [r.code, r.name]));

// 오피넷 API 키 미설정 시 안내용 최근 공시 참고 단가 (실시간 연동과 명확히 구분 표기)
const REFERENCE_SNAPSHOT = {
  tradeDate: '2026-12-19',
  prices: {
    gasoline: 1834,
    diesel: 1824,
    lpg: 1050,
    hybrid: 1834,
    ev: 340,
  },
  exactPrices: {
    gasoline: 1833.5,
    diesel: 1824.2,
    lpg: 1050.0,
    ev: 340,
  },
  diffs: {
    gasoline: -18.7,
    diesel: -15.9,
    lpg: 0,
  },
};

function formatTradeDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s || nowKst().slice(0, 10);
}

function toNum(v) {
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

export function parseOpinetOilList(payload, sido = '00') {
  const oil = payload?.RESULT?.OIL;
  if (!Array.isArray(oil) || oil.length === 0) return null;

  // avgSidoPrice.do 호출 시 sido 지정해도 배열이 반환됨
  const rows = sido && sido !== '00'
    ? oil.filter((item) => !item.SIDOCD || String(item.SIDOCD) === String(sido))
    : oil;
  if (!rows.length) return null;

  const byProd = new Map();
  let tradeDate = null;
  for (const item of rows) {
    const code = String(item.PRODCD || '').trim();
    const price = toNum(item.PRICE);
    const diff = toNum(item.DIFF);
    if (!code || price == null || price <= 0) continue;
    byProd.set(code, { price, diff: diff ?? 0, name: item.PRODNM || code });
    if (!tradeDate && item.TRADE_DT) tradeDate = formatTradeDate(item.TRADE_DT);
  }

  const gas = byProd.get('B027');
  const dsl = byProd.get('D047');
  if (!gas && !dsl) return null;

  const lpg = byProd.get('K015');
  const prem = byProd.get('B034');

  const gasExact = gas ? Math.round(gas.price * 100) / 100 : REFERENCE_SNAPSHOT.exactPrices.gasoline;
  const dslExact = dsl ? Math.round(dsl.price * 100) / 100 : REFERENCE_SNAPSHOT.exactPrices.diesel;
  const lpgExact = lpg ? Math.round(lpg.price * 100) / 100 : REFERENCE_SNAPSHOT.exactPrices.lpg;

  const prices = {
    gasoline: Math.round(gasExact),
    diesel: Math.round(dslExact),
    lpg: Math.round(lpgExact),
    hybrid: Math.round(gasExact),
    ev: REFERENCE_SNAPSHOT.prices.ev,
  };

  const exactPrices = {
    gasoline: gasExact,
    diesel: dslExact,
    lpg: lpgExact,
    ...(prem ? { premiumGasoline: Math.round(prem.price * 100) / 100 } : {}),
    ev: REFERENCE_SNAPSHOT.exactPrices.ev,
  };

  const diffs = {
    gasoline: gas ? Math.round(gas.diff * 100) / 100 : null,
    diesel: dsl ? Math.round(dsl.diff * 100) / 100 : null,
    lpg: lpg ? Math.round(lpg.diff * 100) / 100 : null,
  };

  return {
    tradeDate: tradeDate || nowKst().slice(0, 10),
    prices,
    exactPrices,
    diffs,
  };
}

export function createFuelPriceService(options = {}) {
  const baseUrl = String(options.baseUrl ?? process.env.OPINET_API_BASE_URL ?? 'https://www.opinet.co.kr/api').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const cacheTtlMs = Number(options.cacheTtlMs ?? 30 * 60 * 1000); // 기본 30분 캐시 (일일 호출 한도 보호)
  const timeoutMs = Number(options.timeoutMs ?? 8000);

  let runtimeApiKey = null;
  const cache = new Map(); // sido -> { expiresAt, data }

  function activeApiKey() {
    if (runtimeApiKey !== null) return runtimeApiKey;
    return String(options.apiKey ?? process.env.OPINET_API_KEY ?? '').trim();
  }

  function normalizeSido(raw) {
    const code = String(raw || '00').trim();
    return REGION_MAP.has(code) ? code : '00';
  }

  async function fetchFromOpinet(key, sido) {
    const endpoint = sido === '00' ? 'avgAllPrice.do' : 'avgSidoPrice.do';
    // 오피넷 공식 Open API는 code 파라미터가 표준이며, 일부 환경 대비 certkey를 1회 보조 시도한다.
    const paramNames = ['code', 'certkey'];
    let lastErr = null;

    for (const paramName of paramNames) {
      const qs = new URLSearchParams({ out: 'json', [paramName]: key });
      if (sido !== '00') qs.set('sido', sido);
      const url = `${baseUrl}/${endpoint}?${qs.toString()}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          headers: { Accept: 'application/json, text/plain, */*' },
          signal: controller.signal,
        });
        if (!res.ok) {
          lastErr = new Error(`OPINET_HTTP_${res.status}`);
          continue;
        }
        const text = await res.text();
        let json;
        try {
          json = JSON.parse(text);
        } catch {
          lastErr = new Error('OPINET_INVALID_JSON');
          continue;
        }
        const parsed = parseOpinetOilList(json, sido);
        if (parsed) {
          return parsed;
        }
        lastErr = new Error('OPINET_EMPTY_OR_INVALID_KEY');
      } catch (err) {
        lastErr = err?.name === 'AbortError' ? new Error('OPINET_TIMEOUT') : err;
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastErr || new Error('OPINET_FETCH_FAILED');
  }

  function buildReferencePayload(sido, { configured, error = null } = {}) {
    const regionName = REGION_MAP.get(sido) || '전국 평균';
    return {
      provider: 'opinet',
      live: false,
      configured: Boolean(configured),
      cached: false,
      stale: false,
      sido,
      regionName,
      tradeDate: REFERENCE_SNAPSHOT.tradeDate,
      fetchedAt: nowKst(),
      sourceLabel: configured
        ? '오피넷 API 호출 실패 · 최근 공시 참고가'
        : '오피넷 API 키 미설정 · 최근 공시 참고가',
      prices: { ...REFERENCE_SNAPSHOT.prices },
      exactPrices: { ...REFERENCE_SNAPSHOT.exactPrices },
      diffs: { ...REFERENCE_SNAPSHOT.diffs },
      regions: OPINET_REGIONS,
      setupUrl: OPINET_SETUP_URL,
      error,
      note: configured
        ? '오피넷 실시간 API 응답을 가져오지 못해 최근 공시 참고가로 표시했습니다.'
        : '서버 .env에 OPINET_API_KEY를 설정하거나 관리자 화면에서 오피넷 인증키를 연결하면 실시간 유가가 자동 반영됩니다.',
    };
  }

  async function getFuelPrices({ sido: rawSido = '00', refresh = false } = {}) {
    const sido = normalizeSido(rawSido);
    const regionName = REGION_MAP.get(sido) || '전국 평균';
    const key = activeApiKey();

    if (!key) {
      return buildReferencePayload(sido, { configured: false, error: null });
    }

    const existing = cache.get(sido);
    if (!refresh && existing && existing.expiresAt > Date.now()) {
      return { ...existing.data, cached: true };
    }

    try {
      const parsed = await fetchFromOpinet(key, sido);
      const data = {
        provider: 'opinet',
        live: true,
        configured: true,
        cached: false,
        stale: false,
        sido,
        regionName,
        tradeDate: parsed.tradeDate,
        fetchedAt: nowKst(),
        sourceLabel: `오피넷 실시간 API · ${regionName}`,
        prices: parsed.prices,
        exactPrices: parsed.exactPrices,
        diffs: parsed.diffs,
        regions: OPINET_REGIONS,
        setupUrl: OPINET_SETUP_URL,
        error: null,
        note: '한국석유공사 오피넷(Opinet) 공식 오픈 API 기준 실시간 평균 판매가격입니다. 전기차 충전 단가는 공용 급속 기준가(340원/kWh)를 사용합니다.',
      };
      cache.set(sido, { expiresAt: Date.now() + cacheTtlMs, data });
      return data;
    } catch (err) {
      const errCode = err?.message || 'OPINET_FETCH_FAILED';
      if (existing) {
        return {
          ...existing.data,
          cached: true,
          stale: true,
          error: errCode,
        };
      }
      return buildReferencePayload(sido, { configured: true, error: errCode });
    }
  }

  async function configureRuntimeApiKey(rawKey) {
    const trimmed = String(rawKey ?? '').trim();
    if (!trimmed) {
      runtimeApiKey = null;
      cache.clear();
      return getFuelPrices({ sido: '00', refresh: true });
    }
    // 저장 전에 실제 오피넷 전국 평균 API로 키 유효성을 즉시 검증
    const parsed = await fetchFromOpinet(trimmed, '00');
    runtimeApiKey = trimmed;
    cache.clear();
    const data = {
      provider: 'opinet',
      live: true,
      configured: true,
      cached: false,
      stale: false,
      sido: '00',
      regionName: '전국 평균',
      tradeDate: parsed.tradeDate,
      fetchedAt: nowKst(),
      sourceLabel: '오피넷 실시간 API · 전국 평균',
      prices: parsed.prices,
      exactPrices: parsed.exactPrices,
      diffs: parsed.diffs,
      regions: OPINET_REGIONS,
      setupUrl: OPINET_SETUP_URL,
      error: null,
      note: '한국석유공사 오피넷(Opinet) 실시간 API가 연결되었습니다.',
    };
    cache.set('00', { expiresAt: Date.now() + cacheTtlMs, data });
    return data;
  }

  function getStatus() {
    return {
      provider: 'opinet',
      configured: Boolean(activeApiKey()),
      cachedRegions: cache.size,
    };
  }

  return {
    getFuelPrices,
    configureRuntimeApiKey,
    getStatus,
  };
}
