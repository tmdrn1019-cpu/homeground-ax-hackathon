// S31 운행기록 관리 (관리자) — 원본 시안 S31.png 기준 2단 필터 패널 + 하단 목록·버튼 바
import { useEffect, useMemo, useState } from 'react';
import {
  useDesktop, useAsync, PageHead, Panel, Button, Badge, Segmented,
  Field, Input, Select, DataTable, Pager, Notice, ConfirmModal, AsyncView,
} from '../ui.jsx';
import { FLAG_LABEL, REVIEW, errorText, flagTone, flagsOf, isPersonalTrip, paginate } from '../lib/model.mjs';
import { fmtDate, km, monthsBetween, todayKst } from '../lib/format.mjs';
import {
  buildTripsQuery, bulkConfirmableTrips, defaultTripFilter,
  filterAndSortTrips, loadTripFilter, mergeUniqueTrips, routeText, saveTripFilter,
  summarizeAdminTrips,
} from './trips/logic.mjs';

const KIND_OPTIONS = [
  ['all', '전체'],
  ['corporate', '법인'],
  ['personal', '개인'],
];

const REVIEW_OPTIONS = [
  ['all', '전체 (미확인 우선)'],
  ['pending', '미확인'],
  ['attention', '재확인'],
  ['checked', '확인'],
];

const BATCH_SKIP_LABEL = {
  HAS_FLAGS: '경고 플래그 있음',
  NOT_PENDING: '미확인 아님',
  ALREADY_CHECKED: '이미 확인됨',
  NOT_DONE: '운행 미완료',
  NOT_FOUND: '대상 없음',
};

