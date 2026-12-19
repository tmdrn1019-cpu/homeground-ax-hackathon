// AI 에이전트 (관리자 메뉴) — 운영비·배차·운행 검토 질문을 대화로 처리. 설정은 운영 통계 화면이 저장한 값을 그대로 쓴다.
import { useMemo } from 'react';
import { useDesktop, PageHead } from '../ui.jsx';
import { todayKst, shiftMonth } from '../lib/format.mjs';
import { DEFAULT_FUEL_PRICES, STORAGE_KEYS, readStoredJson } from './ops/operatingCost.mjs';
import { buildFinanceChatSettings } from './ops/financeSnapshot.mjs';
import FinanceAgent from './ops/FinanceAgent.jsx';

const STATS_VIEW_KEY = 'drive_stats_view_v1'; // Stats.jsx가 첫 탭으로 읽고 지운다

export default function AiAgent() {
  const { api, go } = useDesktop();
  const month = todayKst().slice(0, 7);

  const settings = useMemo(() => buildFinanceChatSettings({
    mode: 'demo', // 운영 통계 기본값과 같음
    fuelPriceMode: readStoredJson(STORAGE_KEYS.fuelPriceMode, 'demo'),
    fuelRegion: readStoredJson(STORAGE_KEYS.fuelRegion, '00'),
    fuelPrices: { ...DEFAULT_FUEL_PRICES, ...readStoredJson(STORAGE_KEYS.fuelPrices, {}) },
    vehicleSpecOverrides: readStoredJson(STORAGE_KEYS.vehicleSpecs, {}),
    prevManualCosts: readStoredJson(`${STORAGE_KEYS.manualCostsPrefix}${shiftMonth(month, -1)}`, null),
  }), [month]);

  function handleAction(action) {
    if (!action) return;
    if (action.tab === 'dispatch' || action.tab === 'monthly') {
      sessionStorage.setItem(STATS_VIEW_KEY, action.tab === 'dispatch' ? 'dispatch' : 'monthly-cost');
      go('adm-stats');
    } else if (action.tab === 'review') {
      if (action.tripId != null) go('adm-trip', { id: Number(action.tripId) });
      else go('adm-trips');
    } else if (action.tab === 'reservation') {
      go('adm-reservations');
    }
  }

  return (
    <>
      <PageHead title="AI 에이전트" icon="chart" />
      <FinanceAgent api={api} month={month} settings={settings} onAction={handleAction} />
    </>
  );
}
