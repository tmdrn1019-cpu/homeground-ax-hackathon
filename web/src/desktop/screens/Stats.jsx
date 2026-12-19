// S40 운영 통계 · S50 차량별 운영 현황 · S51 차량 운영 상세
import { useMemo, useState } from 'react';
import {
  useDesktop, useAsync, PageHead, Panel, DataTable, Badge, Button,
  AsyncView, Segmented, Field, Input, Select, Modal, Photo, PhotoCompare, KV, Empty,
} from '../ui.jsx';
import { aggregateStats, errorText } from '../lib/model.mjs';
import { fmtDate, km, won, num, monthLabel, todayKst } from '../lib/format.mjs';
import {
  filterTripsForStats,
  comparisonTripsForStats,
  cardShare,
  fuelEntriesForVehicle,
  formatPeriodRange,
  fmtLiters,
} from './ops/stats.mjs';
import { VehicleHeaderCard, MetricBar } from './ops/widgets.jsx';

export default function Stats() {
  const { api, vehicles, vehicleMap, userMap } = useDesktop();
  const [month, setMonth] = useState(() => todayKst().slice(0, 7));
  const [vehicleFilter, setVehicleFilter] = useState(null);
  const [view, setView] = useState('summary'); // 'summary' (S40) | 'compare' (S50) | 'detail' (S51)
  const [detailVehicleId, setDetailVehicleId] = useState(null);

  const state = useAsync(
    () => api.get(`/trips?month=${encodeURIComponent(month)}`),
    [api, month],
  );

  const trips = state.data || [];

  const filteredTrips = useMemo(
    () => filterTripsForStats(trips, vehicleMap, vehicleFilter),
    [trips, vehicleMap, vehicleFilter],
  );
  const stats = useMemo(() => aggregateStats(filteredTrips), [filteredTrips]);

  const compareTrips = useMemo(
    () => comparisonTripsForStats(trips, vehicleMap, vehicleFilter),
    [trips, vehicleMap, vehicleFilter],
  );
  const compareStats = useMemo(() => aggregateStats(compareTrips), [compareTrips]);
  const share = useMemo(() => cardShare(compareStats.card), [compareStats.card]);

  const vehicleOptions = useMemo(() => {
    const corp = vehicles.filter((v) => v.owner == null);
    const personal = vehicles.filter((v) => v.owner != null);
    return [
      ['all', '전체 차량 (법인·개인)'],
      ...corp.map((v) => [String(v.id), `${v.model} · ${v.plate}`]),
      ...personal.map((v) => [String(v.id), `${v.model} · ${v.plate} (개인)`]),
    ];
  }, [vehicles]);

  function openDetail(vid) {
    setDetailVehicleId(vid);
    setView('detail');
  }

  if (view === 'detail' && detailVehicleId != null) {
    return (
      <VehicleOpsDetail
        month={month}
        vehicleId={detailVehicleId}
        trips={trips}
        vehicleMap={vehicleMap}
        userMap={userMap}
        onBack={() => setView('compare')}
        onSummary={() => setView('summary')}
      />
    );
  }

  const cardRows = [
    { id: 'corporate', label: '법인카드', ...stats.card.corporate },
    { id: 'personal', label: '개인카드', ...stats.card.personal },
  ];

  const cardCols = [
    { key: 'label', label: '결제수단', width: 140 },
    { key: 'count', label: '건수', align: 'right', width: 100, render: (r) => `${num(r.count)}건` },
    { key: 'liters', label: '주유량', align: 'right', width: 120, render: (r) => fmtLiters(r.liters) },
    { key: 'amount', label: '금액', align: 'right', width: 140, render: (r) => won(r.amount) },
  ];

  const compareCols = [
    {
      key: 'vehicle',
      label: '차량',
      width: 170,
      render: (r) => {
        const v = vehicleMap.get(r.vehicle);
        return v ? `${v.model} · ${v.plate}` : `#${r.vehicle}`;
      },
    },
    { key: 'km', label: '운행거리', align: 'right', width: 115, render: (r) => km(r.km) },
    { key: 'count', label: '이용 횟수', align: 'right', width: 100, render: (r) => `${num(r.count)}회` },
    { key: 'drivers', label: '이용자 수', align: 'right', width: 100, render: (r) => `${num(r.drivers.size)}명` },
    { key: 'period', label: '이용 기간', width: 135, render: (r) => formatPeriodRange(r.first, r.last) },
    { key: 'liters', label: '주유량', align: 'right', width: 105, render: (r) => fmtLiters(r.liters) },
    { key: 'amount', label: '주유 비용', align: 'right', width: 125, render: (r) => won(r.amount) },
  ];

  const maxKm = compareStats.vehicles.reduce((m, r) => Math.max(m, r.km), 0) || 1;
  const singleVehicleId = vehicleFilter && vehicleFilter !== 'all' ? Number(vehicleFilter) : null;
  const selectedVehicle = singleVehicleId != null ? vehicleMap.get(singleVehicleId) : null;

  return (
    <>
      <PageHead
        title={view === 'compare' ? '차량별 운영 현황' : '운영 통계'}
        icon={view === 'compare' ? 'car' : 'chart'}
        actions={(
          <Segmented
            value={view}
            onChange={(next) => setView(next)}
            options={[
              ['summary', '운영 통계'],
              ['compare', '차량별 비교'],
            ]}
          />
        )}
      >
        <div style={{ marginTop: 6 }}>
          <Badge tone="info">선택 기능 · 서버 API 제안 단계</Badge>
        </div>
      </PageHead>

      <Panel>
        <div className="dk-filters">
          <Field label="기간 (월)" icon="calendar">
            <Input
              type="month"
              value={month}
              onChange={(e) => {
                if (e.target.value) setMonth(e.target.value);
              }}
            />
          </Field>

          <Field label="차량" icon="car">
            <Select
              value={vehicleFilter}
              onChange={(v) => setVehicleFilter(v)}
              options={vehicleOptions}
              placeholder="전체 법인차량"
            />
          </Field>

          <div className="dk-actions">
            {singleVehicleId != null && (
              <Button variant="secondary" onClick={() => openDetail(singleVehicleId)}>
                선택 차량 상세
              </Button>
            )}
            {view === 'summary' ? (
              <Button variant="primary" onClick={() => setView('compare')}>
                전체 차량 비교
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => setView('summary')}>
                운영 통계 요약
              </Button>
            )}
          </div>
        </div>
      </Panel>

      <AsyncView state={state}>
        {() => (view === 'summary' ? (
          <>
            <div className="dk-grid dk-grid-2">
              <Panel title="이용 현황" icon="doc">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <VehicleHeaderCard
                    vehicle={selectedVehicle}
                    fallbackTitle={vehicleFilter === 'all' ? '전체 차량 (법인·개인)' : '전체 법인차량'}
                    fallbackSub={monthLabel(month)}
                  />
                  <KV
                    items={[
                      ['운행 횟수', `${num(stats.total.count)}건`, 'send', true],
                      ['총 운행거리', km(stats.total.km), 'gauge', true],
                    ]}
                  />
                </div>
              </Panel>

              <Panel title="주유 현황" icon="fuel">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16, justifyContent: 'space-between', height: '100%' }}>
                  <KV
                    items={[
                      ['주유량', fmtLiters(stats.total.liters), 'fuel', true],
                      ['주유 비용', won(stats.total.amount), 'wallet', true],
                    ]}
                  />
                  {singleVehicleId != null && (
                    <Button variant="secondary" style={{ width: '100%' }} onClick={() => openDetail(singleVehicleId)}>
                      차량 운영 상세 보기
                    </Button>
                  )}
                </div>
              </Panel>
            </div>

            <Panel title="결제수단별 주유 내역" icon="wallet">
              <DataTable
                columns={cardCols}
                rows={cardRows}
                rowKey={(r) => r.id}
              />
              <div style={{ marginTop: 16 }}>
                <Button variant="secondary" style={{ width: '100%' }} onClick={() => setView('compare')}>
                  전체 차량 비교
                </Button>
              </div>
            </Panel>
          </>
        ) : (
          <>
            <div className="dk-grid dk-grid-2">
              <Panel>
                <KV
                  items={[
                    ['기간', monthLabel(month), 'doc'],
                    ['차량', vehicleFilter === 'all' ? '전체 차량 (법인·개인)' : '전체 법인차량', 'car'],
                    ['총 운행거리', km(compareStats.total.km), 'gauge', true],
                  ]}
                />
              </Panel>

              <Panel>
                <KV
                  items={[
                    ['이용 횟수', `${num(compareStats.total.count)}회`, 'doc', true],
                    ['주유량', fmtLiters(compareStats.total.liters), 'fuel', true],
                    ['주유 비용', won(compareStats.total.amount), 'wallet', true],
                  ]}
                />
              </Panel>
            </div>

            <div className="dk-grid dk-grid-2">
              <Panel title="차량별 운행거리" icon="car">
                {!compareStats.vehicles.length ? (
                  <Empty text="해당 기간의 운행 기록이 없습니다" />
                ) : (
                  <div className="dk-bars" style={{ gap: 14 }}>
                    {compareStats.vehicles.map((r) => {
                      const v = vehicleMap.get(r.vehicle);
                      const label = v ? `${v.model} · ${v.plate}` : `#${r.vehicle}`;
                      const pct = r.km > 0 ? Math.max(4, Math.round((r.km / maxKm) * 100)) : 0;
                      return (
                        <MetricBar
                          key={r.vehicle}
                          label={label}
                          valueText={km(r.km)}
                          pct={pct}
                        />
                      );
                    })}
                  </div>
                )}
              </Panel>

              <Panel title="주유 결제수단" icon="fuel">
                {compareStats.card.corporate.count + compareStats.card.personal.count === 0 ? (
                  <Empty text="해당 기간의 주유 기록이 없습니다" />
                ) : (
                  <div className="dk-bars" style={{ gap: 16 }}>
                    <MetricBar
                      label="법인카드"
                      valueText={`${won(compareStats.card.corporate.amount)} · ${share.corpPct}%`}
                      pct={share.corpPct}
                      color="#003B90"
                    />
                    <MetricBar
                      label="개인카드"
                      valueText={`${won(compareStats.card.personal.amount)} · ${share.persPct}%`}
                      pct={share.persPct}
                      color="#38BDF8"
                    />
                  </div>
                )}
              </Panel>
            </div>

            <Panel title="차량별 운영 현황" icon="car">
              <DataTable
                columns={compareCols}
                rows={compareStats.vehicles}
                rowKey={(r) => r.vehicle}
                selectedKey={singleVehicleId}
                onRowClick={(r) => openDetail(r.vehicle)}
                emptyText="해당 기간의 차량 운행 기록이 없습니다"
              />
            </Panel>
          </>
        ))}
      </AsyncView>
    </>
  );
}

