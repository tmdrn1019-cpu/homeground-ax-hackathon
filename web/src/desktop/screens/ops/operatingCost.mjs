// 월간 차량운영비 집계 · 경제적 배차(2건 교환) 시뮬레이션 · 직원 예약 추천 순수 계산 모듈.
// 시뮬레이션은 원본 예약/DB를 변경하지 않으며, 실측·관리자 입력·시연용 가상·추정액을 구분한다.
import { claimOf, isPersonalTrip, overlaps, parseDetails } from '../../lib/model.mjs';

export const FUEL_TYPES = {
  gasoline: { label: '휘발유', unit: '원/L', defaultPrice: 1700 },
  diesel: { label: '경유', unit: '원/L', defaultPrice: 1580 },
  lpg: { label: 'LPG', unit: '원/L', defaultPrice: 1050 },
  hybrid: { label: '하이브리드(휘발유)', unit: '원/L', defaultPrice: 1700 },
  ev: { label: '전기', unit: '원/kWh', defaultPrice: 340 },
};

export const DEFAULT_FUEL_PRICES = Object.fromEntries(
  Object.entries(FUEL_TYPES).map(([k, v]) => [k, v.defaultPrice]),
);

export const STORAGE_KEYS = {
  fuelPrices: 'drive_opcost_fuel_prices_v1',
  fuelRegion: 'drive_opcost_fuel_region_v1',
  fuelPriceMode: 'drive_opcost_fuel_mode_v1',
  vehicleSpecs: 'drive_opcost_vehicle_specs_v1',
  manualCostsPrefix: 'drive_opcost_manual_v1_',
};

export function readStoredJson(key, fallback) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStoredJson(key, value) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

const MODEL_SPEC_PRESETS = [
  // 실제 사내 ERP 법인차량 12종 + 시연/일반 차종 기준연비 프리셋
  { match: /아반떼|avante/i, fuelType: 'gasoline', efficiency: 15.0, seats: 5, category: '세단', site: '본사' },
  { match: /투싼|tucson/i, fuelType: 'gasoline', efficiency: 10.0, seats: 5, category: 'SUV', site: '본사' },
  { match: /쏘렌토|sorento/i, fuelType: 'diesel', efficiency: 12.8, seats: 5, category: 'SUV', site: '본사' },
  { match: /카니발|carnival/i, fuelType: 'diesel', efficiency: 9.5, seats: 9, category: '승합/RV', site: '본사' },
  { match: /스타리아|staria/i, fuelType: 'diesel', efficiency: 10.3, seats: 9, category: '승합/RV', site: '본사' },
  { match: /g90/i, fuelType: 'gasoline', efficiency: 8.7, seats: 5, category: '대형 세단', site: '본사' },
  { match: /gv80/i, fuelType: 'gasoline', efficiency: 8.5, seats: 5, category: '대형 SUV', site: '본사' },
  { match: /g80/i, fuelType: 'gasoline', efficiency: 9.8, seats: 5, category: '대형 세단', site: '본사' },
  { match: /그랜저|grandeur/i, fuelType: 'gasoline', efficiency: 11.2, seats: 5, category: '세단', site: '본사' },
  { match: /k8|케이8/i, fuelType: 'gasoline', efficiency: 11.4, seats: 5, category: '세단', site: '본사' },
  { match: /쏘나타|sonata/i, fuelType: 'gasoline', efficiency: 13.5, seats: 5, category: '세단', site: '본사' },
  { match: /k5|케이5/i, fuelType: 'gasoline', efficiency: 13.0, seats: 5, category: '세단', site: '본사' },
  { match: /포터|porter|봉고/i, fuelType: 'diesel', efficiency: 9.2, seats: 3, category: '화물', site: '본사' },
  { match: /스포티지|sportage/i, fuelType: 'gasoline', efficiency: 11.5, seats: 5, category: 'SUV', site: '본사' },
  { match: /레이|모닝|캐스퍼/i, fuelType: 'gasoline', efficiency: 14.3, seats: 4, category: '경차', site: '본사' },
  { match: /아이오닉|ev6|ev3/i, fuelType: 'ev', efficiency: 5.5, seats: 5, category: '전기차', site: '본사' },
];

export function resolveVehicleSpec(vehicle, overrides = {}) {
  if (!vehicle) return null;
  const custom = overrides?.[vehicle.id] || overrides?.[String(vehicle.id)] || null;
  const preset = MODEL_SPEC_PRESETS.find((p) => p.match.test(String(vehicle.model || '')));
  const base = preset
    ? {
        fuelType: preset.fuelType,
        efficiency: preset.efficiency,
        seats: preset.seats,
        category: preset.category,
        site: preset.site,
        specSource: '차종 기본 기준',
      }
    : {
        fuelType: 'gasoline',
        efficiency: null,
        seats: 5,
        category: '일반',
        site: '본사',
        specSource: '연비 미등록',
      };
  if (!custom) {
    return {
      ...base,
      ...(vehicle.fuelType ? { fuelType: vehicle.fuelType } : {}),
      ...(vehicle.efficiency != null ? { efficiency: Number(vehicle.efficiency) } : {}),
      ...(vehicle.seats != null ? { seats: Number(vehicle.seats) } : {}),
      ...(vehicle.category ? { category: vehicle.category } : {}),
      ...(vehicle.site ? { site: vehicle.site } : {}),
    };
  }
  return {
    ...base,
    ...custom,
    efficiency: custom.efficiency === '' || custom.efficiency == null ? null : Number(custom.efficiency),
    seats: custom.seats != null ? Number(custom.seats) : base.seats,
    specSource: '관리자 설정',
  };
}