export default function AdminTrips() {
  const { api, go, toast, users, vehicles, userMap, vehicleMap } = useDesktop();
  const storage = typeof window !== 'undefined' ? window.sessionStorage : null;

  const [applied, setApplied] = useState(() => loadTripFilter(storage, todayKst()));
  const [draft, setDraft] = useState(() => loadTripFilter(storage, todayKst()));
  const [querySeq, setQuerySeq] = useState(0);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    saveTripFilter(storage, applied);
  }, [storage, applied]);

  const invalidRange = Boolean(draft.from && draft.to && draft.from > draft.to);
  const appliedInvalidRange = Boolean(applied.from && applied.to && applied.from > applied.to);

  const tripsState = useAsync(async () => {
    if (appliedInvalidRange) return [];
    const months = monthsBetween(applied.from, applied.to);
    if (!months.length) return [];
    const lists = await Promise.all(
      months.map((month) => api.get(buildTripsQuery({
        month,
        vehicle: applied.vehicle,
        driver: applied.driver,
        review: applied.review,
      }))),
    );
    return mergeUniqueTrips(lists);
  }, [api, applied.from, applied.to, applied.vehicle, applied.driver, applied.review, appliedInvalidRange, querySeq]);

  const filtered = useMemo(
    () => filterAndSortTrips(tripsState.data || [], applied, vehicleMap),
    [tripsState.data, applied, vehicleMap],
  );

  const paged = useMemo(() => paginate(filtered, applied.page, 20), [filtered, applied.page]);
  const confirmable = useMemo(() => bulkConfirmableTrips(filtered), [filtered]);
  const summaryCounts = useMemo(() => summarizeAdminTrips(filtered), [filtered]);
  const topPriorityRow = paged.rows[0] || null;

  const vehicleOptions = useMemo(() => {
    return vehicles
      .filter((v) => {
        if (draft.kind === 'corporate') return v.owner == null;
        if (draft.kind === 'personal') return v.owner != null;
        return true;
      })
      .map((v) => [String(v.id), `${v.model} · ${v.plate}${v.owner != null ? ' (개인)' : ''}`]);
  }, [vehicles, draft.kind]);

  const driverOptions = useMemo(
    () => users.map((u) => [String(u.id), `${u.name} · ${u.dept}`]),
    [users],
  );

  function onKindChange(nextKind) {
    const keepVehicle = (vehId) => {
      if (!vehId) return '';
      const v = vehicleMap.get(Number(vehId));
      if (!v) return '';
      if (nextKind === 'corporate' && v.owner != null) return '';
      if (nextKind === 'personal' && v.owner == null) return '';
      return vehId;
    };
    setDraft((d) => ({ ...d, kind: nextKind, vehicle: keepVehicle(d.vehicle), page: 1 }));
    setApplied((a) => ({ ...a, kind: nextKind, vehicle: keepVehicle(a.vehicle), page: 1 }));
  }

  function onSearch(e) {
    if (e) e.preventDefault();
    if (invalidRange) return;
    setApplied({ ...draft, page: 1 });
    setQuerySeq((s) => s + 1);
  }

  function onReset() {
    const fresh = defaultTripFilter(todayKst());
    setDraft(fresh);
    setApplied(fresh);
    setQuerySeq((s) => s + 1);
  }

  function onPageChange(nextPage) {
    setApplied((a) => ({ ...a, page: nextPage }));
    setDraft((d) => ({ ...d, page: nextPage }));
  }

  async function runBulkConfirm() {
    if (!confirmable.length || bulkBusy) return;
    setBulkBusy(true);
    const ids = confirmable.map((t) => t.id);
    let succeeded = 0;
    const skipped = [];

    try {
      const res = await api.post('/reviews/batch', { tripIds: ids, ids, reason: '일괄 확인' });
      succeeded = Array.isArray(res?.confirmed) ? res.confirmed.length : 0;
      for (const item of res?.skipped || []) {
        skipped.push(BATCH_SKIP_LABEL[item?.reason] || item?.reason || '건너뜀');
      }
    } catch (err) {
      if (err?.status === 404) {
        for (const t of confirmable) {
          try {
            await api.patch(`/trips/${t.id}/review`, {
              version: t.version,
              review: 'checked',
              reason: '일괄 확인',
            });
            succeeded += 1;
          } catch (patchErr) {
            skipped.push(errorText(patchErr));
          }
        }
      } else {
        setBulkBusy(false);
        toast(errorText(err), 'danger');
        return;
      }
    }

    setBulkBusy(false);
    setBulkOpen(false);
    setQuerySeq((s) => s + 1);
    if (skipped.length === 0) {
      toast(`성공 ${succeeded}건, 건너뜀 0건: 모두 확인 처리했습니다.`, 'success');
    } else {
      const reasons = [...new Set(skipped)].join(', ');
      toast(`성공 ${succeeded}건, 건너뜀 ${skipped.length}건 (${reasons})`, succeeded > 0 ? 'warning' : 'danger');
    }
  }

  const columns = useMemo(() => [
    { key: 'start', label: '운행일', width: 90, render: (r) => fmtDate(r.start) },
    {
      key: 'kind',
      label: '차량 구분',
      width: 88,
      render: (r) => {
        const personal = isPersonalTrip(r, vehicleMap);
        return <Badge tone={personal ? 'neutral' : 'info'}>{personal ? '개인' : '법인'}</Badge>;
      },
    },
    {
      key: 'driver',
      label: '운전자',
      width: 112,
      render: (r) => {
        const u = userMap.get(r.driver);
        return u ? `${u.name} · ${u.dept}` : `#${r.driver}`;
      },
    },
    {
      key: 'vehicle',
      label: '차량번호',
      width: 108,
      render: (r) => vehicleMap.get(r.vehicle)?.plate || `#${r.vehicle}`,
    },
    {
      key: 'route',
      label: '경로',
      width: 148,
      render: (r) => routeText(r),
    },
    {
      key: 'km',
      label: '거리',
      align: 'right',
      width: 86,
      render: (r) => km(r.km),
    },
    {
      key: 'flags',
      label: '검증 사유',
      width: 168,
      render: (r) => {
        const list = flagsOf(r);
        const issueText = String(r.issue_report || '').trim();
        if (!list.length && !issueText) return <span className="dk-muted">없음</span>;
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="dk-badges">
              {list.map((f) => <Badge key={f} tone={flagTone(f)}>{FLAG_LABEL[f] || f}</Badge>)}
            </span>
            {issueText && (
              <span
                title={issueText}
                style={{ fontSize: 12, color: '#B42318', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 }}
              >
                {issueText}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'review',
      label: '상태',
      width: 82,
      render: (r) => {
        const meta = REVIEW[r.review] || { label: r.review || '-', tone: 'neutral' };
        return <Badge tone={meta.tone}>{meta.label}</Badge>;
      },
    },
  ], [userMap, vehicleMap]);

  return (
    <>
      <PageHead
        title="운행기록 관리"
        icon="send"
        actions={(
          <>
            <Button onClick={() => go('adm-logbook')}>법인 운행기록부</Button>
            <Button onClick={() => go('adm-settlement')}>개인 경비 정산서</Button>
          </>
        )}
      />

      <form onSubmit={onSearch} className="dk-grid dk-grid-2">
        <Panel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <Segmented full value={draft.kind} options={KIND_OPTIONS} onChange={onKindChange} />
            </div>
            <Field label="차량 검색" icon="car">
              <Select
                value={draft.vehicle}
                onChange={(v) => setDraft((d) => ({ ...d, vehicle: v ?? '' }))}
                options={vehicleOptions}
                placeholder="전체 차량"
              />
            </Field>
            <Field label="운전자 검색" icon="user">
              <Select
                value={draft.driver}
                onChange={(v) => setDraft((d) => ({ ...d, driver: v ?? '' }))}
                options={driverOptions}
                placeholder="전체 직원"
              />
            </Field>
          </div>
        </Panel>

        <Panel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="dk-grid dk-grid-2" style={{ gap: 12 }}>
                <Field label="기간 (시작일)" icon="doc">
                  <Input
                    type="date"
                    value={draft.from}
                    onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
                  />
                </Field>
                <Field label="기간 (종료일)" icon="calendar">
                  <Input
                    type="date"
                    value={draft.to}
                    onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
                  />
                </Field>
              </div>
              <Field label="검증 상태" icon="doc">
                <Select
                  value={draft.review}
                  onChange={(v) => setDraft((d) => ({ ...d, review: v ?? 'all' }))}
                  options={REVIEW_OPTIONS}
                />
              </Field>
              {invalidRange && <Notice tone="danger">시작일은 종료일보다 늦을 수 없습니다.</Notice>}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Button onClick={onReset}>초기화</Button>
              <Button type="submit" variant="primary" disabled={invalidRange}>조회</Button>
            </div>
          </div>
        </Panel>
      </form>

      <Panel
        title={`운행 목록 (${filtered.length}건)`}
        actions={(
          <Button
            variant="primary"
            disabled={confirmable.length === 0 || bulkBusy || tripsState.loading}
            onClick={() => setBulkOpen(true)}
          >
            {bulkBusy ? '확인 처리 중' : `검토 완료 가능 ${confirmable.length}건 모두 확인`}
          </Button>
        )}
      >
        <AsyncView state={tripsState}>
          {() => {
            const reportedPending = filtered.filter((t) => String(t.issue_report || '').trim() && t.review !== 'checked');
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="dk-actions" style={{ gap: 8 }}>
                  <Badge tone={summaryCounts.attentionCount > 0 ? 'danger' : 'neutral'}>
                    확인 필요 {summaryCounts.attentionCount}건
                  </Badge>
                  <Badge tone={summaryCounts.confirmableCount > 0 ? 'info' : 'neutral'}>
                    검토 완료 가능 {summaryCounts.confirmableCount}건
                  </Badge>
                  <Badge tone="success">
                    확인 완료 {summaryCounts.checkedCount}건
                  </Badge>
                </div>
                {reportedPending.length > 0 && (
                  <Notice tone="danger">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                      <span>
                        반납 시 차량 문제사항이 보고된 미확인 운행이 <strong>{reportedPending.length}건</strong> 있습니다.
                        ({String(reportedPending[0].issue_report).slice(0, 60)})
                      </span>
                      <Button onClick={() => go('adm-trip', { id: reportedPending[0].id })}>
                        문제 보고 확인
                      </Button>
                    </div>
                  </Notice>
                )}
                <DataTable
                  columns={columns}
                  rows={paged.rows}
                  selectedKey={topPriorityRow && topPriorityRow.review !== 'checked' ? topPriorityRow.id : undefined}
                  onRowClick={(r) => go('adm-trip', { id: r.id })}
                  emptyText="조건에 맞는 운행기록이 없습니다"
                />
                <Pager page={paged.page} pages={paged.pages} onChange={onPageChange} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
                  <Button onClick={() => go('adm-logbook')}>법인 운행기록부</Button>
                  <Button onClick={() => go('adm-settlement')}>개인 경비 정산서</Button>
                  <Button
                    variant="primary"
                    disabled={!topPriorityRow}
                    onClick={() => topPriorityRow && go('adm-trip', { id: topPriorityRow.id })}
                  >
                    선택 기록 검토
                  </Button>
                </div>
              </div>
            );
          }}
        </AsyncView>
      </Panel>

      {bulkOpen && (
        <ConfirmModal
          title="검토 완료 일괄 확인"
          confirmText={`${confirmable.length}건 모두 확인`}
          busy={bulkBusy}
          onConfirm={runBulkConfirm}
          onClose={() => !bulkBusy && setBulkOpen(false)}
        >
          <p style={{ margin: 0 }}>
            경고 사유가 없고 미확인 상태인 <strong>{confirmable.length}건</strong>을 모두 확인 처리할까요?
          </p>
          <p className="dk-muted" style={{ margin: 0 }}>
            경고가 있거나 재확인 상태인 운행은 제외되며, 개별 검토가 필요합니다.
          </p>
        </ConfirmModal>
      )}
    </>
  );
}