function VehicleOpsDetail({ month, vehicleId, trips, vehicleMap, userMap, onBack, onSummary }) {
  const { api } = useDesktop();
  const vehicle = vehicleMap.get(vehicleId);
  const title = vehicle ? `${vehicle.model} 운영 상세` : '차량 운영 상세';

  const vehicleTrips = useMemo(
    () => trips.filter((t) => t.vehicle === vehicleId && (!t.state || t.state === 'done')),
    [trips, vehicleId],
  );
  const stats = useMemo(() => aggregateStats(vehicleTrips), [vehicleTrips]);
  const entries = useMemo(() => fuelEntriesForVehicle(trips, vehicleId), [trips, vehicleId]);

  const receiptState = useAsync(async () => {
    if (!entries.length) return {};
    const details = await Promise.all(
      entries.map((e) => api.get(`/trips/${e.id}`).catch((err) => ({ id: e.id, __error: err }))),
    );
    const map = {};
    for (const d of details) {
      if (d.__error) {
        map[d.id] = { error: d.__error, receipt: null };
      } else {
        const receipt = (d.photos || []).find((p) => p.kind === 'receipt') || null;
        map[d.id] = { error: null, receipt };
      }
    }
    return map;
  }, [api, entries]);

  const [receiptModal, setReceiptModal] = useState(null);
  const [zoomOpen, setZoomOpen] = useState(false);

  const corpAmount = stats.card.corporate.amount;
  const persAmount = stats.card.personal.amount;
  const totalAmount = stats.total.amount;
  const receiptMap = receiptState.data || {};

  const fuelCols = [
    { key: 'date', label: '날짜', width: 110, render: (r) => fmtDate(r.start) },
    {
      key: 'driver',
      label: '운전자',
      width: 120,
      render: (r) => userMap.get(r.driver)?.name || `#${r.driver}`,
    },
    { key: 'liters', label: '주유량', align: 'right', width: 105, render: (r) => fmtLiters(r.liters) },
    { key: 'amount', label: '결제 금액', align: 'right', width: 125, render: (r) => won(r.amount) },
    {
      key: 'card',
      label: '카드',
      width: 105,
      render: (r) => (
        <Badge tone={r.card === 'corporate' ? 'info' : 'neutral'}>
          {r.card === 'corporate' ? '법인카드' : '개인카드'}
        </Badge>
      ),
    },
    {
      key: 'evidence',
      label: '증빙',
      width: 130,
      render: (r) => {
        if (receiptState.loading && !receiptState.data) return <span className="dk-muted">확인 중</span>;
        const info = receiptMap[r.id];
        if (info?.error) return <span className="dk-muted">{errorText(info.error)}</span>;
        if (info?.receipt) {
          return (
            <Button
              variant="secondary"
              onClick={() => {
                setZoomOpen(false);
                setReceiptModal({ entry: r, photo: info.receipt });
              }}
            >
              영수증 보기
            </Button>
          );
        }
        return <span className="dk-muted">미첨부</span>;
      },
    },
  ];

  return (
    <>
      <PageHead
        title={title}
        icon="doc"
        actions={(
          <>
            <Button variant="ghost" onClick={onSummary}>운영 통계</Button>
            <Button variant="secondary" onClick={onBack}>차량별 비교로</Button>
          </>
        )}
      >
        <div style={{ marginTop: 6 }}>
          <Badge tone="info">선택 기능 · 서버 API 제안 단계</Badge>
        </div>
      </PageHead>

      <div className="dk-grid dk-grid-2">
        <Panel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <VehicleHeaderCard vehicle={vehicle} />
            <KV
              items={[
                ['기간', monthLabel(month), 'doc'],
                ['이용 횟수', `${num(stats.total.count)}회`, 'doc'],
                ['누적 운행거리', km(stats.total.km), 'gauge', true],
              ]}
            />
          </div>
        </Panel>

        <Panel title="주유 비용" icon="fuel">
          <KV
            items={[
              ['누적 주유량', fmtLiters(stats.total.liters), 'fuel'],
              ['법인카드', won(corpAmount), 'doc'],
              ['개인카드', won(persAmount), 'doc'],
              ['주유 비용 합계', won(totalAmount), 'fuel', true],
            ]}
          />
        </Panel>
      </div>

      <Panel title="주유 내역" icon="fuel">
        <DataTable
          columns={fuelCols}
          rows={entries}
          rowKey={(r) => r.id}
          emptyText="해당 기간의 주유 내역이 없습니다"
        />
      </Panel>

      {receiptModal && !zoomOpen && (
        <Modal
          title="주유 영수증"
          onClose={() => setReceiptModal(null)}
          footer={(
            <>
              <Button variant="secondary" onClick={() => setZoomOpen(true)}>크게 보기</Button>
              <Button variant="primary" onClick={() => setReceiptModal(null)}>닫기</Button>
            </>
          )}
        >
          <KV
            items={[
              ['차량', vehicle ? `${vehicle.model} · ${vehicle.plate}` : `#${vehicleId}`, 'car'],
              ['날짜', fmtDate(receiptModal.entry.start), 'calendar'],
              ['운전자', userMap.get(receiptModal.entry.driver)?.name || `#${receiptModal.entry.driver}`, 'user'],
              ['주유량', fmtLiters(receiptModal.entry.liters), 'fuel'],
              ['결제 금액', won(receiptModal.entry.amount), 'wallet', true],
              ['결제 수단', receiptModal.entry.card === 'corporate' ? '법인카드' : '개인카드', 'doc'],
            ]}
          />
          <Photo
            id={receiptModal.photo.id}
            alt="주유 영수증"
            onOpen={() => setZoomOpen(true)}
          />
        </Modal>
      )}

      {receiptModal && zoomOpen && (
        <PhotoCompare
          items={[
            {
              id: receiptModal.photo.id,
              title: '주유 영수증',
              lines: [
                ['차량', vehicle ? `${vehicle.model} · ${vehicle.plate}` : `#${vehicleId}`, 'car'],
                ['날짜', fmtDate(receiptModal.entry.start), 'calendar'],
                ['운전자', userMap.get(receiptModal.entry.driver)?.name || `#${receiptModal.entry.driver}`, 'user'],
                ['주유량 / 금액', `${fmtLiters(receiptModal.entry.liters)} · ${won(receiptModal.entry.amount)}`, 'fuel'],
              ],
            },
          ]}
          onClose={() => setZoomOpen(false)}
        />
      )}
    </>
  );
}
