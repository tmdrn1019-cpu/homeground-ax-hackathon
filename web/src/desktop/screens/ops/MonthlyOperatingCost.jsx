// 월간 차량운영비 관리 화면 (운영 통계 → 월간 운영비)
// 실측 · 관리자 입력 · 시연용 가상 · 추정액을 명확히 구분하고, 항목 클릭 시 우측에서 즉시 차량·기록 근거를 보여준다.
import { useEffect, useState } from 'react';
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
} from '../../ui.jsx';
import { fmtDate, km, monthLabel, num, won } from '../../lib/format.mjs';
import { MetricBar } from './widgets.jsx';

function sourceTone(tag) {
  if (!tag) return 'neutral';
  if (tag.includes('추정')) return 'info';
  if (tag.includes('시연용 가상')) return 'warning';
  if (tag.includes('실측')) return 'success';
  if (tag.includes('관리자 입력')) return 'info';
  return 'neutral';
}

function shortSourceLabel(tag) {
  if (!tag) return '-';
  if (tag.includes('시연용 가상')) return '시연용 가상';
  if (tag.includes('실측 + 관리자 입력')) return '실측 · 입력';
  if (tag.includes('실측')) return '실측';
  if (tag.includes('관리자 입력')) return '관리자 입력';
  return tag;
}

function formatSignedWon(delta) {
  if (delta == null) return '기준 없음';
  if (delta === 0) return '0원';
  const sign = delta > 0 ? '+' : '-';
  return `${sign}${won(Math.abs(delta))}`;
}

