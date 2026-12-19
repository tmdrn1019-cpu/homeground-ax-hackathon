// 배차 비교 (2건 교환 기반 경제적 배차 시뮬레이션) 화면
// 상단 3단 히어로(기존→추천→예상 절감액)와 바뀌는 출장 목록을 한눈에 보여주고, 하단에서 오피넷 유가·제약 조건을 즉시 검증한다.
import { useState } from 'react';
import {
  Badge,
  Button,
  DataTable,
  Empty,
  Field,
  Icon,
  Input,
  KV,
  Modal,
  Notice,
  Panel,
  Segmented,
  Select,
} from '../../ui.jsx';
import { fmtDate, fmtTime, km, num, won } from '../../lib/format.mjs';
import { errorText } from '../../lib/model.mjs';
import { DEFAULT_FUEL_PRICES, FUEL_TYPES, resolveVehicleSpec } from './operatingCost.mjs';

function formatDeltaWon(delta) {
  if (delta === 0) return '0원';
  return delta < 0 ? `-${won(Math.abs(delta))}` : `+${won(delta)}`;
}

function formatDiffText(diff) {
  if (diff == null || Number.isNaN(Number(diff))) return '변동 정보 없음';
  const n = Number(diff);
  if (n === 0) return '전일 동일';
  return n > 0 ? `전일 +${n.toFixed(1)}원` : `전일 ${n.toFixed(1)}원`;
}

function fmtWindow(trip) {
  if (!trip?.start || !trip?.stop) return '-';
  return `${fmtDate(trip.start)} ${fmtTime(trip.start)} – ${fmtTime(trip.stop)}`;
}

