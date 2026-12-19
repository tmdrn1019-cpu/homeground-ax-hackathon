import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/index.js';
import { createFuelPriceService, parseOpinetOilList } from '../server/services/fuelPrices.js';
import {
  DEFAULT_FUEL_PRICES,
  computeMonthlyOperatingCost,
  createDemoScenarioData,
  estimateDistanceForDestination,
  optimizeDispatch,
  recommendVehicleForReservation,
} from '../web/src/desktop/screens/ops/operatingCost.mjs';

test('30초 시연 배차 비교: 총 220km · 2건 유지, 36,267원 → 26,067원, 10,200원(28.1%) 절감', () => {
  const demo = createDemoScenarioData('2026-12');
  const snapshotBefore = JSON.stringify({ trips: demo.trips, reservations: demo.reservations });

  const res = optimizeDispatch({
    trips: demo.trips,
    vehicles: demo.vehicles,
    reservations: demo.reservations,
    maintenanceRecords: demo.maintenanceRecords,
    fuelPrices: { ...DEFAULT_FUEL_PRICES, gasoline: 1700 },
  });

  // 원본 예약/운행 객체 불변성 확인
  assert.equal(JSON.stringify({ trips: demo.trips, reservations: demo.reservations }), snapshotBefore);

  assert.equal(res.swappedKm, 220);
  assert.equal(res.swappedTripCount, 2);
  assert.equal(res.swappedPairCount, 1);
  assert.equal(res.swappedBeforeWon, 36267);
  assert.equal(res.swappedAfterWon, 26067);
  assert.equal(res.swappedSavingsWon, 10200);
  assert.equal(res.swappedSavingsPct, 28.1);

  const rowA = res.changedRows.find((r) => r.id === 9001);
  const rowB = res.changedRows.find((r) => r.id === 9002);
  assert.equal(rowA.beforeCostWon, 34000);
  assert.equal(rowA.afterCostWon, 22667);
  assert.equal(rowA.deltaWon, -11333);
  assert.equal(rowB.beforeCostWon, 2267);
  assert.equal(rowB.afterCostWon, 3400);
  assert.equal(rowB.deltaWon, 1133);

  // 시연용 유가 변경 시 동일 단가 기준으로 재계산
  const res2000 = optimizeDispatch({
    trips: demo.trips,
    vehicles: demo.vehicles,
    reservations: demo.reservations,
    maintenanceRecords: demo.maintenanceRecords,
    fuelPrices: { ...DEFAULT_FUEL_PRICES, gasoline: 2000 },
  });
  // (200/10 + 20/15)*2000 = 42,666.67 -> 42,667, (200/15 + 20/10)*2000 = 30,666.67 -> 30,667, 절감 12,000
  assert.equal(res2000.swappedBeforeWon, 42667);
  assert.equal(res2000.swappedAfterWon, 30667);
  assert.equal(res2000.swappedSavingsWon, 12000);
  assert.equal(res2000.swappedSavingsPct, 28.1);
});

test('제약 조건 검증: 투싼 필수 지정·정비 충돌·타 확정 예약 충돌 시 교환 추천 차단', () => {
  // 1) 장거리 출장(A)에 투싼 필수 지정
  const reqTucson = createDemoScenarioData('2026-12', { requireTucsonForLongTrip: true });
  const r1 = optimizeDispatch({
    trips: reqTucson.trips,
    vehicles: reqTucson.vehicles,
    reservations: reqTucson.reservations,
    maintenanceRecords: reqTucson.maintenanceRecords,
    fuelPrices: reqTucson.fuelPrices,
  });
  assert.equal(r1.changedRows.length, 0);
  assert.equal(r1.swappedSavingsWon, 0);
  assert.ok(r1.blockedPairs.some((b) => b.reason === '필수 지정 차량 제약'));

  // 2) 아반떼 오후 정비 일정 충돌
  const maintClash = createDemoScenarioData('2026-12', { conflictMaintenanceOnAvante: true });
  const r2 = optimizeDispatch({
    trips: maintClash.trips,
    vehicles: maintClash.vehicles,
    reservations: maintClash.reservations,
    maintenanceRecords: maintClash.maintenanceRecords,
    fuelPrices: maintClash.fuelPrices,
  });
  assert.equal(r2.changedRows.length, 0);
  assert.ok(r2.blockedPairs.some((b) => b.reason === '정비 일정 충돌'));

  // 3) 아반떼 타 확정 예약 충돌
  const resClash = createDemoScenarioData('2026-12', { conflictReservationOnAvante: true });
  const r3 = optimizeDispatch({
    trips: resClash.trips,
    vehicles: resClash.vehicles,
    reservations: resClash.reservations,
    maintenanceRecords: resClash.maintenanceRecords,
    fuelPrices: resClash.fuelPrices,
  });
  assert.equal(r3.changedRows.length, 0);
  assert.ok(r3.blockedPairs.some((b) => b.reason === '타 예약 충돌'));
});

