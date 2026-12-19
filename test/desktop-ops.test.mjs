import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMockServer } from '../web/src/desktop/mock/mockServer.mjs';
import { aggregateStats, currentOdo } from '../web/src/desktop/lib/model.mjs';
import {
  CUSTOM_ITEM_VALUE,
  latestMaintenanceByVehicleItem,
  buildMaintenanceAlerts,
  maintenanceProgress,
  maintenanceNoticeText,
  mergeOverviewMaintenance,
  previewMaintenance,
  validateMaintenanceForm,
  vehicleCurrentOdo,
} from '../web/src/desktop/screens/ops/maintenance.mjs';
import {
  filterTripsForStats,
  comparisonTripsForStats,
  cardShare,
  fuelEntriesForVehicle,
  formatPeriodRange,
  roundLiters,
} from '../web/src/desktop/screens/ops/stats.mjs';

const ADMIN = 9;
const STAFF = 1;

test('정비: 같은 차량·항목은 최신 기록만 기준이고 임박·필요 건이 위로 정렬된다', () => {
  const vehicles = [
    { id: 1, plate: '12가 3456', model: '카니발', owner: null },
    { id: 2, plate: '34나 7890', model: '그랜저', owner: null },
  ];
  const trips = [
    { vehicle: 1, odo2: 25214 },
    { vehicle: 2, odo2: 39376 },
  ];
  const records = [
    { id: 1, vehicle: 1, date: '2026-05-01', item: '엔진오일', odo: 6000, interval: 10000, notice: 1000, cost: 80000 },
    { id: 2, vehicle: 1, date: '2026-11-02', item: '엔진오일', odo: 16123, interval: 10000, notice: 1000, cost: 85000 },
    { id: 3, vehicle: 2, date: '2026-09-20', item: '엔진오일', odo: 31000, interval: 10000, notice: 1000, cost: 90000 },
    { id: 4, vehicle: 2, date: '2026-01-10', item: '브레이크패드', odo: 9000, interval: 30000, notice: 1000, cost: 150000 },
  ];

  const latest = latestMaintenanceByVehicleItem(records);
  assert.equal(latest.length, 3);
  assert.equal(latest.find((r) => r.vehicle === 1 && r.item === '엔진오일').id, 2);

  const alerts = buildMaintenanceAlerts(records, trips, vehicles);
  // 그랜저 브레이크패드: next 39,000 vs 39,376 -> -376 km (교환 필요)
  // 카니발 엔진오일: next 26,123 vs 25,214 -> 909 km (교환 임박)
  // 그랜저 엔진오일: next 41,000 vs 39,376 -> 1,624 km (정상)
  assert.deepEqual(alerts.map((a) => [a.vehicle, a.item, a.label, a.remaining]), [
    [2, '브레이크패드', '교환 필요', -376],
    [1, '엔진오일', '교환 임박', 909],
    [2, '엔진오일', '정상', 1624],
  ]);
  assert.equal(maintenanceNoticeText(alerts[1], false), '엔진오일 교환까지 909 km 남았습니다.');
  assert.match(maintenanceNoticeText(alerts[0], true), /376 km 초과/);
  assert.deepEqual(maintenanceProgress(alerts[1], 25214), { elapsed: 9091, pct: 90.9 });
});