export default function DispatchComparison({
  month,
  onMonthChange,
  dataMode,
  onDataModeChange,
  demoOptions,
  onDemoOptionsChange,
  dispatchResult,
  fuelPrices,
  fuelPriceMode = 'demo',
  onFuelPricesChange,
  fuelRegion = '00',
  onFuelRegionChange,
  liveFuelState = { loading: false, data: null, error: null },
  onRefreshLiveFuel,
  onApplyLiveFuel,
  onConnectOpinetKey,
  vehicles,
  vehicleSpecOverrides,
  onVehicleSpecOverridesChange,
  includePendingReview,
  onIncludePendingReviewChange,
  userMap,
  onBackToMonthly,
}) {
  const [selectedRow, setSelectedRow] = useState(null);
  const [specModalOpen, setSpecModalOpen] = useState(false);
  const [opinetModalOpen, setOpinetModalOpen] = useState(false);
  const [opinetKeyInput, setOpinetKeyInput] = useState('');
  const [opinetBusy, setOpinetBusy] = useState(false);
  const [opinetErr, setOpinetErr] = useState(null);

  const isDemo = dataMode === 'demo';
  const hasSwaps = dispatchResult.changedRows.length > 0;
  const liveFuel = liveFuelState?.data || null;

  const regionOptions = (liveFuel?.regions || [
    { code: '00', name: '전국 평균' },
    { code: '01', name: '서울' },
    { code: '02', name: '경기' },
  ]).map((r) => [r.code, r.name]);

  const appliedPriceSourceLabel =
    fuelPriceMode === 'opinet'
      ? (liveFuel?.live ? `오피넷 실시간 · ${liveFuel.regionName} (${liveFuel.tradeDate})` : `오피넷 공시 참고가 (${liveFuel?.tradeDate || '최근'})`)
      : fuelPriceMode === 'custom'
        ? '관리자 직접 입력'
        : '시연용 기준가';

  // 교환 가능한 출장 기준 비교 (시연 사례: 총 220km · 2건 · 36,267원 -> 26,067원 · 10,200원 / 28.1%)
  const compareBeforeWon = hasSwaps ? dispatchResult.swappedBeforeWon : dispatchResult.totalBeforeWon;
  const compareAfterWon = hasSwaps ? dispatchResult.swappedAfterWon : dispatchResult.totalAfterWon;
  const compareKm = hasSwaps ? dispatchResult.swappedKm : dispatchResult.totalKm;
  const compareCount = hasSwaps ? dispatchResult.swappedTripCount : dispatchResult.eligibleCount;
  const compareSavingsWon = hasSwaps ? dispatchResult.swappedSavingsWon : dispatchResult.savingsWon;
  const compareSavingsPct = hasSwaps ? dispatchResult.swappedSavingsPct : dispatchResult.totalSavingsPct;

  const pctText =
    compareBeforeWon <= 0 || compareSavingsPct == null
      ? '산출 불가'
      : `${compareSavingsPct}%`;

  async function submitOpinetKey(e) {
    e.preventDefault();
    if (!onConnectOpinetKey) return;
    setOpinetBusy(true);
    setOpinetErr(null);
    try {
      await onConnectOpinetKey(opinetKeyInput.trim());
      setOpinetKeyInput('');
      setOpinetModalOpen(false);
    } catch (err) {
      setOpinetErr(err?.message || errorText(err));
    } finally {
      setOpinetBusy(false);
    }
  }

  function updateFuelPrice(key, rawValue) {
    const n = Number(rawValue);
    onFuelPricesChange(
      {
        ...fuelPrices,
        [key]: Number.isFinite(n) && n >= 0 ? Math.round(n) : 0,
        ...(key === 'gasoline' ? { hybrid: Number.isFinite(n) && n >= 0 ? Math.round(n) : 0 } : {}),
      },
      'custom',
    );
  }

  function updateVehicleOverride(vehicleId, patch) {
    const current = vehicleSpecOverrides[vehicleId] || {};
    onVehicleSpecOverridesChange({
      ...vehicleSpecOverrides,
      [vehicleId]: { ...current, ...patch },
    });
  }

  const changedCols = [
    {
      key: 'label',
      label: '같은 시간대의 출장',
      align: 'left',
      width: 185,
      render: (r) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 700, color: 'var(--title)' }}>{r.label}</span>
          <span className="dk-muted" style={{ fontSize: 12 }}>
            {fmtWindow(r.trip)} · {r.trip.destination || '-'}
          </span>
        </div>
      ),
    },
    {
      key: 'beforeVehicle',
      label: '기존 배차',
      width: 130,
      render: (r) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 650, color: 'var(--title)' }}>
            {r.beforeVehicle?.model || `#${r.trip.vehicle}`} {r.beforeSpec?.efficiency}km/L
          </span>
          <span className="dk-muted" style={{ fontSize: 12 }}>{r.beforeVehicle?.plate || ''}</span>
        </div>
      ),
    },
    {
      key: 'beforeCostWon',
      label: '기존 유류비',
      align: 'right',
      width: 108,
      render: (r) => won(r.beforeCostWon),
    },
    {
      key: 'afterVehicle',
      label: '추천 배차',
      width: 130,
      render: (r) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 700, color: 'var(--primary)' }}>
            {r.afterVehicle?.model || '-'} {r.afterSpec?.efficiency}km/L
          </span>
          <span className="dk-muted" style={{ fontSize: 12 }}>{r.afterVehicle?.plate || ''}</span>
        </div>
      ),
    },
    {
      key: 'afterCostWon',
      label: '추천 유류비',
      align: 'right',
      width: 108,
      render: (r) => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{won(r.afterCostWon)}</span>,
    },
    {
      key: 'deltaWon',
      label: '차액',
      align: 'right',
      width: 96,
      render: (r) => (
        <Badge tone={r.deltaWon < 0 ? 'success' : 'warning'}>
          {formatDeltaWon(r.deltaWon)}
        </Badge>
      ),
    },
  ];

  const corpVehicles = vehicles.filter((v) => v.owner == null);
  const selectedSwapMeta = selectedRow
    ? dispatchResult.appliedSwaps.find((s) => s.pairId === selectedRow.pairId)
    : null;

  const constraintItems = [
    {
      key: 'requireTucsonForLongTrip',
      title: '장거리 출장(A)에 투싼 필수 지정',
      desc: '대형 장비 적재 등 전용차 조건 부여 시 교환 추천 제외',
    },
    {
      key: 'conflictMaintenanceOnAvante',
      title: '아반떼 오후 정비 일정 충돌',
      desc: '13:00–16:00 정기 점검 일정과 겹치는 교환 제외',
    },
    {
      key: 'conflictReservationOnAvante',
      title: '아반떼 타 확정 예약 충돌',
      desc: '13:30–16:00 타인 확정 예약과 겹치는 교환 제외',
    },
  ];

  return (
    <>
      {/* 단일 통합 툴바 */}
      <Panel className="dk-op-toolbar">
        <div className="dk-op-toolbar-group">
          <div className="dk-op-month-box">
            <Icon name="calendar" size={18} />
            <Input
              type="month"
              aria-label="조회 월"
              value={month}
              onChange={(e) => {
                if (e.target.value && onMonthChange) onMonthChange(e.target.value);
              }}
            />
          </div>
          <Segmented
            value={dataMode}
            onChange={onDataModeChange}
            options={[
              ['demo', '시연 사례 (가상)'],
              ['live', '실제 운행 데이터'],
            ]}
          />
        </div>

        <div className="dk-op-toolbar-group">
          <Button variant="secondary" className="dk-btn-sm" onClick={() => setSpecModalOpen(true)}>
            <Icon name="tool" size={15} />연비·유가 상세
          </Button>
          <Button variant="ghost" className="dk-btn-sm" onClick={onBackToMonthly}>
            월간 운영비로
          </Button>
        </div>
      </Panel>

      {/* 3단 히어로 비교 (기존 → 추천 → 예상 절감액) */}
      <Panel>
        <div className="dk-op-hero">
          <div className="dk-op-hero-box">
            <div className="dk-op-kpi-head">
              <span className="dk-op-kpi-label"><Icon name="car" size={15} />기존 배차 추정 유류비</span>
              <Badge tone="neutral">변경 전</Badge>
            </div>
            <div className="dk-op-compare-val">{won(compareBeforeWon)}</div>
            <span className="dk-op-kpi-sub">
              {hasSwaps
                ? `교환 대상 ${num(compareCount)}건 · 총 ${km(compareKm)}`
                : `검토 완료 법인차 ${num(compareCount)}건 · 총 ${km(compareKm)}`}
            </span>
          </div>

          <div className="dk-op-hero-arrow" aria-hidden="true">→</div>

          <div className="dk-op-hero-box is-after">
            <div className="dk-op-kpi-head">
              <span className="dk-op-kpi-label"><Icon name="check" size={15} />추천 배차 추정 유류비</span>
              <Badge tone={compareSavingsWon > 0 ? 'info' : 'neutral'}>
                {compareSavingsWon > 0 ? '2건 교환안' : '변경 없음'}
              </Badge>
            </div>
            <div className="dk-op-compare-val" style={{ color: 'var(--primary)' }}>
              {won(compareAfterWon)}
            </div>
            <span className="dk-op-kpi-sub">
              {num(compareCount)}건 동일 수행 · 총 {km(compareKm)} 유지
            </span>
          </div>

          <div className="dk-op-hero-box is-saving">
            <div className="dk-op-kpi-head">
              <span className="dk-op-kpi-label" style={{ color: 'var(--primary)' }}>
                <Icon name="wallet" size={15} />교환 가능한 출장 기준 예상 절감액
              </span>
              <Badge tone="info">추정액</Badge>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
              <span className="dk-op-compare-val" style={{ color: 'var(--primary)' }}>
                {won(compareSavingsWon)}
              </span>
              <Badge tone={compareSavingsWon > 0 ? 'success' : 'neutral'}>
                {pctText === '산출 불가' ? '절감률 산출 불가' : `${pctText} 절감`}
              </Badge>
            </div>
            <span className="dk-op-kpi-sub" style={{ color: 'var(--text)' }}>
              원본 예약 미변경 시뮬레이션 · 합산 후 원 단위 반올림
            </span>
          </div>
        </div>

        <div className="dk-op-hero-meta">
          <span>
            적용 유가: <strong style={{ color: 'var(--title)' }}>휘발유 {won(fuelPrices.gasoline)}/L · 경유 {won(fuelPrices.diesel)}/L</strong> ({appliedPriceSourceLabel})
          </span>
          <span>
            월 전체 유효 법인차 {num(dispatchResult.eligibleCount)}건 ({km(dispatchResult.totalKm)}):{' '}
            <strong style={{ color: 'var(--title)' }}>{won(dispatchResult.totalBeforeWon)} → {won(dispatchResult.totalAfterWon)}</strong>
          </span>
        </div>
      </Panel>

      {/* 바뀌는 출장 목록 — 히어로 바로 아래 배치해 첫 화면에서 바로 확인 */}
      <Panel
        title="배차 변경 대상 출장"
        icon="doc"
        actions={<span className="dk-muted" style={{ fontSize: 13 }}>바뀌는 출장만 표시 · 행 클릭 시 시간대·연비·산출식 상세</span>}
      >
        {hasSwaps ? (
          <>
            <DataTable
              columns={changedCols}
              rows={dispatchResult.changedRows}
              rowKey={(r) => r.id}
              onRowClick={(r) => setSelectedRow(r)}
              maxHeight={380}
            />
            <div className="dk-op-total-bar">
              <div>
                <span style={{ fontWeight: 700, color: 'var(--title)' }}>
                  총 {km(dispatchResult.swappedKm)} · {num(dispatchResult.swappedTripCount)}건 수행
                </span>
                <span className="dk-muted" style={{ marginLeft: 10, fontSize: 13 }}>
                  기존 {won(dispatchResult.swappedBeforeWon)} → 추천 {won(dispatchResult.swappedAfterWon)}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="dk-big">{won(dispatchResult.swappedSavingsWon)} 절감</span>
                <Badge tone="success">{pctText}</Badge>
              </div>
            </div>
          </>
        ) : (
          <Notice tone="info">
            현재 조건에서 제약 없이 서로 바꿔 유류비를 줄일 수 있는 출장 쌍이 없습니다.
            {dispatchResult.blockedPairs.length > 0
              ? ' 아래 제약 조건 차단 내역에서 제외 사유를 확인할 수 있습니다.'
              : ' 같은 사업장에서 시간이 겹치는 두 법인차 출장이 있을 때 교환 후보가 탐지됩니다.'}
          </Notice>
        )}
      </Panel>

      {/* 2열 인터랙티브 컨트롤: 좌 오피넷 실시간 유가 연동 | 우 제약 조건 검증 */}
      <div className="dk-grid dk-grid-2">
        <Panel
          title="실시간 유가 연동 (오피넷 API)"
          icon="fuel"
          actions={(
            <div className="dk-actions" style={{ gap: 8 }}>
              <Badge tone={liveFuel?.live ? 'success' : 'warning'}>
                {liveFuelState?.loading
                  ? '조회 중...'
                  : (liveFuel?.live ? `실시간 · ${liveFuel.regionName}` : '참고가 (키 미설정)')}
              </Badge>
              {onConnectOpinetKey && (
                <Button variant="ghost" className="dk-btn-sm" onClick={() => { setOpinetErr(null); setOpinetModalOpen(true); }}>
                  API 키 연결
                </Button>
              )}
            </div>
          )}
        >
          {liveFuel?.prices && (
            <div className="dk-op-ticker-grid">
              <div className="dk-op-price-chip">
                <span className="dk-muted" style={{ fontSize: 12 }}>휘발유 (B027)</span>
                <span className="dk-op-price-chip-val">
                  {num(liveFuel.exactPrices?.gasoline ?? liveFuel.prices.gasoline)}원/L
                </span>
                <span className="dk-muted" style={{ fontSize: 12 }}>{formatDiffText(liveFuel.diffs?.gasoline)}</span>
              </div>
              <div className="dk-op-price-chip">
                <span className="dk-muted" style={{ fontSize: 12 }}>경유 (D047)</span>
                <span className="dk-op-price-chip-val">
                  {num(liveFuel.exactPrices?.diesel ?? liveFuel.prices.diesel)}원/L
                </span>
                <span className="dk-muted" style={{ fontSize: 12 }}>{formatDiffText(liveFuel.diffs?.diesel)}</span>
              </div>
              <div className="dk-op-price-chip">
                <span className="dk-muted" style={{ fontSize: 12 }}>LPG (K015)</span>
                <span className="dk-op-price-chip-val">
                  {num(liveFuel.exactPrices?.lpg ?? liveFuel.prices.lpg)}원/L
                </span>
                <span className="dk-muted" style={{ fontSize: 12 }}>기준일 {liveFuel.tradeDate || '-'}</span>
              </div>
            </div>
          )}

          <div className="dk-actions" style={{ gap: 8 }}>
            <div style={{ width: 136 }}>
              <select
                className="dk-input dk-input-sm"
                value={fuelRegion}
                onChange={(e) => onFuelRegionChange?.(e.target.value || '00')}
                aria-label="오피넷 유가 조회 지역"
              >
                {regionOptions.map(([v, label]) => (
                  <option key={v} value={v}>{label}</option>
                ))}
              </select>
            </div>
            {onApplyLiveFuel && (
              <Button
                variant={fuelPriceMode === 'opinet' ? 'secondary' : 'primary'}
                className="dk-btn-sm"
                disabled={liveFuelState?.loading}
                onClick={onApplyLiveFuel}
              >
                {fuelPriceMode === 'opinet' ? '오피넷 적용 중' : '오피넷 유가 적용'}
              </Button>
            )}
            {onRefreshLiveFuel && (
              <Button
                variant="ghost"
                className="dk-btn-sm"
                disabled={liveFuelState?.loading}
                onClick={onRefreshLiveFuel}
              >
                새로고침
              </Button>
            )}
            <Button
              variant="ghost"
              className="dk-btn-sm"
              onClick={() => onFuelPricesChange({ ...DEFAULT_FUEL_PRICES }, 'demo')}
            >
              기본가 1,700원
            </Button>
          </div>

          <div className="dk-grid dk-grid-2" style={{ gap: 12 }}>
            <Field label="휘발유 단가 (원/L)">
              <Input
                className="dk-input dk-input-sm"
                type="number"
                min="0"
                step="10"
                value={fuelPrices.gasoline ?? 1700}
                onChange={(e) => updateFuelPrice('gasoline', e.target.value)}
              />
            </Field>
            <Field label="경유 단가 (원/L)">
              <Input
                className="dk-input dk-input-sm"
                type="number"
                min="0"
                step="10"
                value={fuelPrices.diesel ?? 1580}
                onChange={(e) => updateFuelPrice('diesel', e.target.value)}
              />
            </Field>
          </div>
        </Panel>

        <Panel
          title={isDemo ? '제약 조건 시뮬레이션 검증' : '실제 운행 집계 옵션'}
          icon="alert"
          actions={isDemo && (
            <Button
              variant="ghost"
              className="dk-btn-sm"
              onClick={() =>
                onDemoOptionsChange({
                  requireTucsonForLongTrip: false,
                  conflictMaintenanceOnAvante: false,
                  conflictReservationOnAvante: false,
                })
              }
            >
              제약 모두 해제
            </Button>
          )}
        >
          {isDemo ? (
            <div className="dk-op-toggle-list">
              {constraintItems.map((item) => {
                const active = Boolean(demoOptions[item.key]);
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`dk-op-toggle-card ${active ? 'is-on' : ''}`}
                    aria-pressed={active}
                    onClick={() =>
                      onDemoOptionsChange({
                        ...demoOptions,
                        [item.key]: !active,
                      })
                    }
                  >
                    <div>
                      <span className="dk-op-toggle-title">{item.title}</span>
                      <span className="dk-op-toggle-desc">{item.desc}</span>
                    </div>
                    <span className="dk-op-switch-pill">{active ? '적용 중' : '해제'}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <label className="dk-check-row">
                <input
                  type="checkbox"
                  checked={includePendingReview}
                  onChange={(e) => onIncludePendingReviewChange(e.target.checked)}
                />
                <span>관리자 검토 미완료 운행 포함 (기본: 검토 완료 ODO만 반영)</span>
              </label>
              <Notice tone="info">
                실제 운행 데이터 모드에서는 같은 사업장에서 출발하고 시간이 겹치는 법인차 출장을 자동 탐색합니다.
                정비 일정·타 예약·정원·연비 누락 건은 자동으로 안전하게 걸러냅니다.
              </Notice>
            </div>
          )}
        </Panel>
      </div>

      {/* 하단 2열: 제약 차단 · 계산 제외 사유 */}
      <div className="dk-grid dk-grid-2">
        <Panel title="제약 조건으로 제외된 교환 후보 · 검토 대상" icon="alert">
          {dispatchResult.blockedPairs.length === 0 && dispatchResult.reviewNeeded.length === 0 ? (
            <Empty text="제약 조건으로 차단되거나 검토가 필요한 교환 후보가 없습니다." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {dispatchResult.blockedPairs.map((b, idx) => (
                <div key={`blk-${b.tripA.id}-${b.tripB.id}-${idx}`} className="dk-op-note-row">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, color: 'var(--title)' }}>
                      {b.tripA.label || b.tripA.destination} ↔ {b.tripB.label || b.tripB.destination}
                    </span>
                    <Badge tone="danger">{b.reason}</Badge>
                  </div>
                  <div className="dk-muted" style={{ fontSize: 13 }}>
                    {b.detail || '교환 조건 미충족'} · 제약 없을 시 잠재 절감 {won(b.potentialSaving)}
                  </div>
                </div>
              ))}
              {dispatchResult.reviewNeeded.map((r, idx) => (
                <div key={`rev-${r.tripA.id}-${r.tripB.id}-${idx}`} className="dk-op-note-row">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, color: 'var(--title)' }}>
                      {r.tripA.label || r.tripA.destination} ↔ {r.tripB.label || r.tripB.destination}
                    </span>
                    <Badge tone="warning">검토 대상</Badge>
                  </div>
                  <div className="dk-muted" style={{ fontSize: 13 }}>
                    {r.reason} · 잠재 절감 {won(r.potentialSaving)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          title="계산 제외 운행 현황"
          icon="search"
          actions={(
            <div className="dk-badges">
              {dispatchResult.excludedSummary.length > 0 ? (
                dispatchResult.excludedSummary.map((s) => (
                  <Badge key={s.reason} tone="warning">{s.reason} {num(s.count)}건</Badge>
                ))
              ) : (
                <Badge tone="success">제외 0건</Badge>
              )}
            </div>
          )}
        >
          {dispatchResult.excluded.length === 0 ? (
            <Empty text="거리 역전, 미확인 ODO, 0 km, 연비 누락으로 제외된 법인차 운행이 없습니다." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {dispatchResult.excluded.slice(0, 8).map((item) => (
                <div key={item.trip.id} className="dk-op-note-row">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontWeight: 650, color: 'var(--title)', fontSize: 14 }}>
                      운행 #{item.trip.id} · {item.trip.destination || '-'} ({fmtDate(item.trip.start)})
                    </span>
                    <Badge tone="warning">{item.reason}</Badge>
                  </div>
                  <span className="dk-muted" style={{ fontSize: 13 }}>{item.detail}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* 행 클릭 시 열리는 배차 변경 상세 근거 모달 */}
      {selectedRow && (
        <Modal
          title={`배차 변경 상세 · ${selectedRow.label}`}
          wide
          onClose={() => setSelectedRow(null)}
          footer={<Button variant="primary" onClick={() => setSelectedRow(null)}>닫기</Button>}
        >
          <Notice tone="info">
            시뮬레이션 결과입니다. 원본 예약과 운행 기록은 변경되지 않으며, 동일 유가 기준으로 전후 예상 유류비만 비교합니다.
          </Notice>

          <div className="dk-grid dk-grid-2">
            <Panel title="출장 및 교환 가능 시간대" icon="calendar">
              <KV
                items={[
                  ['출장명 / 목적지', `${selectedRow.label} · ${selectedRow.trip.destination || '-'}`, 'doc'],
                  ['운전자', userMap.get(selectedRow.trip.driver)?.name || `운전자 #${selectedRow.trip.driver}`, 'user'],
                  ['배정 가능 시간대', fmtWindow(selectedRow.trip), 'clock'],
                  ['출발 사업장 · 탑승', `${selectedRow.trip.site || '본사'} · ${selectedRow.trip.passengers || 1}명`, 'parking'],
                  ['확인된 주행거리', `${km(selectedRow.distanceKm)} (${num(selectedRow.trip.odo1)} → ${num(selectedRow.trip.odo2)})`, 'gauge', true],
                ]}
              />
            </Panel>

            <Panel title="교환 상대 출장" icon="car">
              {selectedRow.partnerTrip ? (
                <KV
                  items={[
                    ['상대 출장', `${selectedRow.partnerTrip.label || selectedRow.partnerTrip.destination}`, 'doc'],
                    ['상대 시간대', fmtWindow(selectedRow.partnerTrip), 'clock'],
                    ['상대 주행거리', km(selectedRow.partnerTrip.distanceKm), 'gauge'],
                    ['2건 교환 순절감액', selectedSwapMeta ? won(selectedSwapMeta.savingWon) : '-', 'wallet', true],
                  ]}
                />
              ) : (
                <Empty text="상대 출장 정보 없음" />
              )}
            </Panel>
          </div>

          <div className="dk-grid dk-grid-2">
            <Panel title="기존 배차 산출식" icon="fuel">
              <KV
                items={[
                  ['차량', `${selectedRow.beforeVehicle?.model || '-'} · ${selectedRow.beforeVehicle?.plate || ''}`, 'car'],
                  ['유종 · 기준연비', `${FUEL_TYPES[selectedRow.beforeSpec.fuelType]?.label || selectedRow.beforeSpec.fuelType} · ${selectedRow.beforeSpec.efficiency} km/L`, 'gauge'],
                  ['적용 유가', `${won(selectedRow.beforeFuelPrice)} (${FUEL_TYPES[selectedRow.beforeSpec.fuelType]?.unit || '원/L'})`, 'wallet'],
                  ['계산식', `${selectedRow.distanceKm} km ÷ ${selectedRow.beforeSpec.efficiency} × ${num(selectedRow.beforeFuelPrice)}원`, 'doc'],
                  ['추정 유류비', won(selectedRow.beforeCostWon), 'fuel', true],
                ]}
              />
            </Panel>

            <Panel title="추천 배차 산출식" icon="check">
              <KV
                items={[
                  ['차량', `${selectedRow.afterVehicle?.model || '-'} · ${selectedRow.afterVehicle?.plate || ''}`, 'car'],
                  ['유종 · 기준연비', `${FUEL_TYPES[selectedRow.afterSpec.fuelType]?.label || selectedRow.afterSpec.fuelType} · ${selectedRow.afterSpec.efficiency} km/L`, 'gauge'],
                  ['적용 유가', `${won(selectedRow.afterFuelPrice)} (${FUEL_TYPES[selectedRow.afterSpec.fuelType]?.unit || '원/L'})`, 'wallet'],
                  ['계산식', `${selectedRow.distanceKm} km ÷ ${selectedRow.afterSpec.efficiency} × ${num(selectedRow.afterFuelPrice)}원`, 'doc'],
                  ['추정 유류비 (차액)', `${won(selectedRow.afterCostWon)} (${formatDeltaWon(selectedRow.deltaWon)})`, 'fuel', true],
                ]}
              />
            </Panel>
          </div>
        </Modal>
      )}

      {/* 유가 및 차량 기준연비 설정 모달 */}
      {specModalOpen && (
        <Modal
          title="유종별 단가 및 법인차 기준연비 설정"
          wide
          onClose={() => setSpecModalOpen(false)}
          footer={(
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  onFuelPricesChange({ ...DEFAULT_FUEL_PRICES }, 'demo');
                  onVehicleSpecOverridesChange({});
                }}
              >
                모두 기본값 복원
              </Button>
              <Button variant="primary" onClick={() => setSpecModalOpen(false)}>적용 닫기</Button>
            </>
          )}
        >
          <Panel title="유종별 기준 단가 (시뮬레이션 적용)" icon="fuel">
            <div className="dk-filters">
              {Object.entries(FUEL_TYPES).map(([key, meta]) => (
                <Field key={key} label={`${meta.label} (${meta.unit})`}>
                  <Input
                    type="number"
                    min="0"
                    step="10"
                    value={fuelPrices[key] ?? meta.defaultPrice}
                    onChange={(e) => updateFuelPrice(key, e.target.value)}
                  />
                </Field>
              ))}
            </div>
          </Panel>

          <Panel title="법인차량 기준연비 · 정원 · 사업장" icon="car">
            {corpVehicles.length === 0 ? (
              <Empty text="등록된 법인차량이 없습니다." />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {corpVehicles.map((v) => {
                  const spec = resolveVehicleSpec(v, vehicleSpecOverrides);
                  return (
                    <div key={v.id} className="dk-op-spec-row">
                      <div style={{ minWidth: 160 }}>
                        <div style={{ fontWeight: 700, color: 'var(--title)' }}>{v.model}</div>
                        <div className="dk-muted">{v.plate} · {spec.specSource}</div>
                      </div>
                      <Field label="유종">
                        <Select
                          value={spec.fuelType}
                          onChange={(val) => updateVehicleOverride(v.id, { fuelType: val || 'gasoline' })}
                          options={Object.entries(FUEL_TYPES).map(([k, m]) => [k, m.label])}
                        />
                      </Field>
                      <Field label="기준연비 (km/L)">
                        <Input
                          type="number"
                          min="0"
                          step="0.1"
                          value={spec.efficiency ?? ''}
                          placeholder="미등록"
                          onChange={(e) =>
                            updateVehicleOverride(v.id, {
                              efficiency: e.target.value === '' ? null : Number(e.target.value),
                            })
                          }
                        />
                      </Field>
                      <Field label="정원 (인)">
                        <Input
                          type="number"
                          min="1"
                          max="15"
                          value={spec.seats ?? 5}
                          onChange={(e) => updateVehicleOverride(v.id, { seats: Number(e.target.value) || 5 })}
                        />
                      </Field>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </Modal>
      )}

      {/* 오피넷 실시간 API 키 연결 모달 */}
      {opinetModalOpen && (
        <Modal
          title="한국석유공사 오피넷(Opinet) 실시간 유가 API 연결"
          onClose={() => setOpinetModalOpen(false)}
          footer={(
            <>
              {liveFuel?.configured && (
                <Button
                  variant="ghost"
                  disabled={opinetBusy}
                  onClick={async () => {
                    setOpinetBusy(true);
                    setOpinetErr(null);
                    try {
                      await onConnectOpinetKey('');
                      setOpinetModalOpen(false);
                    } catch (err) {
                      setOpinetErr(err?.message || errorText(err));
                    } finally {
                      setOpinetBusy(false);
                    }
                  }}
                >
                  연결 해제
                </Button>
              )}
              <Button variant="secondary" onClick={() => setOpinetModalOpen(false)}>닫기</Button>
              <Button type="submit" form="dk-opinet-key-form" variant="primary" disabled={opinetBusy || !opinetKeyInput.trim()}>
                {opinetBusy ? '실시간 검증 중...' : '실시간 검증 및 연결'}
              </Button>
            </>
          )}
        >
          <form id="dk-opinet-key-form" onSubmit={submitOpinetKey} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Notice tone="info">
              한국석유공사 오피넷 오픈 API(<code>avgAllPrice.do</code> / <code>avgSidoPrice.do</code>)는 무료 회원가입 후 즉시 발급됩니다.
              인증키는 서버 메모리에서만 사용되며 브라우저나 소스코드에 저장되지 않습니다.
            </Notice>

            <KV
              items={[
                ['현재 상태', liveFuel?.live ? `연동 완료 (${liveFuel.tradeDate} 기준)` : '미연동 (참고 기준가 사용 중)', 'fuel'],
                ['무료 키 발급 안내', 'opinet.co.kr → 유가관련정보 → 유가정보 API 신청', 'doc'],
                ['서버 영구 설정', '.env 파일에 OPINET_API_KEY=발급키 추가', 'tool'],
              ]}
            />

            <Field label="오피넷 오픈 API 인증키 (F로 시작하는 문자열)" icon="tool" error={opinetErr}>
              <Input
                type="password"
                autoComplete="off"
                placeholder="예: F250620000"
                value={opinetKeyInput}
                onChange={(e) => setOpinetKeyInput(e.target.value)}
              />
            </Field>
          </form>
        </Modal>
      )}
    </>
  );
}