// 30초 시연용 가상 사례 (기획 제안서 1~3절 수치 그대로 재현)
export function createDemoScenarioData(month = '2026-12', options = {}) {
  const {
    requireTucsonForLongTrip = false,
    conflictMaintenanceOnAvante = false,
    conflictReservationOnAvante = false,
  } = options;
  const dayA = `${month}-19`;
  const dayC = `${month}-12`;

  const vehicles = [
    {
      id: 901,
      plate: '678바9012',
      model: '투싼',
      owner: null,
      active: 1,
      fuelType: 'gasoline',
      efficiency: 10,
      seats: 5,
      category: 'SUV',
      site: '본사',
    },
    {
      id: 902,
      plate: '446라3548',
      model: '아반떼',
      owner: null,
      active: 1,
      fuelType: 'gasoline',
      efficiency: 15,
      seats: 5,
      category: '세단',
      site: '본사',
    },
    {
      id: 903,
      plate: '195호6707',
      model: '카니발',
      owner: null,
      active: 1,
      fuelType: 'diesel',
      efficiency: 9.5,
      seats: 9,
      category: '승합/RV',
      site: '본사',
    },
    {
      id: 904,
      plate: '78라 4567',
      model: '개인 아반떼',
      owner: 1,
      active: 1,
      fuelType: 'gasoline',
      efficiency: 15,
      seats: 5,
      category: '세단',
      site: '본사',
    },
  ];

  const users = [
    { id: 1, name: '출장자 A', dept: '설계팀', role: 'staff' },
    { id: 2, name: '출장자 B', dept: '영업팀', role: 'staff' },
    { id: 3, name: '출장자 C', dept: '현장지원팀', role: 'staff' },
    { id: 4, name: '출장자 D', dept: '개발팀', role: 'staff' },
  ];

  const trips = [
    // 핵심 30초 시연 쌍: 같은 시간대, 같은 본사 출발, A 왕복 200km(투싼) vs B 왕복 20km(아반떼)
    {
      id: 9001,
      label: 'A · 왕복 200km',
      driver: 1,
      vehicle: 901, // 투싼 10km/L
      origin: '본사',
      destination: '천안 현장 (왕복)',
      state: 'done',
      review: 'checked',
      start: `${dayA}T09:00:00+09:00`,
      stop: `${dayA}T15:00:00+09:00`,
      odo1: 41200,
      odo2: 41400,
      km: 200,
      site: '본사',
      passengers: 2,
      swappable: true,
      requiredCategory: requireTucsonForLongTrip ? 'SUV' : null,
      requiredVehicleId: requireTucsonForLongTrip ? 901 : null,
      requiredReason: requireTucsonForLongTrip ? '대형 점검 장비 적재로 투싼(SUV) 필수' : '',
      details: { liters: 20, amount: 34000, card: 'corporate', toll: 12000, parking: 4000 },
      isDemo: true,
    },
    {
      id: 9002,
      label: 'B · 왕복 20km',
      driver: 2,
      vehicle: 902, // 아반떼 15km/L
      origin: '본사',
      destination: '인근 고객사 (왕복)',
      state: 'done',
      review: 'checked',
      start: `${dayA}T09:30:00+09:00`,
      stop: `${dayA}T12:00:00+09:00`,
      odo1: 28100,
      odo2: 28120,
      km: 20,
      site: '본사',
      passengers: 1,
      swappable: true,
      requiredCategory: null,
      requiredVehicleId: null,
      details: { liters: 1.5, amount: 2550, card: 'corporate', toll: 0, parking: 2000 },
      isDemo: true,
    },
    // 시연용 추가 월간 법인차 누적 실적 (제안서 2절 합계 12,450km · 주유비 1,200,000원 · 통행/주차 330,000원 맞춤)
    {
      id: 9003,
      label: '월간 기존 누적 운행 (투싼 외)',
      driver: 3,
      vehicle: 903, // 카니발 (7인 단체 출장 → 정원 제약으로 교환 불가)
      origin: '본사',
      destination: '지방 사업소 순회',
      state: 'done',
      review: 'checked',
      start: `${dayC}T08:00:00+09:00`,
      stop: `${dayC}T18:00:00+09:00`,
      odo1: 50000,
      odo2: 62230,
      km: 12230,
      site: '본사',
      passengers: 7,
      swappable: false,
      requiredCategory: '승합/RV',
      details: { liters: 735.5, amount: 1163450, card: 'corporate', toll: 242000, parking: 70000 },
      isDemo: true,
    },
    // 개인차 출장 정산액 190,000원 (법인차 km당 비용에서 제외 확인용)
    {
      id: 9004,
      label: '개인차 출장 정산',
      driver: 4,
      vehicle: 904,
      personal_owner: 1,
      origin: '본사',
      destination: '오창 공장',
      state: 'done',
      review: 'checked',
      start: `${month}-14T09:00:00+09:00`,
      stop: `${month}-14T16:00:00+09:00`,
      odo1: 15000,
      odo2: 15500,
      km: 500,
      site: '본사',
      expenses: [{ rate: 190, extras: 95000, total: 190000 }],
      details: { toll: 35000, parking: 10000, daily: 50000, purpose: '국내출장' },
      isDemo: true,
    },
  ];

  const maintenanceRecords = [
    {
      id: 9101,
      vehicle: 901,
      date: `${month}-08`,
      item: '엔진오일 및 필터 교체',
      odo: 40800,
      cost: 160000,
      interval: 10000,
      start: `${month}-08T09:00:00+09:00`,
      stop: `${month}-08T11:00:00+09:00`,
    },
    {
      id: 9102,
      vehicle: 903,
      date: `${month}-11`,
      item: '타이어 위치교환·점검',
      odo: 49900,
      cost: 190000,
      interval: 40000,
      start: `${month}-11T13:00:00+09:00`,
      stop: `${month}-11T15:00:00+09:00`,
    },
    ...(conflictMaintenanceOnAvante
      ? [
          {
            id: 9103,
            vehicle: 902,
            date: dayA,
            item: '아반떼 오후 정기 점검 (충돌 테스트)',
            odo: 28120,
            cost: 0,
            interval: 10000,
            start: `${dayA}T13:00:00+09:00`,
            stop: `${dayA}T16:00:00+09:00`,
          },
        ]
      : []),
  ];

  const reservations = conflictReservationOnAvante
    ? [
        {
          id: 9201,
          vehicle: 902,
          driver: 3,
          start: `${dayA}T13:30:00+09:00`,
          stop: `${dayA}T16:00:00+09:00`,
          project: 1,
          destination: '외부 미팅 (확정 예약 충돌 테스트)',
          cancelled: 0,
        },
      ]
    : [];

  const manualCosts = {
    leaseInsurance: 1750000,
    tollParkingExtra: 0,
    maintenanceExtra: 0,
    prevMonthTotal: 4010000,
  };

  return {
    vehicles,
    users,
    trips,
    reservations,
    maintenanceRecords,
    manualCosts,
    fuelPrices: { ...DEFAULT_FUEL_PRICES, gasoline: 1700 },
  };
}

