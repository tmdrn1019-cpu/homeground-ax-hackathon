// 운영비 도우미(F1)용 스냅숏 빌더.
// 브라우저에서 이미 계산된 월간 운영비·배차 비교 결과만 요약하며,
// 사람 이름·사번·user id 등 개인정보는 일절 포함하지 않는다.
import { DEFAULT_FUEL_PRICES } from './operatingCost.mjs';

function normalizeCategorySource(sourceTag, isDemo) {
  const s = String(sourceTag || '');
  if (isDemo || s.includes('시연용 가상')) return '시연용 가상';
  if (s.includes('실측')) return '실측';
  if (s.includes('관리자 입력')) return '관리자 입력';
  return '추정';
}

function aggregateByReason(list = []) {
  const map = new Map();
  for (const item of list) {
    const reason = String(item?.reason || '기타').trim() || '기타';
    map.set(reason, (map.get(reason) || 0) + 1);
  }
  return [...map.entries()].map(([reason, count]) => ({ reason, count }));
}

function safeSwapLabel(row, idx) {
  // 데모 시나리오의 익명 라벨('A · 왕복 200km' 등)은 유지하고,
  // 실제 운행 데이터는 목적지·운전자 노출을 막기 위해 A/B 라벨로 익명화한다.
  if (row?.trip?.isDemo && typeof row.label === 'string' && /^[A-Z]\s*·/.test(row.label.trim())) {
    return row.label.trim();
  }
  const letter = String.fromCharCode(65 + (idx % 26));
  const suffix = idx >= 26 ? String(Math.floor(idx / 26) + 1) : '';
  const km = Number(row?.distanceKm || 0);
  return km > 0 ? `출장 ${letter}${suffix} · ${km}km` : `출장 ${letter}${suffix}`;
}

function safeVehicleModel(vehicle) {
  if (!vehicle || typeof vehicle !== 'object') return '차량';
  const model = typeof vehicle.model === 'string' ? vehicle.model.trim() : '';
  return model || '차량';
}

