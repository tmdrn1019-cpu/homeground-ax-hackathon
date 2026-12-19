// 정비 관리 (S48·S39·S49) 순수 계산 및 검증.
import { currentOdo, maintenanceStatus } from '../../lib/model.mjs';
import { num } from '../../lib/format.mjs';

export const MAINTENANCE_ITEMS = ['엔진오일', '타이어', '에어필터', '브레이크패드'];
export const CUSTOM_ITEM_VALUE = '__custom__';

export const ITEM_DEFAULTS = {
  엔진오일: { interval: 10000, notice: 1000 },
  타이어: { interval: 40000, notice: 2000 },
  에어필터: { interval: 15000, notice: 1000 },
  브레이크패드: { interval: 30000, notice: 2000 },
};

const TONE_RANK = { danger: 0, warning: 1, success: 2 };

// 같은 차량·항목은 가장 최근 정비 기록만 기준 (정비일 → 정비 시점 km → id 내림차순)
export function latestMaintenanceByVehicleItem(records) {
  const sorted = records.slice().sort((a, b) => (
    String(b.date || '').localeCompare(String(a.date || ''))
    || (b.odo - a.odo)
    || (b.id - a.id)
  ));
  const map = new Map();
  for (const r of sorted) {
    const key = `${r.vehicle}::${r.item}`;
    if (!map.has(key)) map.set(key, r);
  }
  return [...map.values()];
}

// 서버 /maintenance?format=overview 응답에서 차량별 current_odo 및 이력 없는 초기 규칙을 보강
export function mergeOverviewMaintenance(records, overview) {
  const base = Array.isArray(records) ? records.map((r) => ({ ...r })) : [];
  if (!overview || !Array.isArray(overview.vehicles)) return base;

  const odoByVehicle = new Map();
  const seenKeys = new Set(base.map((r) => `${r.vehicle}::${r.item}`));
  for (const v of overview.vehicles) {
    const vid = Number(v.vehicle_id);
    if (Number.isFinite(vid) && v.current_odo != null) {
      odoByVehicle.set(vid, Number(v.current_odo));
    }
  }
  for (const r of base) {
    const ovOdo = odoByVehicle.get(Number(r.vehicle));
    if (ovOdo != null && (r.currentOdo == null || ovOdo > Number(r.currentOdo))) {
      r.currentOdo = ovOdo;
    }
  }
  let syntheticId = -1;
  for (const v of overview.vehicles) {
    const vid = Number(v.vehicle_id);
    for (const st of v.statuses || []) {
      const item = st.item_label || st.item_type;
      const key = `${vid}::${item}`;
      if (!item || seenKeys.has(key)) continue;
      seenKeys.add(key);
      const curOdo = Number(st.current_odo ?? v.current_odo ?? 0);
      const interval = Number(st.interval_km ?? 10000);
      const notice = Number(st.alert_before_km ?? 1000);
      const lastOdo = st.last_service_odo != null ? Number(st.last_service_odo) : Math.max(0, Number(st.next_due_odo ?? interval) - interval);
      base.push({
        id: syntheticId--,
        vehicle: vid,
        date: st.last_service_date || '',
        item,
        odo: lastOdo,
        interval,
        notice,
        cost: 0,
        currentOdo: curOdo,
        syntheticRule: true,
      });
    }
  }
  return base;
}

// 차량 현재 누적거리: 운행 목록의 최대 도착 km와 서버가 내려준 currentOdo 중 큰 값 사용
export function vehicleCurrentOdo(records, trips, vehicleId) {
  let maxOdo = currentOdo(trips || [], vehicleId);
  for (const r of records || []) {
    const odoVal = r.currentOdo ?? r.current_odo;
    if (r.vehicle === vehicleId && odoVal != null) {
      const n = Number(odoVal);
      if (Number.isFinite(n) && n > maxOdo) maxOdo = n;
    }
  }
  return maxOdo;
}