test('계산 제외 규칙 · 0원 산출 불가 · 다중 쌍 중복 절감 방지(각 출장 최대 1회 교환)', () => {
  const vehicles = [
    { id: 1, plate: '11가 1111', model: '투싼', owner: null, fuelType: 'gasoline', efficiency: 10, seats: 5, site: '본사' },
    { id: 2, plate: '22나 2222', model: '아반떼', owner: null, fuelType: 'gasoline', efficiency: 15, seats: 5, site: '본사' },
    { id: 3, plate: '33다 3333', model: '특수차', owner: null, fuelType: 'gasoline', efficiency: null, seats: 5, site: '본사' },
  ];

  // 제외 사유 4종 검증 (미확인 값, 거리 역전, 0 km, 연비 누락)
  const badTrips = [
    { id: 1, vehicle: 1, state: 'done', review: 'pending', odo1: 100, odo2: 200, start: '2026-12-19T09:00:00+09:00', stop: '2026-12-19T12:00:00+09:00' },
    { id: 2, vehicle: 1, state: 'done', review: 'checked', odo1: 200, odo2: 150, start: '2026-12-19T09:00:00+09:00', stop: '2026-12-19T12:00:00+09:00' },
    { id: 3, vehicle: 2, state: 'done', review: 'checked', odo1: 100, odo2: 100, start: '2026-12-19T09:00:00+09:00', stop: '2026-12-19T12:00:00+09:00' },
    { id: 4, vehicle: 3, state: 'done', review: 'checked', odo1: 100, odo2: 220, start: '2026-12-19T09:00:00+09:00', stop: '2026-12-19T12:00:00+09:00' },
  ];
  const emptyRes = optimizeDispatch({ trips: badTrips, vehicles, fuelPrices: DEFAULT_FUEL_PRICES });
  assert.equal(emptyRes.eligibleCount, 0);
  assert.equal(emptyRes.totalBeforeWon, 0);
  assert.equal(emptyRes.totalSavingsPct, null); // 산출 불가
  assert.equal(emptyRes.swappedSavingsPct, null);
  assert.equal(emptyRes.excluded.length, 4);
  const reasons = new Set(emptyRes.excludedSummary.map((x) => x.reason));
  assert.ok(reasons.has('미확인 값'));
  assert.ok(reasons.has('거리 역전'));
  assert.ok(reasons.has('0 km 운행'));
  assert.ok(reasons.has('연비 누락'));

  // 다중 쌍 중복 방지: 아반떼 1대(10km 단거리)가 투싼 2대(300km, 150km)와 동시에 겹쳐도 절감액이 큰 300km와 단 1회만 교환
  const vehicles3 = [
    { id: 1, plate: '11가 1111', model: '투싼A', owner: null, fuelType: 'gasoline', efficiency: 10, seats: 5, site: '본사' },
    { id: 2, plate: '22나 2222', model: '투싼B', owner: null, fuelType: 'gasoline', efficiency: 10, seats: 5, site: '본사' },
    { id: 3, plate: '33다 3333', model: '아반떼', owner: null, fuelType: 'gasoline', efficiency: 15, seats: 5, site: '본사' },
  ];
  const multiTrips = [
    { id: 10, vehicle: 1, state: 'done', review: 'checked', odo1: 0, odo2: 300, start: '2026-12-19T09:00:00+09:00', stop: '2026-12-19T13:00:00+09:00', site: '본사', passengers: 1 },
    { id: 11, vehicle: 2, state: 'done', review: 'checked', odo1: 0, odo2: 150, start: '2026-12-19T09:00:00+09:00', stop: '2026-12-19T13:00:00+09:00', site: '본사', passengers: 1 },
    { id: 12, vehicle: 3, state: 'done', review: 'checked', odo1: 0, odo2: 10, start: '2026-12-19T09:00:00+09:00', stop: '2026-12-19T11:00:00+09:00', site: '본사', passengers: 1 },
  ];
  const greedyRes = optimizeDispatch({ trips: multiTrips, vehicles: vehicles3, fuelPrices: { gasoline: 1700 } });
  assert.equal(greedyRes.swappedPairCount, 1);
  assert.deepEqual(greedyRes.changedRows.map((r) => r.id).sort((a, b) => a - b), [10, 12]);
  // (300 - 10) * (1/10 - 1/15) * 1700 = 290 * (1/30) * 1700 = 16,433.33 -> 16,433원
  assert.equal(greedyRes.swappedSavingsWon, 16433);
  assert.equal(greedyRes.savingsWon, 16433);
});

