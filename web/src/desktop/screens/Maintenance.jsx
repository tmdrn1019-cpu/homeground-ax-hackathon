// S48 소모품 교환 알림 · S39 정비 이력과 교환 주기 · S49 정비 이력 등록
import { useEffect, useMemo, useState } from 'react';
import {
  useDesktop, useAsync, PageHead, Panel, DataTable, Badge, Button,
  Notice, AsyncView, Field, Input, Select, Segmented, KV, Empty,
} from '../ui.jsx';
import { errorText } from '../lib/model.mjs';
import { km, won, num, todayKst, shiftMonth } from '../lib/format.mjs';
import {
  MAINTENANCE_ITEMS,
  CUSTOM_ITEM_VALUE,
  ITEM_DEFAULTS,
  buildMaintenanceAlerts,
  maintenanceProgress,
  maintenanceNoticeText,
  mergeOverviewMaintenance,
  previewMaintenance,
  validateMaintenanceForm,
  vehicleCurrentOdo,
} from './ops/maintenance.mjs';
import { VehicleHeaderCard, ProgressBar } from './ops/widgets.jsx';

export default function Maintenance() {
  const { api, vehicles, toast } = useDesktop();
  const today = todayKst();
  const curMonth = today.slice(0, 7);
  const prevMonth = shiftMonth(curMonth, -1);

  const corpVehicles = useMemo(() => vehicles.filter((v) => v.owner == null), [vehicles]);
  const corpMap = useMemo(() => new Map(corpVehicles.map((v) => [v.id, v])), [corpVehicles]);

  const [view, setView] = useState('alerts'); // 'alerts' (S48) | 'history' (S39) | 'create' (S49)
  const [returnView, setReturnView] = useState('alerts');
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [featuredKey, setFeaturedKey] = useState(null);
  const [highlightPair, setHighlightPair] = useState(null);

  useEffect(() => {
    if (corpVehicles.length && (selectedVehicleId == null || !corpMap.has(selectedVehicleId))) {
      setSelectedVehicleId(corpVehicles[0].id);
    }
  }, [corpVehicles, corpMap, selectedVehicleId]);

  const state = useAsync(async () => {
    const [rawRecords, overview, curTrips, prevTrips] = await Promise.all([
      api.get('/maintenance'),
      api.get('/maintenance?format=overview').catch(() => null),
      api.get(`/trips?month=${curMonth}`),
      api.get(`/trips?month=${prevMonth}`),
    ]);
    return {
      records: mergeOverviewMaintenance(rawRecords, overview),
      historyRecords: Array.isArray(rawRecords) ? rawRecords : [],
      trips: [...curTrips, ...prevTrips],
    };
  }, [api, curMonth, prevMonth]);

  const trips = state.data?.trips || [];
  const records = state.data?.records || [];
  const historyRecords = state.data?.historyRecords || records;

  const alerts = useMemo(
    () => buildMaintenanceAlerts(records, trips, corpMap),
    [records, trips, corpMap],
  );

  const featured = useMemo(() => {
    if (!alerts.length) return null;
    if (highlightPair) {
      const matched = alerts.find((a) => `${a.vehicle}::${a.item}` === highlightPair);
      if (matched) return matched;
    }
    if (featuredKey) {
      const byKey = alerts.find((a) => a.key === featuredKey);
      if (byKey) return byKey;
    }
    return alerts[0];
  }, [alerts, featuredKey, highlightPair]);

  const selectedVehicle = selectedVehicleId != null ? corpMap.get(selectedVehicleId) : null;
  const selectedCurrentOdo = selectedVehicleId != null ? vehicleCurrentOdo(records, trips, selectedVehicleId) : 0;
  const selectedAlerts = useMemo(
    () => alerts.filter((a) => a.vehicle === selectedVehicleId),
    [alerts, selectedVehicleId],
  );
  const selectedAlertByItem = useMemo(
    () => new Map(selectedAlerts.map((a) => [a.item, a])),
    [selectedAlerts],
  );
  const selectedHistory = useMemo(
    () => historyRecords
      .filter((r) => r.vehicle === selectedVehicleId && !r.syntheticRule)
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.odo - a.odo) || (b.id - a.id)),
    [historyRecords, selectedVehicleId],
  );

  function openCreate(vehicleId, backTo) {
    if (vehicleId != null) setSelectedVehicleId(vehicleId);
    setReturnView(backTo);
    setView('create');
  }

  const alertCols = [
    {
      key: 'vehicle',
      label: '차량',
      width: 170,
      render: (r) => (r.vehicleObj ? `${r.vehicleObj.model} · ${r.vehicleObj.plate}` : `#${r.vehicle}`),
    },
    { key: 'item', label: '소모품', width: 110 },
    { key: 'currentOdo', label: '현재 거리', align: 'right', width: 115, render: (r) => km(r.currentOdo) },
    { key: 'next', label: '교환 기준', align: 'right', width: 115, render: (r) => km(r.next) },
    {
      key: 'remaining',
      label: '잔여 거리',
      align: 'right',
      width: 115,
      render: (r) => (
        <span className={r.tone === 'danger' || r.tone === 'warning' ? 'dk-strong' : ''}>
          {km(r.remaining)}
        </span>
      ),
    },
    {
      key: 'status',
      label: '상태',
      width: 105,
      render: (r) => <Badge tone={r.tone}>{r.label}</Badge>,
    },
  ];

  const historyCols = [
    { key: 'date', label: '정비일', width: 115 },
    { key: 'item', label: '항목', width: 115 },
    { key: 'odo', label: '정비 시점', align: 'right', width: 115, render: (r) => km(r.odo) },
    { key: 'interval', label: '교환 주기', align: 'right', width: 115, render: (r) => km(r.interval) },
    { key: 'next', label: '다음 교환', align: 'right', width: 115, render: (r) => km(r.odo + r.interval) },
    { key: 'notice', label: '사전 알림', align: 'right', width: 115, render: (r) => `${km(r.notice ?? 1000)} 전` },
    { key: 'cost', label: '비용', align: 'right', width: 115, render: (r) => won(r.cost) },
    {
      key: 'status',
      label: '적용 상태',
      width: 110,
      render: (r) => {
        const active = selectedAlertByItem.get(r.item);
        if (active && active.id === r.id) return <Badge tone={active.tone}>{active.label}</Badge>;
        return <Badge tone="neutral">이전 기록</Badge>;
      },
    },
  ];

  const pageTitle = view === 'create'
    ? '정비 이력 등록'
    : view === 'history'
      ? '정비 이력과 교환 주기'
      : '소모품 교환 알림';
  const pageIcon = view === 'alerts' ? 'doc' : 'tool';

  return (
    <>
      <PageHead
        title={pageTitle}
        icon={pageIcon}
        actions={view === 'create' ? (
          <Button variant="ghost" onClick={() => setView(returnView)}>목록으로</Button>
        ) : (
          <Segmented
            value={view}
            onChange={(next) => setView(next)}
            options={[
              ['alerts', '교환 알림'],
              ['history', '정비 이력'],
            ]}
          />
        )}
      />

      <AsyncView state={state}>
        {() => {
          if (view === 'create') {
            return (
              <MaintenanceCreateForm
                corpVehicles={corpVehicles}
                records={records}
                trips={trips}
                defaultVehicleId={selectedVehicleId}
                today={today}
                onCancel={() => setView(returnView)}
                onSaved={(savedVehicleId, savedItem) => {
                  setSelectedVehicleId(savedVehicleId);
                  setHighlightPair(`${savedVehicleId}::${savedItem}`);
                  setFeaturedKey(null);
                  setView('alerts');
                  toast('정비 내역을 저장했습니다.', 'success');
                  state.reload();
                }}
              />
            );
          }

          if (view === 'history') {
            return (
              <>
                <Panel>
                  {!selectedVehicle ? (
                    <Empty text="등록된 법인차량이 없습니다" />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <VehicleHeaderCard vehicle={selectedVehicle} />

                      <Field label="차량" icon="car">
                        <Select
                          aria-label="정비 이력 차량 선택"
                          value={selectedVehicleId != null ? String(selectedVehicleId) : ''}
                          onChange={(v) => setSelectedVehicleId(v ? Number(v) : null)}
                          options={corpVehicles.map((v) => [String(v.id), `${v.model} · ${v.plate}`])}
                        />
                      </Field>

                      <KV items={[['현재 누적거리', km(selectedCurrentOdo), 'gauge', true]]} />

                      {selectedAlerts.filter((a) => a.tone === 'danger' || a.tone === 'warning').length > 0 ? (
                        selectedAlerts
                          .filter((a) => a.tone === 'danger' || a.tone === 'warning')
                          .map((a) => (
                            <Notice key={a.key} tone={a.tone}>
                              {maintenanceNoticeText(a, false)}
                            </Notice>
                          ))
                      ) : selectedAlerts.length > 0 ? (
                        <Notice tone="success">현재 차량의 소모품 상태가 모두 정상입니다.</Notice>
                      ) : null}
                    </div>
                  )}
                </Panel>

                <Panel title="정비 이력" icon="doc">
                  <DataTable
                    columns={historyCols}
                    rows={selectedHistory}
                    rowKey={(r) => r.id}
                    emptyText="선택한 차량의 정비 이력이 없습니다"
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16 }}>
                    <Button
                      variant="primary"
                      style={{ width: '100%' }}
                      disabled={!selectedVehicleId}
                      onClick={() => openCreate(selectedVehicleId, 'history')}
                    >
                      정비 내역 추가
                    </Button>
                    <Button
                      variant="secondary"
                      style={{ width: '100%' }}
                      onClick={() => setView('alerts')}
                    >
                      교환 알림 목록으로
                    </Button>
                  </div>
                </Panel>
              </>
            );
          }

          // S48 소모품 교환 알림 (첫 화면)
          const featuredProgress = featured ? maintenanceProgress(featured, featured.currentOdo) : null;
          return (
            <>
              {featured && (
                <div className="dk-grid dk-grid-2">
                  <Panel>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <VehicleHeaderCard vehicle={featured.vehicleObj} />
                      <KV items={[['현재 누적거리', km(featured.currentOdo), 'gauge', true]]} />
                      <Notice tone={featured.tone === 'success' ? 'success' : featured.tone}>
                        {featured.tone === 'success'
                          ? `${featured.item} 상태 정상 · 교환까지 ${num(featured.remaining)} km 남았습니다.`
                          : maintenanceNoticeText(featured, false)}
                      </Notice>
                    </div>
                  </Panel>

                  <Panel title={`${featured.item} 교환 주기`} icon="doc">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                          <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--title)' }}>
                            교환 이후 {km(featuredProgress.elapsed)}
                          </span>
                          <span className="dk-num" style={{ fontSize: 15, fontWeight: 700, color: 'var(--primary)' }}>
                            {featuredProgress.pct}%
                          </span>
                        </div>
                        <ProgressBar pct={featuredProgress.pct} tone={featured.tone} />
                      </div>

                      <KV
                        items={[
                          ['직전 교환', km(featured.odo), 'doc'],
                          ['다음 교환', km(featured.next), 'doc', true],
                        ]}
                      />
                    </div>
                  </Panel>
                </div>
              )}

              <Panel title="차량별 정비 상태" icon="car">
                <DataTable
                  columns={alertCols}
                  rows={alerts}
                  rowKey={(r) => r.key}
                  selectedKey={featured?.key}
                  onRowClick={(r) => {
                    setHighlightPair(null);
                    setFeaturedKey(r.key);
                    setSelectedVehicleId(r.vehicle);
                  }}
                  emptyText="등록된 정비 알림 기준이 없습니다"
                />

                <div className="dk-grid dk-grid-2" style={{ gap: 12, marginTop: 16 }}>
                  <Button
                    variant="secondary"
                    style={{ width: '100%' }}
                    disabled={!corpVehicles.length}
                    onClick={() => {
                      if (featured?.vehicle) setSelectedVehicleId(featured.vehicle);
                      setView('history');
                    }}
                  >
                    차량별 정비 이력
                  </Button>
                  <Button
                    variant="primary"
                    style={{ width: '100%' }}
                    disabled={!corpVehicles.length}
                    onClick={() => openCreate(featured?.vehicle ?? selectedVehicleId, 'alerts')}
                  >
                    정비 이력 등록
                  </Button>
                </div>
              </Panel>
            </>
          );
        }}
      </AsyncView>
    </>
  );
}

