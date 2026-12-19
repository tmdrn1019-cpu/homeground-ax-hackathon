// S38 법인차량 관리 (원본 시안 PNG 레이아웃: 상단 전체 폭 표 + 새 차량 등록, 중단 2패널 등록·수정 / 선택 차량 관리, 하단 개인차량 읽기 전용 목록).
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AsyncView,
  Badge,
  Button,
  ConfirmModal,
  DataTable,
  Field,
  Input,
  KV,
  Notice,
  PageHead,
  Panel,
  useAsync,
  useDesktop,
} from '../ui.jsx';
import { errorText } from '../lib/model.mjs';
import {
  corporateVehicles,
  personalVehicles,
  validateVehicleForm,
  vehicleReservationStatus,
} from './reservations/logic.mjs';

export default function Vehicles() {
  const { api, vehicles, userMap, reloadLookups, toast } = useDesktop();
  const resState = useAsync(() => api.get('/reservations'), [api]);
  const reservations = resState.data || [];

  const corpList = useMemo(() => corporateVehicles(vehicles), [vehicles]);
  const personalList = useMemo(() => personalVehicles(vehicles), [vehicles]);

  const [selectedId, setSelectedId] = useState(null);
  const [plate, setPlate] = useState('');
  const [model, setModel] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const plateInputRef = useRef(null);

  const selected = useMemo(
    () => corpList.find((v) => v.id === selectedId) || null,
    [corpList, selectedId],
  );

  useEffect(() => {
    if (!busy && selectedId != null && !selected) {
      setSelectedId(null);
      setPlate('');
      setModel('');
      setTouched(false);
      setFormError(null);
    }
  }, [busy, selectedId, selected]);

  const nowIso = new Date().toISOString();

  const statusMap = useMemo(() => {
    const map = new Map();
    for (const v of corpList) {
      map.set(v.id, vehicleReservationStatus(v.id, reservations, nowIso));
    }
    return map;
  }, [corpList, reservations, nowIso]);

  const validation = useMemo(() => validateVehicleForm({ plate, model }), [plate, model]);

  function startCreate() {
    setSelectedId(null);
    setPlate('');
    setModel('');
    setTouched(false);
    setFormError(null);
    setTimeout(() => plateInputRef.current?.focus(), 0);
  }

  function selectVehicle(v) {
    setSelectedId(v.id);
    setPlate(v.plate);
    setModel(v.model);
    setTouched(false);
    setFormError(null);
  }

  function openDelete(v) {
    setDeleteError(null);
    setDeleteTarget(v);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setTouched(true);
    if (!validation.valid) return;
    setBusy(true);
    setFormError(null);
    const body = { plate: plate.trim(), model: model.trim(), personal: false };
    try {
      if (selected) {
        await api.put(`/vehicles/${selected.id}`, body);
        await reloadLookups();
        await resState.reload();
        toast('법인차량 정보를 수정했습니다.', 'success');
      } else {
        const created = await api.post('/vehicles', body);
        await reloadLookups();
        await resState.reload();
        setSelectedId(created.id);
        toast('새 법인차량을 등록했습니다.', 'success');
      }
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api.remove(`/vehicles/${deleteTarget.id}`);
      toast('법인차량을 삭제했습니다. 기존 운행 이력은 보관됩니다.', 'success');
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
        setPlate('');
        setModel('');
        setTouched(false);
      }
      setDeleteTarget(null);
      await reloadLookups();
      await resState.reload();
    } catch (err) {
      setDeleteError(err);
    } finally {
      setDeleteBusy(false);
    }
  }

  function formatSaveError(err) {
    if (err?.status === 409 && (err?.detail === 'CONFLICT' || err?.detail === 'DUPLICATE_PLATE')) {
      return '이미 등록된 차량번호입니다.';
    }
    return errorText(err);
  }

  const corpColumns = useMemo(() => [
    { key: 'plate', label: '차량번호', align: 'center', width: 150 },
    { key: 'model', label: '차종', align: 'center', width: 140 },
    {
      key: 'status',
      label: '예약 상태',
      align: 'center',
      width: 130,
      render: (v) => {
        const st = statusMap.get(v.id);
        return st ? <Badge tone={st.tone}>{st.label}</Badge> : <Badge>확인 중</Badge>;
      },
    },
    {
      key: 'next',
      label: '다음 예약 시각',
      align: 'center',
      width: 160,
      render: (v) => statusMap.get(v.id)?.nextText ?? '없음',
    },
    {
      key: 'actions',
      label: '관리',
      align: 'center',
      width: 150,
      render: (v) => (
        <div className="dk-actions" style={{ gap: 8, justifyContent: 'center' }}>
          <Button
            variant="secondary"
            onClick={(e) => { e.stopPropagation(); selectVehicle(v); }}
          >
            수정
          </Button>
          <Button
            variant="danger"
            onClick={(e) => { e.stopPropagation(); openDelete(v); }}
          >
            삭제
          </Button>
        </div>
      ),
    },
  ], [statusMap]);

  const personalColumns = useMemo(() => [
    { key: 'plate', label: '차량번호', align: 'center', width: 150 },
    { key: 'model', label: '차종', align: 'center', width: 150 },
    {
      key: 'owner',
      label: '소유자',
      align: 'center',
      width: 200,
      render: (v) => {
        const u = userMap.get(v.owner);
        return u ? `${u.name} · ${u.dept}` : `직원 #${v.owner}`;
      },
    },
    {
      key: 'kind',
      label: '구분',
      align: 'center',
      width: 120,
      render: () => <Badge tone="neutral">개인차량</Badge>,
    },
  ], [userMap]);

  const deleteStatus = deleteTarget ? statusMap.get(deleteTarget.id) : null;

  return (
    <>
      <PageHead title="법인차량 관리" icon="car" />

      <AsyncView state={resState}>
        {() => (
          <>
            <Panel>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <DataTable
                  columns={corpColumns}
                  rows={corpList}
                  selectedKey={selectedId}
                  onRowClick={selectVehicle}
                  emptyText="등록된 법인차량이 없습니다"
                />
                <Button variant="primary" onClick={startCreate} style={{ width: '100%' }}>
                  새 차량 등록
                </Button>
              </div>
            </Panel>

            <div className="dk-grid dk-grid-2">
              <Panel title={selected ? `차량 등록 · 수정 (${selected.model})` : '차량 등록 · 수정'} icon="car">
                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <Field label="차량번호" icon="car" error={touched ? validation.fieldErrors.plate : undefined}>
                    <Input
                      ref={plateInputRef}
                      value={plate}
                      onChange={(e) => { setPlate(e.target.value); setFormError(null); }}
                      placeholder="예: 56다 1234"
                    />
                  </Field>

                  <Field label="차종" icon="doc" error={touched ? validation.fieldErrors.model : undefined}>
                    <Input
                      value={model}
                      onChange={(e) => { setModel(e.target.value); setFormError(null); }}
                      placeholder="예: 쏘나타"
                    />
                  </Field>

                  {formError && <Notice tone="danger">{formatSaveError(formError)}</Notice>}

                  {!validation.valid && (
                    <span className="dk-muted">필수 입력 누락: {validation.missing.join(', ')}</span>
                  )}

                  <Button type="submit" variant="primary" disabled={busy || !validation.valid} style={{ width: '100%' }}>
                    {busy ? '저장 중...' : (selected ? '수정 저장' : '차량 등록')}
                  </Button>
                </form>
              </Panel>

              <Panel title="선택 차량 관리" icon="car">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {selected ? (
                    <>
                      <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--title)' }}>
                        {selected.model} · {selected.plate}
                      </div>
                      <KV
                        items={[
                          ['예약 상태', statusMap.get(selected.id)?.label ?? '-'],
                          ['다음 예약 시각', statusMap.get(selected.id)?.nextText ?? '없음'],
                        ]}
                      />
                    </>
                  ) : (
                    <div className="dk-muted">위 목록에서 차량을 선택하면 수정하거나 삭제할 수 있습니다.</div>
                  )}
                  <p className="dk-muted" style={{ margin: 0 }}>
                    기존 운행 이력은 보관됩니다.
                  </p>
                  <Button
                    variant="danger"
                    disabled={!selected}
                    onClick={() => selected && openDelete(selected)}
                    style={{ width: '100%', marginTop: 4 }}
                  >
                    차량 삭제
                  </Button>
                </div>
              </Panel>
            </div>

            <Panel title={`개인차량 목록 · 읽기 전용 (${personalList.length}대)`} icon="users">
              <DataTable
                columns={personalColumns}
                rows={personalList}
                emptyText="등록된 개인차량이 없습니다"
                maxHeight={320}
              />
            </Panel>
          </>
        )}
      </AsyncView>

      {deleteTarget && (
        <ConfirmModal
          title="법인차량 삭제"
          confirmText="차량 삭제"
          danger
          busy={deleteBusy}
          onConfirm={confirmDelete}
          onClose={() => !deleteBusy && setDeleteTarget(null)}
        >
          <KV
            items={[
              ['차량번호', deleteTarget.plate],
              ['차종', deleteTarget.model],
              ['예약 상태', deleteStatus?.label ?? '-'],
              ['다음 예약 시각', deleteStatus?.nextText ?? '없음'],
            ]}
          />
          <p style={{ margin: 0, color: 'var(--title)', fontWeight: 500 }}>
            이 법인차량을 삭제할까요? 기존 운행 이력은 보관됩니다.
          </p>
          {deleteError && <Notice tone="danger">{errorText(deleteError)}</Notice>}
        </ConfirmModal>
      )}
    </>
  );
}