// 차량별 최신 정비 상태 목록 (교환 필요 → 교환 임박 → 정상 순, 같은 등급은 잔여 거리 오름차순)
export function buildMaintenanceAlerts(records, trips, vehicles) {
  const vehicleMap = vehicles instanceof Map ? vehicles : new Map(vehicles.map((v) => [v.id, v]));
  const odoCache = new Map();
  const odoOf = (vehicleId) => {
    if (!odoCache.has(vehicleId)) odoCache.set(vehicleId, vehicleCurrentOdo(records, trips, vehicleId));
    return odoCache.get(vehicleId);
  };

  return latestMaintenanceByVehicleItem(records)
    .filter((r) => vehicleMap.has(r.vehicle))
    .map((r) => {
      const cur = odoOf(r.vehicle);
      const st = maintenanceStatus(r, cur);
      return {
        ...r,
        key: `${r.vehicle}-${r.item}-${r.id}`,
        vehicleObj: vehicleMap.get(r.vehicle),
        currentOdo: cur,
        ...st,
      };
    })
    .sort((a, b) => (
      (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9)
      || (a.remaining - b.remaining)
      || (a.vehicle - b.vehicle)
      || String(a.item).localeCompare(String(b.item))
    ));
}

export function maintenanceProgress(record, curOdo) {
  const interval = Math.max(1, Number(record?.interval) || 1);
  const elapsed = Math.max(0, (Number(curOdo) || 0) - (Number(record?.odo) || 0));
  const pct = Math.min(100, Math.round((elapsed / interval) * 1000) / 10);
  return { elapsed, pct };
}

export function maintenanceNoticeText(row, includeVehicle = false) {
  const prefix = includeVehicle && row.vehicleObj ? `${row.vehicleObj.model} (${row.vehicleObj.plate}) · ` : '';
  if (row.remaining < 0) {
    return `${prefix}${row.item} 교환 기준을 ${num(Math.abs(row.remaining))} km 초과했습니다.`;
  }
  if (row.remaining === 0) {
    return `${prefix}${row.item} 교환 시점에 도달했습니다.`;
  }
  return `${prefix}${row.item} 교환까지 ${num(row.remaining)} km 남았습니다.`;
}

export function previewMaintenance(odoRaw, intervalRaw, noticeRaw) {
  const odo = Number(odoRaw);
  const interval = Number(intervalRaw);
  const notice = noticeRaw === '' || noticeRaw == null ? 0 : Number(noticeRaw);
  if (!Number.isFinite(odo) || odo < 0 || !Number.isFinite(interval) || interval <= 0 || !Number.isFinite(notice) || notice < 0) {
    return { valid: false, next: null, alertFrom: null };
  }
  const next = Math.trunc(odo) + Math.trunc(interval);
  const alertFrom = next - Math.trunc(notice);
  return { valid: true, next, alertFrom };
}

function parseIntField(raw, label, { min = 0, allowZero = true } = {}) {
  const text = String(raw ?? '').trim();
  if (!text) return { error: `${label}을(를) 입력해 주세요.` };
  const n = Number(text);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return { error: `${label}은(는) 정수로 입력해 주세요.` };
  if (n < min) return { error: `${label}은(는) ${min} 이상이어야 합니다.` };
  if (!allowZero && n === 0) return { error: `${label}은(는) 0보다 커야 합니다.` };
  return { value: n };
}

export function validateMaintenanceForm(form) {
  const errors = {};
  const vehicle = Number(form?.vehicle);
  if (!Number.isInteger(vehicle) || vehicle <= 0) errors.vehicle = '차량을 선택해 주세요.';

  const date = String(form?.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.date = '정비일을 입력해 주세요.';

  const itemChoice = String(form?.itemChoice ?? '').trim();
  const item = itemChoice === CUSTOM_ITEM_VALUE ? String(form?.customItem ?? '').trim() : itemChoice;
  if (!item) errors.item = '정비 항목을 입력해 주세요.';

  const odoRes = parseIntField(form?.odo, '교환 시 누적거리', { min: 0 });
  if (odoRes.error) errors.odo = odoRes.error;

  const costRes = parseIntField(form?.cost, '정비 비용', { min: 0 });
  if (costRes.error) errors.cost = costRes.error;

  const intervalRes = parseIntField(form?.interval, '교환 주기', { min: 1, allowZero: false });
  if (intervalRes.error) errors.interval = intervalRes.error;

  const noticeRes = parseIntField(form?.notice, '사전 알림 기준', { min: 0 });
  if (noticeRes.error) errors.notice = noticeRes.error;

  if (Object.keys(errors).length) return { ok: false, errors, payload: null };

  return {
    ok: true,
    errors: {},
    payload: {
      vehicle,
      date,
      item,
      odo: odoRes.value,
      cost: costRes.value,
      interval: intervalRes.value,
      notice: noticeRes.value,
    },
  };
}