export function rawFuelCostForTrip(distanceKm, vehicleSpec, fuelPrices = DEFAULT_FUEL_PRICES) {
  const km = Number(distanceKm);
  const eff = Number(vehicleSpec?.efficiency);
  const fuelType = vehicleSpec?.fuelType || 'gasoline';
  const price = Number(fuelPrices?.[fuelType] ?? DEFAULT_FUEL_PRICES[fuelType] ?? 1700);
  if (!Number.isFinite(km) || km < 0 || !Number.isFinite(eff) || eff <= 0 || !Number.isFinite(price) || price < 0) {
    return null;
  }
  return (km / eff) * price;
}

// 2절: 관리자가 보는 월간 운영비 집계
export function computeMonthlyOperatingCost({
  month,
  trips = [],
  prevTrips = [],
  maintenanceRecords = [],
  vehicleMap,
  personalRate = 190,
  manualCosts = {},
  isDemo = false,
}) {
  const vMap = vehicleMap instanceof Map ? vehicleMap : new Map((vehicleMap || []).map((v) => [v.id, v]));
  const doneTrips = trips.filter((t) => !t.state || t.state === 'done');

  const fuelRecords = [];
  const tollParkingRecords = [];
  const personalRecords = [];
  let corporateFuel = 0;
  let corporateTollParkingFromTrips = 0;
  let personalReimbursement = 0;
  let corporateKm = 0;
  let zeroKmExcludedCount = 0;

  for (const t of doneTrips) {
    const v = vMap.get(t.vehicle);
    const personal = isPersonalTrip(t, vMap);
    const d = parseDetails(t);
    const dist = t.odo2 != null && t.odo1 != null ? t.odo2 - t.odo1 : Number(t.km ?? 0);

    if (personal) {
      const claim = claimOf(t, personalRate);
      personalReimbursement += claim.total;
      personalRecords.push({
        id: `trip-${t.id}`,
        vehicleLabel: v ? `${v.model} · ${v.plate}` : `차량 #${t.vehicle}`,
        date: t.start,
        detail: `${t.destination || '출장'} (${dist} km · 정산서 합계)`,
        amount: claim.total,
        source: isDemo ? '시연용 가상' : '실측',
      });
    } else {
      if (dist > 0) {
        corporateKm += dist;
      } else {
        zeroKmExcludedCount += 1;
      }
      const fuelAmt = Number(d.amount) || 0;
      if (fuelAmt > 0 || (d.liters && Number(d.liters) > 0)) {
        corporateFuel += fuelAmt;
        fuelRecords.push({
          id: `fuel-${t.id}`,
          vehicleLabel: v ? `${v.model} · ${v.plate}` : `차량 #${t.vehicle}`,
          date: t.start,
          detail: `${Number(d.liters) || 0} L · ${d.card === 'personal' ? '개인카드' : '법인카드'}`,
          amount: fuelAmt,
          source: isDemo ? '시연용 가상' : '실측',
        });
      }
      const tpAmt = (Number(d.toll) || 0) + (Number(d.parking) || 0);
      if (tpAmt > 0) {
        corporateTollParkingFromTrips += tpAmt;
        tollParkingRecords.push({
          id: `tp-${t.id}`,
          vehicleLabel: v ? `${v.model} · ${v.plate}` : `차량 #${t.vehicle}`,
          date: t.start,
          detail: `통행료 ${(Number(d.toll) || 0).toLocaleString('ko-KR')}원 · 주차비 ${(Number(d.parking) || 0).toLocaleString('ko-KR')}원`,
          amount: tpAmt,
          source: isDemo ? '시연용 가상' : '실측',
        });
      }
    }
  }

  const normMaint = maintenanceRecords.map((r) => ({
    ...r,
    vehicle: r.vehicle ?? r.vehicle_id,
    date: r.date ?? r.service_date ?? '',
    item: r.item ?? r.item_label ?? '정비',
  }));
  const maintMonthRows = normMaint.filter((r) => !month || String(r.date || '').startsWith(month));
  let maintFromRecords = 0;
  const maintBreakdown = maintMonthRows.map((r) => {
    const v = vMap.get(r.vehicle);
    const cost = Number(r.cost) || 0;
    maintFromRecords += cost;
    return {
      id: `maint-${r.id}`,
      vehicleLabel: v ? `${v.model} · ${v.plate}` : `차량 #${r.vehicle}`,
      date: r.date,
      detail: r.item || '정비',
      amount: cost,
      source: isDemo ? '시연용 가상' : '실측',
    };
  });

  const hasLeaseInput = manualCosts.leaseInsurance !== '' && manualCosts.leaseInsurance != null;
  const leaseInsurance = hasLeaseInput ? Math.max(0, Number(manualCosts.leaseInsurance) || 0) : 0;

  const hasTpManual = manualCosts.tollParkingExtra !== '' && manualCosts.tollParkingExtra != null && Number(manualCosts.tollParkingExtra) > 0;
  const tpExtra = hasTpManual ? Math.max(0, Number(manualCosts.tollParkingExtra) || 0) : 0;
  if (hasTpManual) {
    tollParkingRecords.push({
      id: 'tp-manual',
      vehicleLabel: '법인차 공통',
      date: month,
      detail: '관리자 월간 통행료·주차비 입력',
      amount: tpExtra,
      source: '관리자 입력',
    });
  }
  const corporateTollParking = corporateTollParkingFromTrips + tpExtra;

  const hasMaintManual = manualCosts.maintenanceExtra !== '' && manualCosts.maintenanceExtra != null && Number(manualCosts.maintenanceExtra) > 0;
  const maintExtra = hasMaintManual ? Math.max(0, Number(manualCosts.maintenanceExtra) || 0) : 0;
  if (hasMaintManual) {
    maintBreakdown.push({
      id: 'maint-manual',
      vehicleLabel: '법인차 공통',
      date: month,
      detail: '관리자 월간 정비비 추가 입력',
      amount: maintExtra,
      source: '관리자 입력',
    });
  }
  const corporateMaintenance = maintFromRecords + maintExtra;

  const categories = [
    {
      key: 'leaseInsurance',
      label: '리스·렌트비 및 보험료 월 환산액',
      amount: leaseInsurance,
      missing: !hasLeaseInput,
      sourceTag: isDemo ? '시연용 가상 · 관리자 입력' : '관리자 입력',
      note: '계약에 포함된 보험료는 중복 제외',
      records: hasLeaseInput
        ? [{ id: 'lease-input', vehicleLabel: '법인차 전체', date: month, detail: '월 환산 고정비(리스·렌트·보험)', amount: leaseInsurance, source: isDemo ? '시연용 가상' : '관리자 입력' }]
        : [],
    },
    {
      key: 'corporateFuel',
      label: '법인차 주유비',
      amount: corporateFuel,
      missing: fuelRecords.length === 0,
      sourceTag: isDemo ? '시연용 가상 · 결제월 집계' : '실측 · 결제월 집계',
      note: '실제 주유 결제액 기준 (시뮬레이션 추정액 미합산)',
      records: fuelRecords,
    },
    {
      key: 'corporateTollParking',
      label: '법인차 통행료·주차비',
      amount: corporateTollParking,
      missing: tollParkingRecords.length === 0 && manualCosts.tollParkingExtra !== 0 && manualCosts.tollParkingExtra !== '0',
      sourceTag: isDemo ? '시연용 가상 · 비용 기록' : (hasTpManual ? '실측 + 관리자 입력' : '실측 · 비용 기록'),
      note: '운행 비용 기록 또는 관리자 월간 입력 합계',
      records: tollParkingRecords,
    },
    {
      key: 'corporateMaintenance',
      label: '법인차 정비비',
      amount: corporateMaintenance,
      missing: maintBreakdown.length === 0 && manualCosts.maintenanceExtra !== 0 && manualCosts.maintenanceExtra !== '0',
      sourceTag: isDemo ? '시연용 가상 · 정비 기록' : (hasMaintManual ? '실측 + 관리자 입력' : '실측 · 정비 기록'),
      note: '정비 이력 비용 또는 관리자 입력 합계',
      records: maintBreakdown,
    },
    {
      key: 'personalReimbursement',
      label: '개인차 출장 정산액',
      amount: personalReimbursement,
      missing: false,
      sourceTag: isDemo ? '시연용 가상 · 정산서 합계' : '실측 · 정산서 합계',
      note: '개인차 정산서 최종 합계 (법인차 km당 비용에서 제외)',
      records: personalRecords,
    },
  ];

  const missingItems = categories.filter((c) => c.missing).map((c) => c.label);
  const totalOperatingCost = categories.reduce((sum, c) => sum + c.amount, 0);
  const corporateOperatingCost = totalOperatingCost - personalReimbursement;
  const costPerKm = corporateKm > 0 ? Math.round(corporateOperatingCost / corporateKm) : null;

  // 전월 대비 증감액
  let prevTotal = null;
  if (manualCosts.prevMonthTotal != null && manualCosts.prevMonthTotal !== '') {
    prevTotal = Number(manualCosts.prevMonthTotal);
  } else if (prevTrips && prevTrips.length > 0) {
    let prevSum = 0;
    for (const pt of prevTrips) {
      if (pt.state && pt.state !== 'done') continue;
      if (isPersonalTrip(pt, vMap)) {
        prevSum += claimOf(pt, personalRate).total;
      } else {
        const pd = parseDetails(pt);
        prevSum += (Number(pd.amount) || 0) + (Number(pd.toll) || 0) + (Number(pd.parking) || 0);
      }
    }
    prevTotal = prevSum + (hasLeaseInput ? leaseInsurance : 0);
  }

  const prevDelta = prevTotal != null ? totalOperatingCost - prevTotal : null;
  const prevDeltaPct = prevTotal != null && prevTotal > 0 ? Math.round((prevDelta / prevTotal) * 1000) / 10 : null;

  return {
    month,
    categories,
    missingItems,
    isPartial: missingItems.length > 0,
    totalLabel: missingItems.length > 0 ? '입력된 비용 합계' : '월 총 운영비',
    totalOperatingCost,
    corporateOperatingCost,
    personalReimbursement,
    corporateKm,
    zeroKmExcludedCount,
    costPerKm,
    prevTotal,
    prevDelta,
    prevDeltaPct,
  };
}