test('정비 등록: 빈 값·음수·0 주기 검증 및 다음 교환 기준 즉시 계산', () => {
  assert.deepEqual(previewMaintenance('25214', '10000', '1000'), {
    valid: true,
    next: 35214,
    alertFrom: 34214,
  });
  assert.equal(previewMaintenance('25214', '0', '1000').valid, false);

  const empty = validateMaintenanceForm({
    vehicle: '',
    date: '',
    itemChoice: CUSTOM_ITEM_VALUE,
    customItem: '  ',
    odo: '',
    cost: '',
    interval: '0',
    notice: '-5',
  });
  assert.equal(empty.ok, false);
  assert.ok(empty.errors.vehicle);
  assert.ok(empty.errors.date);
  assert.ok(empty.errors.item);
  assert.ok(empty.errors.odo);
  assert.ok(empty.errors.cost);
  assert.ok(empty.errors.interval);
  assert.ok(empty.errors.notice);

  const negOdo = validateMaintenanceForm({
    vehicle: '1',
    date: '2026-12-19',
    itemChoice: '엔진오일',
    odo: '-1',
    cost: '-100',
    interval: '10000',
    notice: '1000',
  });
  assert.equal(negOdo.ok, false);
  assert.ok(negOdo.errors.odo);
  assert.ok(negOdo.errors.cost);

  const valid = validateMaintenanceForm({
    vehicle: '1',
    date: '2026-12-19',
    itemChoice: CUSTOM_ITEM_VALUE,
    customItem: ' 와이퍼 ',
    odo: '25214',
    cost: '85000',
    interval: '10000',
    notice: '1000',
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.payload, {
    vehicle: 1,
    date: '2026-12-19',
    item: '와이퍼',
    odo: 25214,
    cost: 85000,
    interval: 10000,
    notice: 1000,
  });
});

test('정비 Mock API: 관리자만 조회·등록 가능하고 등록 후 기준이 즉시 갱신된다', async () => {
  const s = createMockServer();
  await assert.rejects(s.client(STAFF).get('/maintenance'), { status: 403 });
  await assert.rejects(s.client(STAFF).post('/maintenance', {
    vehicle: 1, date: '2026-12-19', item: '엔진오일', odo: 25214, interval: 10000, notice: 1000, cost: 85000,
  }), { status: 403 });

  const admin = s.client(ADMIN);
  const [vehicles, trips] = await Promise.all([
    admin.get('/vehicles'),
    admin.get('/trips?month=2026-12'),
  ]);
  const corp = vehicles.filter((v) => v.owner == null);
  assert.ok(currentOdo(trips, 1) > 0);

  await admin.post('/maintenance', {
    vehicle: 1, date: '2026-12-19', item: '엔진오일', odo: 25214, interval: 10000, notice: 1000, cost: 85000,
  });
  const after = await admin.get('/maintenance?vehicle=1');
  const alerts = buildMaintenanceAlerts(after, trips, corp);
  const oil = alerts.find((a) => a.vehicle === 1 && a.item === '엔진오일');
  assert.equal(oil.next, 35214);
  assert.equal(oil.label, '정상');
});

test('통계: 차량 필터·비교 집계·카드 합계 일치 및 영수증 조회', async () => {
  const s = createMockServer();
  const admin = s.client(ADMIN);
  const [vehicles, trips] = await Promise.all([
    admin.get('/vehicles'),
    admin.get('/trips?month=2026-12'),
  ]);
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));

  const corpTrips = filterTripsForStats(trips, vehicleMap, null);
  const allTrips = filterTripsForStats(trips, vehicleMap, 'all');
  assert.ok(allTrips.length > corpTrips.length);
  assert.ok(corpTrips.every((t) => vehicleMap.get(t.vehicle)?.owner == null));

  const corpStats = aggregateStats(comparisonTripsForStats(trips, vehicleMap, null));
  assert.equal(corpStats.vehicles.length, 3);
  const share = cardShare(corpStats.card);
  assert.equal(share.corpPct + share.persPct, 100);
  assert.equal(share.totalAmount, corpStats.total.amount);

  // 카니발 상세: 카드 합계 = 주유 비용 합계 = 주유 내역 합계
  const carnivalTrips = filterTripsForStats(trips, vehicleMap, '1');
  const carnivalStats = aggregateStats(carnivalTrips);
  const entries = fuelEntriesForVehicle(trips, 1);
  assert.equal(entries.length, 4);
  const entrySum = entries.reduce((sum, e) => sum + e.amount, 0);
  const entryLiters = roundLiters(entries.reduce((sum, e) => sum + e.liters, 0));
  assert.equal(carnivalStats.card.corporate.amount + carnivalStats.card.personal.amount, carnivalStats.total.amount);
  assert.equal(entrySum, carnivalStats.total.amount);
  assert.equal(entryLiters, carnivalStats.total.liters);
  assert.equal(formatPeriodRange('2026-12-02T09:00:00+09:00', '2026-12-19T11:30:00+09:00'), '12.02 – 12.19');

  // 영수증 사진 조회
  const detail = await admin.get(`/trips/${entries[0].id}`);
  const receipt = detail.photos.find((p) => p.kind === 'receipt');
  assert.ok(receipt);
  const blob = await admin.get(`/photos/${receipt.id}`);
  assert.ok(blob instanceof Blob);
});

test('U2: 라이브 서버의 enriched maintenance 응답(currentOdo 포함)과 Mock 응답 모두 호환', () => {
  const vehicles = [{ id: 1, plate: '12가 3456', model: '카니발', owner: null }];
  const enrichedRecords = [
    {
      id: 10,
      vehicle: 1,
      date: '2026-08-01',
      item: '엔진오일',
      odo: 16000,
      interval: 10000,
      notice: 1000,
      cost: 85000,
      currentOdo: 25500,
      nextThresholdOdo: 26000,
      remainingKm: 500,
      status: 'due_soon',
    },
  ];
  // 최근 2개월 운행이 비어 있어도 서버의 currentOdo로 정확히 임박 상태를 계산한다
  assert.equal(vehicleCurrentOdo(enrichedRecords, [], 1), 25500);
  const alerts = buildMaintenanceAlerts(enrichedRecords, [], vehicles);
  assert.equal(alerts[0].currentOdo, 25500);
  assert.equal(alerts[0].remaining, 500);
  assert.equal(alerts[0].label, '교환 임박');

  // origin/main /maintenance?format=overview 응답의 초기 규칙 및 current_odo 병합
  const overview = {
    vehicles: [
      {
        vehicle_id: 1,
        current_odo: 9200,
        statuses: [
          {
            item_label: '엔진오일',
            interval_km: 10000,
            alert_before_km: 1000,
            current_odo: 9200,
            last_service_odo: null,
            next_due_odo: 10000,
          },
        ],
      },
    ],
  };
  const merged = mergeOverviewMaintenance([], overview);
  assert.equal(merged.length, 1);
  assert.equal(vehicleCurrentOdo(merged, [], 1), 9200);
  const ovAlerts = buildMaintenanceAlerts(merged, [], vehicles);
  assert.equal(ovAlerts[0].remaining, 800);
  assert.equal(ovAlerts[0].label, '교환 임박');
});