export default function MonthlyOperatingCost({
  month,
  onMonthChange,
  dataMode,
  onDataModeChange,
  costSummary,
  dispatchResult,
  manualCosts,
  onSaveManualCosts,
  onResetDemoManualCosts,
  onOpenDispatch,
}) {
  const [selectedKey, setSelectedKey] = useState('corporateFuel');
  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState({
    leaseInsurance: '',
    tollParkingExtra: '',
    maintenanceExtra: '',
    prevMonthTotal: '',
  });

  useEffect(() => {
    setDraft({
      leaseInsurance: manualCosts?.leaseInsurance ?? '',
      tollParkingExtra: manualCosts?.tollParkingExtra ?? '',
      maintenanceExtra: manualCosts?.maintenanceExtra ?? '',
      prevMonthTotal: manualCosts?.prevMonthTotal ?? '',
    });
  }, [manualCosts, editOpen]);

  const selectedCategory =
    costSummary.categories.find((c) => c.key === selectedKey) || costSummary.categories[0] || null;

  const isDemo = dataMode === 'demo';
  const totalForBar = costSummary.totalOperatingCost || 1;

  function openEditModal() {
    setDraft({
      leaseInsurance: manualCosts?.leaseInsurance ?? '',
      tollParkingExtra: manualCosts?.tollParkingExtra ?? '',
      maintenanceExtra: manualCosts?.maintenanceExtra ?? '',
      prevMonthTotal: manualCosts?.prevMonthTotal ?? '',
    });
    setEditOpen(true);
  }

  function handleSaveDraft(e) {
    e.preventDefault();
    const parseOpt = (v) => {
      const s = String(v ?? '').trim();
      if (s === '') return '';
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? Math.round(n) : '';
    };
    onSaveManualCosts({
      leaseInsurance: parseOpt(draft.leaseInsurance),
      tollParkingExtra: parseOpt(draft.tollParkingExtra),
      maintenanceExtra: parseOpt(draft.maintenanceExtra),
      prevMonthTotal: parseOpt(draft.prevMonthTotal),
    });
    setEditOpen(false);
  }

  const categoryCols = [
    {
      key: 'label',
      label: '비용 항목',
      align: 'left',
      width: 170,
      render: (r) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, whiteSpace: 'normal', lineHeight: '18px' }}>
          <span style={{ fontWeight: 700, color: 'var(--title)' }}>{r.label}</span>
          <span className="dk-muted" style={{ fontSize: 12 }}>{r.note}</span>
        </div>
      ),
    },
    {
      key: 'sourceTag',
      label: '출처',
      width: 92,
      render: (r) => <Badge tone={sourceTone(r.sourceTag)}>{shortSourceLabel(r.sourceTag)}</Badge>,
    },
    {
      key: 'amount',
      label: '금액',
      align: 'right',
      width: 106,
      render: (r) => (
        r.missing ? (
          <Badge tone="warning">미입력</Badge>
        ) : (
          <span style={{ fontWeight: 750, color: 'var(--title)' }}>{won(r.amount)}</span>
        )
      ),
    },
    {
      key: 'records',
      label: '근거',
      align: 'right',
      width: 56,
      render: (r) => (
        <span className="dk-strong" style={{ fontSize: 13 }}>
          {r.records.length > 0 ? `${num(r.records.length)}건` : '-'}
        </span>
      ),
    },
  ];

  const deltaTone =
    costSummary.prevDelta == null
      ? 'neutral'
      : costSummary.prevDelta <= 0
        ? 'success'
        : 'warning';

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
          <Button variant="secondary" className="dk-btn-sm" onClick={openEditModal}>
            <Icon name="edit" size={16} />월간 비용 입력
          </Button>
          <Button variant="primary" className="dk-btn-sm" onClick={onOpenDispatch}>
            <Icon name="fuel" size={16} />배차 비교 보기
          </Button>
        </div>
      </Panel>

      {costSummary.isPartial && (
        <Notice tone="warning">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <span>
              미입력 항목이 있어 현재 금액은 <strong>입력된 비용 합계</strong>입니다. (미입력:{' '}
              {costSummary.missingItems.join(', ')})
            </span>
            <Button variant="secondary" className="dk-btn-sm" onClick={openEditModal}>
              비용 입력하기
            </Button>
          </div>
        </Notice>
      )}

      {/* 4열 요약 KPI */}
      <div className="dk-grid dk-grid-4">
        <Panel className="dk-op-kpi-card">
          <div className="dk-op-kpi">
            <div className="dk-op-kpi-head">
              <span className="dk-op-kpi-label"><Icon name="wallet" size={15} />{costSummary.totalLabel}</span>
              <Badge tone={costSummary.isPartial ? 'warning' : (isDemo ? 'warning' : 'success')}>
                {costSummary.isPartial ? '부분 합계' : (isDemo ? '시연용 가상' : '실측·입력')}
              </Badge>
            </div>
            <div className="dk-op-kpi-num is-primary">{won(costSummary.totalOperatingCost)}</div>
            <div className="dk-op-kpi-foot">
              <span className="dk-op-kpi-sub">
                법인 {won(costSummary.corporateOperatingCost)} · 개인 {won(costSummary.personalReimbursement)}
              </span>
            </div>
          </div>
        </Panel>

        <Panel className="dk-op-kpi-card">
          <div className="dk-op-kpi">
            <div className="dk-op-kpi-head">
              <span className="dk-op-kpi-label"><Icon name="chart" size={15} />전월 대비 증감액</span>
              <Badge tone={deltaTone}>
                {costSummary.prevDeltaPct != null
                  ? `${costSummary.prevDeltaPct > 0 ? '+' : ''}${costSummary.prevDeltaPct}%`
                  : '비교 없음'}
              </Badge>
            </div>
            <div className={`dk-op-kpi-num ${costSummary.prevDelta != null && costSummary.prevDelta < 0 ? 'is-ok' : ''}`}>
              {formatSignedWon(costSummary.prevDelta)}
            </div>
            <div className="dk-op-kpi-foot">
              <span className="dk-op-kpi-sub">
                {costSummary.prevTotal != null
                  ? `전월 기준 ${won(costSummary.prevTotal)}`
                  : '월간 비용 입력에서 전월 합계 설정'}
              </span>
            </div>
          </div>
        </Panel>

        <Panel className="dk-op-kpi-card">
          <div className="dk-op-kpi">
            <div className="dk-op-kpi-head">
              <span className="dk-op-kpi-label"><Icon name="gauge" size={15} />법인차 km당 비용</span>
              <Badge tone="neutral">개인차 제외</Badge>
            </div>
            <div className="dk-op-kpi-num is-primary">
              {costSummary.costPerKm != null ? `${num(costSummary.costPerKm)}원/km` : '산출 불가'}
            </div>
            <div className="dk-op-kpi-foot">
              <span className="dk-op-kpi-sub">
                {costSummary.corporateKm > 0
                  ? `${won(costSummary.corporateOperatingCost)} ÷ ${km(costSummary.corporateKm)}`
                  : '유효 주행거리(0km 초과) 없음'}
              </span>
            </div>
          </div>
        </Panel>

        <Panel className="dk-op-kpi-card dk-op-kpi-highlight">
          <div className="dk-op-kpi">
            <div className="dk-op-kpi-head">
              <span className="dk-op-kpi-label"><Icon name="fuel" size={15} />배차 변경 절감 유류비</span>
              <Badge tone="info">추정액</Badge>
            </div>
            <div className="dk-op-kpi-num is-primary">
              {won(dispatchResult.swappedSavingsWon)}
              {dispatchResult.swappedSavingsPct != null && (
                <span style={{ fontSize: 15, fontWeight: 750, marginLeft: 6, color: 'var(--ok)' }}>
                  ({dispatchResult.swappedSavingsPct}%)
                </span>
              )}
            </div>
            <div className="dk-op-kpi-foot">
              <span className="dk-op-kpi-sub">
                {dispatchResult.swappedTripCount > 0
                  ? `교환 가능 ${dispatchResult.swappedTripCount}건 · ${km(dispatchResult.swappedKm)}`
                  : '교환 가능 출장 없음'}
              </span>
              <button type="button" className="dk-op-link-btn" onClick={onOpenDispatch}>
                배차 비교 →
              </button>
            </div>
          </div>
        </Panel>
      </div>

      {/* 좌: 항목별 집계 표 / 우: 선택한 항목의 산출 근거 즉시 표시 */}
      <div className="dk-grid dk-grid-cost">
        <Panel
          title="월 비용 항목별 집계"
          icon="doc"
          className="dk-op-cost-table"
          actions={<span className="dk-muted" style={{ fontSize: 13 }}>항목 클릭 시 우측에 근거 표시</span>}
        >
          <DataTable
            columns={categoryCols}
            rows={costSummary.categories}
            rowKey={(r) => r.key}
            selectedKey={selectedCategory?.key}
            onRowClick={(r) => setSelectedKey(r.key)}
            maxHeight={600}
          />
          <div className="dk-op-total-bar">
            <div>
              <span style={{ fontWeight: 700, color: 'var(--title)' }}>{costSummary.totalLabel}</span>
              <span className="dk-muted" style={{ marginLeft: 8, fontSize: 13 }}>
                {monthLabel(month)} · 법인차 소계 {won(costSummary.corporateOperatingCost)}
              </span>
            </div>
            <div className="dk-big">{won(costSummary.totalOperatingCost)}</div>
          </div>
        </Panel>

        <Panel
          title={selectedCategory ? `산출 근거 · ${selectedCategory.label.replace(' 및 보험료 월 환산액', '·보험')}` : '산출 근거 상세'}
          icon="search"
          actions={selectedCategory && (
            <div className="dk-actions" style={{ gap: 8 }}>
              <Badge tone={sourceTone(selectedCategory.sourceTag)}>{shortSourceLabel(selectedCategory.sourceTag)}</Badge>
              {['leaseInsurance', 'corporateTollParking', 'corporateMaintenance'].includes(selectedCategory.key) && (
                <Button variant="ghost" className="dk-btn-sm" onClick={openEditModal}>수정</Button>
              )}
            </div>
          )}
        >
          {selectedCategory ? (
            <>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid rgba(191,211,246,0.55)' }}>
                <span className="dk-muted" style={{ fontSize: 13 }}>{selectedCategory.note}</span>
                <span className="dk-stat-strong" style={{ fontSize: 22, whiteSpace: 'nowrap', flexShrink: 0 }}>{won(selectedCategory.amount)}</span>
              </div>
              {selectedCategory.records.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 330, overflowY: 'auto' }}>
                  {selectedCategory.records.map((rec) => (
                    <div key={rec.id} className="dk-op-note-row">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontWeight: 700, color: 'var(--title)', fontSize: 14 }}>{rec.vehicleLabel}</span>
                        <span style={{ fontWeight: 750, color: 'var(--primary)', fontVariantNumeric: 'tabular-nums', fontSize: 15 }}>
                          {won(rec.amount)}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                        <span className="dk-muted">
                          {(rec.date && rec.date.length === 7 ? monthLabel(rec.date) : fmtDate(rec.date) !== '-' ? fmtDate(rec.date) : rec.date || '-')} · {rec.detail}
                        </span>
                        <Badge tone={sourceTone(rec.source)}>{rec.source}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty text="집계된 차량·비용 기록이 없습니다. 상단 '월간 비용 입력'에서 입력할 수 있습니다." />
              )}
            </>
          ) : (
            <Empty text="좌측 표에서 비용 항목을 선택하세요." />
          )}
        </Panel>
      </div>

      {/* 하단 2열: 항목별 비중 + 집계 기준 안내 */}
      <div className="dk-grid dk-grid-2">
        <Panel title="항목별 비용 비중" icon="chart">
          <div className="dk-bars" style={{ gap: 12 }}>
            {costSummary.categories.map((c, idx) => {
              const pct = c.amount > 0 ? Math.round((c.amount / totalForBar) * 1000) / 10 : 0;
              const colors = ['#003B90', '#2F6FE0', '#4A7BC7', '#6B8FC9', '#8EA8D6'];
              return (
                <MetricBar
                  key={c.key}
                  label={c.label.replace(' 및 보험료 월 환산액', '·보험').replace('법인차 ', '')}
                  valueText={`${won(c.amount)} · ${pct}%`}
                  pct={pct}
                  color={colors[idx % colors.length]}
                />
              );
            })}
          </div>
        </Panel>

        <Panel title="집계 및 표시 기준" icon="alert">
          <ul className="dk-op-rules">
            <li>
              <strong>실제 주유비와 추정 절감액 분리:</strong> 주유비는 결제월 실측액으로 집계하며, 배차 시뮬레이션의 추정 절감액은 월 비용에 중복 합산하지 않습니다.
            </li>
            <li>
              <strong>법인차 km당 비용 기준:</strong> 개인차 출장 정산액과 주행거리 0 km 운행은 법인차 단위비용 산출 대상에서 제외합니다.
            </li>
            <li>
              <strong>보험료 중복 입력 방지:</strong> 리스·렌트 계약에 포함된 보험료는 별도로 중복 합산하지 않으며, 누락된 항목이 있으면 <em>입력된 비용 합계</em>로 표기합니다.
            </li>
          </ul>
        </Panel>
      </div>

      {/* 월간 비용 입력·수정 모달 */}
      {editOpen && (
        <Modal
          title={`${monthLabel(month)} 월간 운영비 입력·수정`}
          onClose={() => setEditOpen(false)}
          footer={(
            <>
              {isDemo && onResetDemoManualCosts && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    onResetDemoManualCosts();
                    setEditOpen(false);
                  }}
                >
                  시연 기본값 복원
                </Button>
              )}
              <Button variant="secondary" onClick={() => setEditOpen(false)}>취소</Button>
              <Button type="submit" form="dk-monthly-cost-form" variant="primary">저장</Button>
            </>
          )}
        >
          <form id="dk-monthly-cost-form" onSubmit={handleSaveDraft} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Notice tone="info">
              입력값은 이 브라우저에 월별로 저장됩니다. 계약 포함 보험료는 중복 입력하지 마세요.
              항목을 비워 두면 <strong>미입력 항목</strong>으로 표시됩니다.
            </Notice>

            <Field label="리스·렌트비 및 보험료 월 환산액 (원)" icon="wallet">
              <Input
                type="number"
                min="0"
                step="1000"
                placeholder="예: 1750000 (비워두면 미입력)"
                value={draft.leaseInsurance}
                onChange={(e) => setDraft((d) => ({ ...d, leaseInsurance: e.target.value }))}
              />
            </Field>

            <Field label="법인차 통행료·주차비 관리자 추가 입력 (원)" icon="doc">
              <Input
                type="number"
                min="0"
                step="1000"
                placeholder="운행 기록 외 월간 합산분 (0 입력 시 완료 처리)"
                value={draft.tollParkingExtra}
                onChange={(e) => setDraft((d) => ({ ...d, tollParkingExtra: e.target.value }))}
              />
            </Field>

            <Field label="법인차 정비비 관리자 추가 입력 (원)" icon="tool">
              <Input
                type="number"
                min="0"
                step="1000"
                placeholder="정비 이력 외 월간 합산분 (0 입력 시 완료 처리)"
                value={draft.maintenanceExtra}
                onChange={(e) => setDraft((d) => ({ ...d, maintenanceExtra: e.target.value }))}
              />
            </Field>

            <Field label="전월 총 운영비 비교 기준 (원, 선택)" icon="chart">
              <Input
                type="number"
                min="0"
                step="1000"
                placeholder="비워두면 전월 운행기록에서 자동 계산"
                value={draft.prevMonthTotal}
                onChange={(e) => setDraft((d) => ({ ...d, prevMonthTotal: e.target.value }))}
              />
            </Field>

            <KV
              items={[
                ['자동 집계 · 법인차 주유비', won(costSummary.categories.find((c) => c.key === 'corporateFuel')?.amount || 0), 'fuel'],
                ['자동 집계 · 개인차 출장 정산액', won(costSummary.personalReimbursement), 'user'],
              ]}
            />
          </form>
        </Modal>
      )}
    </>
  );
}