export function buildFinanceSnapshot({
  month,
  mode = 'demo',
  fuelPriceMode = 'demo',
  fuelPrices = DEFAULT_FUEL_PRICES,
  liveFuelData = null,
  costSummary = null,
  prevCostSummary = null,
  dispatchResult = null,
} = {}) {
  const safeMode = mode === 'live' ? 'live' : 'demo';
  const isDemo = safeMode === 'demo';
  const fuelSource = ['demo', 'opinet', 'custom'].includes(fuelPriceMode) ? fuelPriceMode : 'demo';

  const fuel = {
    source: fuelSource,
    gasoline: Number(fuelPrices?.gasoline ?? DEFAULT_FUEL_PRICES.gasoline),
    diesel: Number(fuelPrices?.diesel ?? DEFAULT_FUEL_PRICES.diesel),
    lpg: Number(fuelPrices?.lpg ?? DEFAULT_FUEL_PRICES.lpg),
  };
  if (fuelSource === 'opinet' && typeof liveFuelData?.tradeDate === 'string' && liveFuelData.tradeDate.trim()) {
    fuel.tradeDate = liveFuelData.tradeDate.trim();
  }

  const cs = costSummary || {};
  const monthly = {
    totalLabel: cs.totalLabel || '월 총 운영비',
    totalOperatingCost: Number(cs.totalOperatingCost || 0),
    corporateOperatingCost: Number(cs.corporateOperatingCost || 0),
    personalReimbursement: Number(cs.personalReimbursement || 0),
    corporateKm: Number(cs.corporateKm || 0),
    costPerKm: cs.costPerKm == null ? null : Number(cs.costPerKm),
    zeroKmExcludedCount: Number(cs.zeroKmExcludedCount || 0),
    prevTotal: cs.prevTotal == null ? null : Number(cs.prevTotal),
    prevDelta: cs.prevDelta == null ? null : Number(cs.prevDelta),
    prevDeltaPct: cs.prevDeltaPct == null ? null : Number(cs.prevDeltaPct),
    isPartial: Boolean(cs.isPartial),
    missingItems: Array.isArray(cs.missingItems) ? cs.missingItems.map((x) => String(x)) : [],
    categories: Array.isArray(cs.categories)
      ? cs.categories.map((c) => ({
          key: String(c.key || ''),
          label: String(c.label || ''),
          amount: Number(c.amount || 0),
          source: normalizeCategorySource(c.sourceTag, isDemo),
        }))
      : [],
  };

  const prevCategories = Array.isArray(prevCostSummary?.categories) && prevCostSummary.categories.length > 0
    ? prevCostSummary.categories.map((c) => ({
        key: String(c.key || ''),
        label: String(c.label || ''),
        amount: Number(c.amount || 0),
      }))
    : null;

  const dr = dispatchResult || {};
  const changedRows = Array.isArray(dr.changedRows) ? dr.changedRows : [];
  const hasSwaps = changedRows.length > 0;

  const beforeTotal = Number(hasSwaps ? (dr.swappedBeforeWon ?? 0) : (dr.totalBeforeWon ?? 0));
  const afterTotal = Number(hasSwaps ? (dr.swappedAfterWon ?? 0) : (dr.totalAfterWon ?? 0));
  const saving = Number(hasSwaps ? (dr.swappedSavingsWon ?? 0) : (dr.savingsWon ?? 0));
  const rawPct = hasSwaps ? dr.swappedSavingsPct : dr.totalSavingsPct;
  const savingPct = beforeTotal > 0 && rawPct != null ? Number(rawPct) : null;

  const excluded = Array.isArray(dr.excludedSummary)
    ? dr.excludedSummary.map((e) => ({ reason: String(e.reason || ''), count: Number(e.count || 0) }))
    : aggregateByReason(dr.excluded || []);

  const dispatch = {
    beforeTotal,
    afterTotal,
    saving,
    savingPct,
    swaps: changedRows.map((row, idx) => ({
      label: safeSwapLabel(row, idx),
      km: Number(row.distanceKm || 0),
      fromModel: safeVehicleModel(row.beforeVehicle),
      toModel: safeVehicleModel(row.afterVehicle),
      delta: Number(row.deltaWon || 0),
    })),
    blocked: aggregateByReason(dr.blockedPairs || []),
    excluded,
  };

  return {
    month: String(month || cs.month || ''),
    mode: safeMode,
    fuel,
    monthly,
    prevCategories,
    dispatch,
  };
}

/**
 * Build PII-free client-only settings payload for POST /api/agent/finance/chat.
 * Includes only localStorage/UI configuration (manual costs, vehicle spec overrides,
 * fuel prices/mode/region, demo options). Never includes user names or user IDs.
 */
export function buildFinanceChatSettings({
  mode = 'demo',
  fuelPriceMode = 'demo',
  fuelRegion = '00',
  fuelPrices = DEFAULT_FUEL_PRICES,
  manualCosts = null,
  prevManualCosts = null,
  vehicleSpecOverrides = {},
  demoOptions = {},
  includePendingReview = false,
} = {}) {
  return {
    mode: mode === 'live' ? 'live' : 'demo',
    fuelPriceMode: ['demo', 'opinet', 'custom'].includes(fuelPriceMode) ? fuelPriceMode : 'demo',
    fuelRegion: String(fuelRegion || '00'),
    fuelPrices: { ...DEFAULT_FUEL_PRICES, ...(fuelPrices || {}) },
    manualCosts: manualCosts || null,
    prevManualCosts: prevManualCosts || null,
    vehicleSpecOverrides: vehicleSpecOverrides || {},
    demoOptions: {
      requireTucsonForLongTrip: Boolean(demoOptions?.requireTucsonForLongTrip),
      conflictMaintenanceOnAvante: Boolean(demoOptions?.conflictMaintenanceOnAvante),
      conflictReservationOnAvante: Boolean(demoOptions?.conflictReservationOnAvante),
    },
    includePendingReview: Boolean(includePendingReview),
  };
}