function getMaintenanceWindow(rec) {
  if (rec.start && rec.stop) return { start: rec.start, stop: rec.stop, item: rec.item };
  if (rec.date && /^\d{4}-\d{2}-\d{2}$/.test(rec.date)) {
    return { start: `${rec.date}T00:00:00+09:00`, stop: `${rec.date}T23:59:59+09:00`, item: rec.item };
  }
  return null;
}

// 3절: 배차 비교 (2건 교환 기반 greedy 최적화 + 전체 충돌 재검증 + 합산 후 반올림)
export function optimizeDispatch({
  trips = [],
  vehicles = [],
  reservations = [],
  maintenanceRecords = [],
  vehicleSpecOverrides = {},
  fuelPrices = DEFAULT_FUEL_PRICES,
  includePendingReview = false,
}) {
  const vehicleMap = vehicles instanceof Map ? vehicles : new Map(vehicles.map((v) => [v.id, v]));
  const specMap = new Map();
  for (const v of vehicleMap.values()) {
    specMap.set(v.id, resolveVehicleSpec(v, vehicleSpecOverrides));
  }

  const excluded = [];
  const eligible = [];

  for (const t of trips) {
    if (t.state && t.state !== 'done') continue;
    if (isPersonalTrip(t, vehicleMap)) continue;

    if (!includePendingReview && t.review && t.review !== 'checked') {
      excluded.push({ trip: t, reason: '미확인 값', detail: '관리자 검토 미완료' });
      continue;
    }
    if (t.odo1 == null || t.odo2 == null) {
      excluded.push({ trip: t, reason: '미확인 값', detail: '출발·도착 ODO 누락' });
      continue;
    }
    const dist = Number(t.odo2) - Number(t.odo1);
    if (dist < 0) {
      excluded.push({ trip: t, reason: '거리 역전', detail: `도착(${t.odo2}) < 출발(${t.odo1})` });
      continue;
    }
    if (dist === 0) {
      excluded.push({ trip: t, reason: '0 km 운행', detail: '이동거리 0 km 제외' });
      continue;
    }
    const spec = specMap.get(t.vehicle);
    if (!spec || !spec.efficiency || spec.efficiency <= 0) {
      excluded.push({ trip: t, reason: '연비 누락', detail: '차량 기준연비 미등록' });
      continue;
    }
    const baseCost = rawFuelCostForTrip(dist, spec, fuelPrices);
    eligible.push({
      ...t,
      distanceKm: dist,
      site: t.site || spec.site || '본사',
      passengers: t.passengers == null ? 1 : Number(t.passengers),
      baseCostRaw: baseCost,
    });
  }

  const activeRes = reservations.filter((r) => !r.cancelled);
  const maintWindows = maintenanceRecords
    .map((m) => ({
      vehicle: m.vehicle ?? m.vehicle_id,
      ...getMaintenanceWindow({
        ...m,
        date: m.date ?? m.service_date,
        item: m.item ?? m.item_label,
      }),
    }))
    .filter((m) => m.start);

  // 특정 가상 배정 상태에서 차량 vehicleId가 [start, stop] 동안 비어 있는지 전체 충돌 검사
  function checkVehicleFree(vehicleId, start, stop, ignoreTripIds, virtualVehicleByTripId) {
    // 1) 정비 일정 충돌 검사
    for (const mw of maintWindows) {
      if (Number(mw.vehicle) === Number(vehicleId) && overlaps(start, stop, mw.start, mw.stop)) {
        return { ok: false, reason: '정비 일정 충돌', detail: `${mw.item || '정비'} 일정과 겹침` };
      }
    }
    // 2) 다른 확정 예약 충돌 검사 (교환 당사자 출장에 연결된 예약 제외)
    const ignoreResIds = new Set(
      eligible.filter((t) => ignoreTripIds.has(t.id) && t.reservation != null).map((t) => Number(t.reservation)),
    );
    for (const r of activeRes) {
      if (Number(r.vehicle) === Number(vehicleId) && !ignoreResIds.has(Number(r.id)) && overlaps(start, stop, r.start, r.stop)) {
        return { ok: false, reason: '타 예약 충돌', detail: '동일 시간대 다른 예약 존재' };
      }
    }
    // 3) 가상 일정 내 다른 운행과의 충돌 검사
    for (const other of eligible) {
      if (ignoreTripIds.has(other.id)) continue;
      const assignedVid = virtualVehicleByTripId.get(other.id);
      if (Number(assignedVid) === Number(vehicleId) && overlaps(start, stop, other.start, other.stop)) {
        return { ok: false, reason: '타 운행 일정 충돌', detail: `운행 #${other.id}과 시간 겹침` };
      }
    }
    return { ok: true };
  }

  function checkTripCanUseVehicle(trip, targetVehicleId) {
    const spec = specMap.get(targetVehicleId);
    if (!spec || !spec.efficiency || spec.efficiency <= 0) {
      return { ok: false, reason: '연비 누락' };
    }
    if (trip.swappable === false) {
      return { ok: false, reason: '차량 변경 불가 지정' };
    }
    if (trip.requiredVehicleId != null && Number(trip.requiredVehicleId) !== Number(targetVehicleId)) {
      return { ok: false, reason: '필수 지정 차량 제약', detail: trip.requiredReason || '전용 차량 필수' };
    }
    if (trip.requiredCategory && spec.category !== trip.requiredCategory) {
      return { ok: false, reason: '필수 차종·용도 제약', detail: trip.requiredReason || `${trip.requiredCategory} 필수` };
    }
    if (trip.passengers > spec.seats) {
      return { ok: false, reason: '탑승 정원 초과', detail: `탑승 ${trip.passengers}명 > 정원 ${spec.seats}인` };
    }
    return { ok: true };
  }

  const initialVirtual = new Map(eligible.map((t) => [t.id, t.vehicle]));
  const candidates = [];
  const blockedPairs = [];
  const reviewNeeded = [];

  for (let i = 0; i < eligible.length; i += 1) {
    for (let j = i + 1; j < eligible.length; j += 1) {
      const a = eligible[i];
      const b = eligible[j];
      if (Number(a.vehicle) === Number(b.vehicle)) continue;
      if (a.site !== b.site) continue;
      if (!overlaps(a.start, a.stop, b.start, b.stop)) continue;

      const specA = specMap.get(a.vehicle);
      const specB = specMap.get(b.vehicle);
      const afterACost = rawFuelCostForTrip(a.distanceKm, specB, fuelPrices);
      const afterBCost = rawFuelCostForTrip(b.distanceKm, specA, fuelPrices);
      if (afterACost == null || afterBCost == null) continue;

      const savingRaw = (a.baseCostRaw + b.baseCostRaw) - (afterACost + afterBCost);
      if (savingRaw <= 0.01) continue;

      if (a.needsReview || b.needsReview) {
        reviewNeeded.push({
          tripA: a,
          tripB: b,
          potentialSaving: Math.round(savingRaw),
          reason: '차량 변경 가능 여부·조건 확인 필요',
        });
        continue;
      }

      const fitA = checkTripCanUseVehicle(a, b.vehicle);
      const fitB = checkTripCanUseVehicle(b, a.vehicle);
      if (!fitA.ok || !fitB.ok) {
        const fail = !fitA.ok ? fitA : fitB;
        blockedPairs.push({
          tripA: a,
          tripB: b,
          potentialSaving: Math.round(savingRaw),
          reason: fail.reason,
          detail: fail.detail || '',
        });
        continue;
      }

      const ignoreIds = new Set([a.id, b.id]);
      const freeBForA = checkVehicleFree(b.vehicle, a.start, a.stop, ignoreIds, initialVirtual);
      const freeAForB = checkVehicleFree(a.vehicle, b.start, b.stop, ignoreIds, initialVirtual);
      if (!freeBForA.ok || !freeAForB.ok) {
        const fail = !freeBForA.ok ? freeBForA : freeAForB;
        blockedPairs.push({
          tripA: a,
          tripB: b,
          potentialSaving: Math.round(savingRaw),
          reason: fail.reason,
          detail: fail.detail || '',
        });
        continue;
      }

      candidates.push({
        a,
        b,
        savingRaw,
        afterACost,
        afterBCost,
      });
    }
  }

  // 절감액이 큰 쌍부터 가상 일정에 반영 (각 출장 최대 1회 교환, 반영 직전 전체 일정 충돌 재확인)
  candidates.sort((x, y) => y.savingRaw - x.savingRaw || x.a.id - y.a.id);

  const virtualVehicleByTrip = new Map(eligible.map((t) => [t.id, t.vehicle]));
  const swappedTripIds = new Set();
  const appliedSwaps = [];

  for (const cand of candidates) {
    const { a, b } = cand;
    if (swappedTripIds.has(a.id) || swappedTripIds.has(b.id)) continue;

    const ignoreIds = new Set([a.id, b.id]);
    const freeBForA = checkVehicleFree(b.vehicle, a.start, a.stop, ignoreIds, virtualVehicleByTrip);
    const freeAForB = checkVehicleFree(a.vehicle, b.start, b.stop, ignoreIds, virtualVehicleByTrip);
    if (!freeBForA.ok || !freeAForB.ok) {
      const fail = !freeBForA.ok ? freeBForA : freeAForB;
      blockedPairs.push({
        tripA: a,
        tripB: b,
        potentialSaving: Math.round(cand.savingRaw),
        reason: fail.reason,
        detail: fail.detail || '선행 교환 반영 후 충돌 발생',
      });
      continue;
    }

    virtualVehicleByTrip.set(a.id, b.vehicle);
    virtualVehicleByTrip.set(b.id, a.vehicle);
    swappedTripIds.add(a.id);
    swappedTripIds.add(b.id);
    appliedSwaps.push({
      pairId: `${a.id}-${b.id}`,
      tripA: a,
      tripB: b,
      savingRaw: cand.savingRaw,
      savingWon: Math.round(cand.savingRaw),
    });
  }

  // 최종 가상 일정의 총액을 다시 계산해 절감액 중복 방지 (합산 후 표시 시 원 단위 반올림)
  let totalBeforeRaw = 0;
  let totalAfterRaw = 0;
  let totalKm = 0;
  let swappedBeforeRaw = 0;
  let swappedAfterRaw = 0;
  let swappedKm = 0;
  const changedRows = [];

  for (const t of eligible) {
    const beforeVid = t.vehicle;
    const afterVid = virtualVehicleByTrip.get(t.id);
    const beforeSpec = specMap.get(beforeVid);
    const afterSpec = specMap.get(afterVid);
    const beforeCostRaw = rawFuelCostForTrip(t.distanceKm, beforeSpec, fuelPrices);
    const afterCostRaw = rawFuelCostForTrip(t.distanceKm, afterSpec, fuelPrices);

    totalBeforeRaw += beforeCostRaw;
    totalAfterRaw += afterCostRaw;
    totalKm += t.distanceKm;

    if (Number(beforeVid) !== Number(afterVid)) {
      swappedBeforeRaw += beforeCostRaw;
      swappedAfterRaw += afterCostRaw;
      swappedKm += t.distanceKm;

      const swapMeta = appliedSwaps.find((s) => s.tripA.id === t.id || s.tripB.id === t.id);
      const partner = swapMeta ? (swapMeta.tripA.id === t.id ? swapMeta.tripB : swapMeta.tripA) : null;
      const beforeCar = vehicleMap.get(beforeVid);
      const afterCar = vehicleMap.get(afterVid);
      const beforePrice = fuelPrices[beforeSpec.fuelType] ?? DEFAULT_FUEL_PRICES[beforeSpec.fuelType];
      const afterPrice = fuelPrices[afterSpec.fuelType] ?? DEFAULT_FUEL_PRICES[afterSpec.fuelType];

      changedRows.push({
        id: t.id,
        pairId: swapMeta?.pairId || '',
        label: t.label || `${t.destination || '출장'} · ${t.distanceKm}km`,
        trip: t,
        partnerTrip: partner,
        distanceKm: t.distanceKm,
        beforeVehicle: beforeCar,
        beforeSpec,
        beforeFuelPrice: beforePrice,
        beforeCostRaw,
        beforeCostWon: Math.round(beforeCostRaw),
        afterVehicle: afterCar,
        afterSpec,
        afterFuelPrice: afterPrice,
        afterCostRaw,
        afterCostWon: Math.round(afterCostRaw),
        deltaRaw: afterCostRaw - beforeCostRaw,
        deltaWon: Math.round(afterCostRaw - beforeCostRaw),
      });
    }
  }

  const savingsRaw = totalBeforeRaw - totalAfterRaw;
  const swappedSavingsRaw = swappedBeforeRaw - swappedAfterRaw;

  const totalSavingsPct = totalBeforeRaw > 0
    ? Math.round((savingsRaw / totalBeforeRaw) * 1000) / 10
    : null;
  const swappedSavingsPct = swappedBeforeRaw > 0
    ? Math.round((swappedSavingsRaw / swappedBeforeRaw) * 1000) / 10
    : null;

  // 제외 사유별 건수 요약
  const excludedSummary = [];
  const excMap = new Map();
  for (const e of excluded) {
    excMap.set(e.reason, (excMap.get(e.reason) || 0) + 1);
  }
  for (const [reason, count] of excMap.entries()) {
    excludedSummary.push({ reason, count });
  }

  return {
    eligibleCount: eligible.length,
    totalKm,
    totalBeforeRaw,
    totalAfterRaw,
    totalBeforeWon: Math.round(totalBeforeRaw),
    totalAfterWon: Math.round(totalAfterRaw),
    savingsRaw,
    savingsWon: Math.round(savingsRaw),
    totalSavingsPct,
    // 교환 대상 출장만의 합계 (시연 2건: 총 220km, 36,267원 -> 26,067원, 10,200원 / 28.1%)
    swappedTripCount: changedRows.length,
    swappedPairCount: appliedSwaps.length,
    swappedKm,
    swappedBeforeWon: Math.round(swappedBeforeRaw),
    swappedAfterWon: Math.round(swappedAfterRaw),
    swappedSavingsWon: Math.round(swappedSavingsRaw),
    swappedSavingsPct,
    changedRows,
    appliedSwaps,
    excluded,
    excludedSummary,
    blockedPairs,
    reviewNeeded,
  };
}