test('월간 운영비 집계: 총 3,820,000원, 법인차 km당 292원(개인차 제외), 미입력 시 입력된 비용 합계 표시', () => {
  const demo = createDemoScenarioData('2026-12');
  const vMap = new Map(demo.vehicles.map((v) => [v.id, v]));

  const summary = computeMonthlyOperatingCost({
    month: '2026-12',
    trips: demo.trips,
    maintenanceRecords: demo.maintenanceRecords,
    vehicleMap: vMap,
    personalRate: 190,
    manualCosts: demo.manualCosts,
    isDemo: true,
  });

  assert.equal(summary.isPartial, false);
  assert.equal(summary.totalLabel, '월 총 운영비');
  assert.equal(summary.totalOperatingCost, 3820000);
  assert.equal(summary.personalReimbursement, 190000);
  assert.equal(summary.corporateOperatingCost, 3630000);
  assert.equal(summary.corporateKm, 12450);
  assert.equal(summary.costPerKm, 292); // 3,630,000 / 12,450 = 291.57 -> 292원/km
  assert.equal(summary.prevDelta, -190000);

  // 리스·보험료 미입력 + 0km 법인차 운행 포함 시 부분 합계 및 0km 제외 확인
  const partial = computeMonthlyOperatingCost({
    month: '2026-12',
    trips: [
      ...demo.trips,
      { id: 9999, vehicle: 901, state: 'done', odo1: 5000, odo2: 5000, km: 0, start: '2026-12-20T10:00:00+09:00', details: {} },
    ],
    maintenanceRecords: demo.maintenanceRecords,
    vehicleMap: vMap,
    personalRate: 190,
    manualCosts: { leaseInsurance: '', tollParkingExtra: 0, maintenanceExtra: 0 },
    isDemo: false,
  });

  assert.equal(partial.isPartial, true);
  assert.equal(partial.totalLabel, '입력된 비용 합계');
  assert.ok(partial.missingItems.includes('리스·렌트비 및 보험료 월 환산액'));
  assert.equal(partial.zeroKmExcludedCount, 1);
  assert.equal(partial.corporateKm, 12450);
});