function MaintenanceCreateForm({ corpVehicles, records, trips, defaultVehicleId, today, onCancel, onSaved }) {
  const { api } = useDesktop();
  const initialVeh = defaultVehicleId ?? corpVehicles[0]?.id ?? '';
  const initialOdo = initialVeh ? vehicleCurrentOdo(records, trips, Number(initialVeh)) : 0;

  const [form, setForm] = useState({
    vehicle: String(initialVeh),
    date: today,
    itemChoice: '엔진오일',
    customItem: '',
    odo: String(initialOdo),
    cost: '',
    interval: String(ITEM_DEFAULTS['엔진오일'].interval),
    notice: String(ITEM_DEFAULTS['엔진오일'].notice),
  });
  const [odoEdited, setOdoEdited] = useState(false);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [busy, setBusy] = useState(false);

  const preview = useMemo(
    () => previewMaintenance(form.odo, form.interval, form.notice),
    [form.odo, form.interval, form.notice],
  );

  function handleVehicleChange(val) {
    const vid = val ? Number(val) : null;
    const nextOdo = vid != null ? vehicleCurrentOdo(records, trips, vid) : 0;
    setForm((f) => ({
      ...f,
      vehicle: val ?? '',
      odo: odoEdited ? f.odo : String(nextOdo),
    }));
    setErrors((e) => ({ ...e, vehicle: undefined }));
  }

  function handleItemChange(val) {
    const choice = val ?? '엔진오일';
    const def = ITEM_DEFAULTS[choice];
    setForm((f) => ({
      ...f,
      itemChoice: choice,
      interval: def ? String(def.interval) : f.interval,
      notice: def ? String(def.notice) : f.notice,
    }));
    setErrors((e) => ({ ...e, item: undefined }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const check = validateMaintenanceForm(form);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSubmitError(null);
    setBusy(true);
    try {
      await api.post('/maintenance', check.payload);
      onSaved(check.payload.vehicle, check.payload.item);
    } catch (err) {
      setSubmitError(err);
    } finally {
      setBusy(false);
    }
  }

  const itemOptions = [
    ...MAINTENANCE_ITEMS.map((name) => [name, name]),
    [CUSTOM_ITEM_VALUE, '기타 (직접 입력)'],
  ];

  return (
    <form onSubmit={handleSubmit} className="dk-grid dk-grid-2" style={{ alignItems: 'start' }}>
      <Panel>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {submitError && <Notice tone="danger">{errorText(submitError)}</Notice>}

          <Field label="차량" icon="car" error={errors.vehicle}>
            <Select
              value={form.vehicle}
              onChange={handleVehicleChange}
              options={corpVehicles.map((v) => [String(v.id), `${v.model} · ${v.plate}`])}
              placeholder="차량 선택"
            />
          </Field>

          <Field label="정비일" icon="calendar" error={errors.date}>
            <Input
              type="date"
              value={form.date}
              onChange={(e) => {
                setForm((f) => ({ ...f, date: e.target.value }));
                setErrors((er) => ({ ...er, date: undefined }));
              }}
            />
          </Field>

          <Field label="정비 항목" icon="tool" error={form.itemChoice !== CUSTOM_ITEM_VALUE ? errors.item : undefined}>
            <Select
              value={form.itemChoice}
              onChange={handleItemChange}
              options={itemOptions}
            />
          </Field>

          {form.itemChoice === CUSTOM_ITEM_VALUE && (
            <Field label="항목 직접 입력" icon="edit" error={errors.item}>
              <Input
                value={form.customItem}
                placeholder="예: 와이퍼 블레이드"
                onChange={(e) => {
                  setForm((f) => ({ ...f, customItem: e.target.value }));
                  setErrors((er) => ({ ...er, item: undefined }));
                }}
              />
            </Field>
          )}

          <Field label="교환 시 누적거리 (km)" icon="gauge" error={errors.odo}>
            <Input
              type="number"
              min="0"
              step="1"
              value={form.odo}
              onChange={(e) => {
                setOdoEdited(true);
                setForm((f) => ({ ...f, odo: e.target.value }));
                setErrors((er) => ({ ...er, odo: undefined }));
              }}
            />
          </Field>

          <Field label="정비 비용 (원)" icon="wallet" error={errors.cost}>
            <Input
              type="number"
              min="0"
              step="1"
              placeholder="예: 85000"
              value={form.cost}
              onChange={(e) => {
                setForm((f) => ({ ...f, cost: e.target.value }));
                setErrors((er) => ({ ...er, cost: undefined }));
              }}
            />
          </Field>
        </div>
      </Panel>

      <Panel title="다음 교환 알림" icon="doc">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Field label="교환 주기 (km)" icon="doc" error={errors.interval}>
            <Input
              type="number"
              min="1"
              step="1"
              value={form.interval}
              onChange={(e) => {
                setForm((f) => ({ ...f, interval: e.target.value }));
                setErrors((er) => ({ ...er, interval: undefined }));
              }}
            />
          </Field>

          <Field label="사전 알림 (km 전)" icon="bell" error={errors.notice}>
            <Input
              type="number"
              min="0"
              step="1"
              value={form.notice}
              onChange={(e) => {
                setForm((f) => ({ ...f, notice: e.target.value }));
                setErrors((er) => ({ ...er, notice: undefined }));
              }}
            />
          </Field>

          <KV
            items={[
              ['다음 교환 기준', preview.valid ? km(preview.next) : '-', 'doc', true],
              ['알림 시작', preview.valid ? km(preview.alertFrom) : '-', 'doc'],
            ]}
          />

          <p className="dk-muted" style={{ margin: 0 }}>
            저장 후 기존 교환 임박 알림이 새 기준점으로 갱신됩니다.
          </p>

          <div className="dk-grid dk-grid-2" style={{ gap: 12 }}>
            <Button variant="secondary" style={{ width: '100%' }} disabled={busy} onClick={onCancel}>
              취소
            </Button>
            <Button type="submit" variant="primary" style={{ width: '100%' }} disabled={busy}>
              {busy ? '저장 중' : '정비 내역 저장'}
            </Button>
          </div>
        </div>
      </Panel>
    </form>
  );
}