// 4절: 직원 예약 화면용 예상 거리 추정(동일 구간 과거 왕복거리 중앙값) & 경제적 차량 추천
export function estimateDistanceForDestination(destination, trips = []) {
  const q = String(destination || '').trim().toLowerCase();
  if (!q) return { km: null, source: null, sampleCount: 0 };

  const distances = trips
    .filter((t) => (!t.state || t.state === 'done') && String(t.destination || '').toLowerCase().includes(q))
    .map((t) => (t.odo2 != null && t.odo1 != null ? t.odo2 - t.odo1 : Number(t.km || 0)))
    .filter((d) => Number.isFinite(d) && d > 0)
    .sort((a, b) => a - b);

  if (!distances.length) return { km: null, source: null, sampleCount: 0 };
  const mid = Math.floor(distances.length / 2);
  const median = distances.length % 2 === 1
    ? distances[mid]
    : Math.round((distances[mid - 1] + distances[mid]) / 2);

  return {
    km: median,
    source: `동일 구간 과거 왕복거리 중앙값 (${distances.length}건)`,
    sampleCount: distances.length,
  };
}

export function recommendVehicleForReservation({
  startIso,
  stopIso,
  destination = '',
  inputDistanceKm = null,
  selectedVehicleId = null,
  vehicles = [],
  reservations = [],
  trips = [],
  vehicleSpecOverrides = {},
  fuelPrices = DEFAULT_FUEL_PRICES,
}) {
  const typed = inputDistanceKm !== '' && inputDistanceKm != null ? Number(inputDistanceKm) : null;
  let distanceKm = null;
  let distanceSource = null;

  if (typed != null && Number.isFinite(typed) && typed > 0) {
    distanceKm = Math.round(typed);
    distanceSource = '직원 입력 예상 왕복거리';
  } else {
    const est = estimateDistanceForDestination(destination, trips);
    distanceKm = est.km;
    distanceSource = est.source;
  }

  const activeRes = reservations.filter((r) => !r.cancelled);
  const corpCars = vehicles.filter((v) => v.owner == null && v.active !== 0);

  const available = corpCars
    .filter((v) => {
      if (!startIso || !stopIso) return true;
      return !activeRes.some((r) => Number(r.vehicle) === Number(v.id) && overlaps(startIso, stopIso, r.start, r.stop));
    })
    .map((v) => {
      const spec = resolveVehicleSpec(v, vehicleSpecOverrides);
      const rawCost = distanceKm != null && spec?.efficiency ? rawFuelCostForTrip(distanceKm, spec, fuelPrices) : null;
      return {
        vehicle: v,
        spec,
        estimatedCostRaw: rawCost,
        estimatedCostWon: rawCost != null ? Math.round(rawCost) : null,
      };
    })
    .filter((item) => item.spec?.efficiency != null)
    .sort((a, b) => {
      if (a.estimatedCostRaw != null && b.estimatedCostRaw != null) {
        return a.estimatedCostRaw - b.estimatedCostRaw;
      }
      return (b.spec.efficiency || 0) - (a.spec.efficiency || 0);
    });

  if (!available.length) {
    return { distanceKm, distanceSource, recommended: null, comparedTo: null, savingsWon: 0, options: [] };
  }

  const recommended = available[0];
  const currentSelected = available.find((x) => Number(x.vehicle.id) === Number(selectedVehicleId)) || null;
  const baseline =
    currentSelected && currentSelected.vehicle.id !== recommended.vehicle.id
      ? currentSelected
      : available.length > 1
        ? available[available.length - 1]
        : null;

  const savingsWon =
    baseline && recommended.estimatedCostRaw != null && baseline.estimatedCostRaw != null
      ? Math.max(0, Math.round(baseline.estimatedCostRaw - recommended.estimatedCostRaw))
      : 0;

  return {
    distanceKm,
    distanceSource,
    recommended,
    comparedTo: baseline,
    savingsWon,
    options: available,
  };
}