test('직원 예약 추천: 입력 거리·과거 중앙값 거리 출처 표시 및 가용 차량 비교(확정 타인 예약 유지)', () => {
  const vehicles = [
    { id: 1, plate: '11가 2026', model: '투싼', owner: null, active: 1, fuelType: 'gasoline', efficiency: 10 },
    { id: 2, plate: '22나 3045', model: '아반떼', owner: null, active: 1, fuelType: 'gasoline', efficiency: 15 },
    { id: 3, plate: '33다 5678', model: '카니발', owner: null, active: 1, fuelType: 'diesel', efficiency: 9.5 },
  ];
  const pastTrips = [
    { id: 1, destination: '천안 현장', state: 'done', odo1: 1000, odo2: 1180 },
    { id: 2, destination: '천안 현장', state: 'done', odo1: 2000, odo2: 2200 },
    { id: 3, destination: '천안 현장', state: 'done', odo1: 3000, odo2: 3260 },
  ];

  // 1) 과거 동일 구간 중앙값 (180, 200, 260 -> 중앙값 200km)
  const est = estimateDistanceForDestination('천안 현장', pastTrips);
  assert.equal(est.km, 200);
  assert.equal(est.sampleCount, 3);

  const rec = recommendVehicleForReservation({
    startIso: '2026-12-20T09:00:00+09:00',
    stopIso: '2026-12-20T15:00:00+09:00',
    destination: '천안 현장',
    selectedVehicleId: 1, // 직원이 투싼 선택 중
    vehicles,
    reservations: [],
    trips: pastTrips,
    fuelPrices: { ...DEFAULT_FUEL_PRICES, gasoline: 1700 },
  });
  assert.equal(rec.distanceKm, 200);
  assert.match(rec.distanceSource, /중앙값 \(3건\)/);
  assert.equal(rec.recommended.vehicle.id, 2); // 아반떼
  assert.equal(rec.recommended.estimatedCostWon, 22667);
  assert.equal(rec.comparedTo.vehicle.id, 1); // 투싼
  assert.equal(rec.savingsWon, 11333);

  // 2) 아반떼가 타인의 확정 예약으로 이미 사용 중이면 제외하고 가용 차량끼리만 비교
  const recWithOtherBooked = recommendVehicleForReservation({
    startIso: '2026-12-20T09:00:00+09:00',
    stopIso: '2026-12-20T15:00:00+09:00',
    inputDistanceKm: 200,
    vehicles,
    reservations: [
      { id: 50, vehicle: 2, driver: 4, start: '2026-12-20T10:00:00+09:00', stop: '2026-12-20T12:00:00+09:00', cancelled: 0 },
    ],
    trips: pastTrips,
    fuelPrices: { ...DEFAULT_FUEL_PRICES, gasoline: 1700, diesel: 1580 },
  });
  assert.equal(recWithOtherBooked.distanceSource, '직원 입력 예상 왕복거리');
  assert.ok(!recWithOtherBooked.options.some((o) => o.vehicle.id === 2)); // 아반떼는 제외(타인 예약 유지)
  assert.equal(recWithOtherBooked.recommended.vehicle.id, 3); // 경유 카니발(200/9.5*1580=33,263) < 휘발유 투싼(34,000)
});

test('오피넷 실시간 유가 API 파싱 · 전국/시도 조회 · 30분 캐시 · 키 미설정 폴백 검증', async () => {
  const sampleAll = {
    RESULT: {
      OIL: [
        { TRADE_DT: '20261219', PRODCD: 'B027', PRODNM: '휘발유', PRICE: '1833.50', DIFF: '-18.70' },
        { TRADE_DT: '20261219', PRODCD: 'D047', PRODNM: '자동차용경유', PRICE: '1824.20', DIFF: '-15.90' },
        { TRADE_DT: '20261219', PRODCD: 'K015', PRODNM: '자동차용부탄', PRICE: '1052.64', DIFF: '+0.10' },
        { TRADE_DT: '20261219', PRODCD: 'B034', PRODNM: '고급휘발유', PRICE: '2042.10', DIFF: '-5.20' },
      ],
    },
  };
  const parsed = parseOpinetOilList(sampleAll, '00');
  assert.equal(parsed.tradeDate, '2026-12-19');
  assert.equal(parsed.prices.gasoline, 1834);
  assert.equal(parsed.prices.diesel, 1824);
  assert.equal(parsed.prices.lpg, 1053);
  assert.equal(parsed.prices.hybrid, 1834);
  assert.equal(parsed.exactPrices.gasoline, 1833.5);
  assert.equal(parsed.diffs.diesel, -15.9);

  // 1) 키 미설정 시 참고가 폴백
  const noKeySvc = createFuelPriceService({ apiKey: '' });
  const ref = await noKeySvc.getFuelPrices({ sido: '00' });
  assert.equal(ref.live, false);
  assert.equal(ref.configured, false);
  assert.ok(ref.prices.gasoline > 0 && ref.prices.diesel > 0);

  // 2) 키 설정 + 캐시 + 시도별 조회
  const calledUrls = [];
  const mockFetch = async (url) => {
    calledUrls.push(String(url));
    const isSido = String(url).includes('avgSidoPrice.do');
    const body = isSido
      ? {
          RESULT: {
            OIL: [
              { SIDOCD: '01', SIDONM: '서울', TRADE_DT: '20261219', PRODCD: 'B027', PRICE: '1905.40', DIFF: '-10.20' },
              { SIDOCD: '01', SIDONM: '서울', TRADE_DT: '20261219', PRODCD: 'D047', PRICE: '1892.10', DIFF: '-8.50' },
            ],
          },
        }
      : sampleAll;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };

  const liveSvc = createFuelPriceService({ apiKey: 'F_DEMO_KEY', fetchImpl: mockFetch, cacheTtlMs: 60000 });
  const first = await liveSvc.getFuelPrices({ sido: '00' });
  assert.equal(first.live, true);
  assert.equal(first.cached, false);
  assert.equal(first.prices.gasoline, 1834);
  assert.equal(calledUrls.length, 1);

  const second = await liveSvc.getFuelPrices({ sido: '00' });
  assert.equal(second.cached, true);
  assert.equal(calledUrls.length, 1); // 캐시 히트

  const refreshed = await liveSvc.getFuelPrices({ sido: '00', refresh: true });
  assert.equal(refreshed.cached, false);
  assert.equal(calledUrls.length, 2);

  const seoul = await liveSvc.getFuelPrices({ sido: '01' });
  assert.equal(seoul.regionName, '서울');
  assert.equal(seoul.prices.gasoline, 1905);
  assert.equal(seoul.prices.diesel, 1892);
});

test('Express API /api/fuel-prices 조회 및 관리자 전용 오피넷 키 검증·연결', async () => {
  const mockFetch = async (url) => {
    const valid = String(url).includes('F_VALID_KEY');
    const body = valid
      ? {
          RESULT: {
            OIL: [
              { TRADE_DT: '20261219', PRODCD: 'B027', PRICE: '1811.20', DIFF: '-4.50' },
              { TRADE_DT: '20261219', PRODCD: 'D047', PRICE: '1799.80', DIFF: '-3.10' },
              { TRADE_DT: '20261219', PRODCD: 'K015', PRICE: '1048.00', DIFF: '0.00' },
            ],
          },
        }
      : { RESULT: { OIL: [] } };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };

  const { app, close } = await createApp({
    dbPath: ':memory:',
    disableFrontend: true,
    erpOptions: { enabled: false },
    fuelPriceOptions: { apiKey: '', fetchImpl: mockFetch },
  });

  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 1) 초기 미설정 조회 (사원도 접근 가능)
    const r1 = await fetch(`${base}/fuel-prices`, { headers: { 'X-Demo-User': '1' } });
    assert.equal(r1.status, 200);
    const j1 = await r1.json();
    assert.equal(j1.live, false);
    assert.equal(j1.configured, false);

    // 2) 사원이 오피넷 키 설정 시도 -> 403 FORBIDDEN
    const r2 = await fetch(`${base}/fuel-prices/opinet-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-User': '1' },
      body: JSON.stringify({ apiKey: 'F_VALID_KEY' }),
    });
    assert.equal(r2.status, 403);

    // 3) 관리자가 잘못된 키 제출 -> 422 INVALID_OPINET_KEY
    const r3 = await fetch(`${base}/fuel-prices/opinet-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-User': '3' },
      body: JSON.stringify({ apiKey: 'BAD_KEY' }),
    });
    assert.equal(r3.status, 422);

    // 4) 관리자가 유효한 키 제출 -> 즉시 실시간 연동 성공
    const r4 = await fetch(`${base}/fuel-prices/opinet-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-User': '3' },
      body: JSON.stringify({ apiKey: 'F_VALID_KEY' }),
    });
    assert.equal(r4.status, 200);
    const j4 = await r4.json();
    assert.equal(j4.live, true);
    assert.equal(j4.prices.gasoline, 1811);
    assert.equal(j4.prices.diesel, 1800);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await close();
  }
});
