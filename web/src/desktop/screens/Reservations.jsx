// S28~S30 (사원 법인차량 예약·변경·취소) 및 S36~S37 (관리자 예약 관리·등록·변경·취소).
import { useMemo, useRef, useState } from 'react';
import {
  AsyncView,
  Badge,
  Button,
  ConfirmModal,
  DataTable,
  Field,
  Input,
  KV,
  Modal,
  Notice,
  PageHead,
  Panel,
  Segmented,
  Select,
  useAsync,
  useDesktop,
} from '../ui.jsx';
import { errorText } from '../lib/model.mjs';
import { dayKey, fmtFullDate, fmtTime, todayKst } from '../lib/format.mjs';
import Timeline from './reservations/Timeline.jsx';
import ReservationForm from './reservations/ReservationForm.jsx';
import {
  computeConflictInfo,
  corporateVehicles,
  filterAdminReservations,
  formatRangeKst,
  formatTimeOnlyRange,
  pad2,
  reservationStatus,
  shiftDay,
  toFormParts,
} from './reservations/logic.mjs';

function makeBlankForm(day, vehicleId = null, driverId = null, hour = 9) {
  const stopDate = hour + 1 >= 24 ? shiftDay(day, 1) : day;
  const stopHour = (hour + 1) % 24;
  return {
    vehicle: vehicleId,
    driver: driverId,
    startDate: day,
    startTime: `${pad2(hour)}:00`,
    stopDate,
    stopTime: `${pad2(stopHour)}:00`,
    destination: '',
    project: null,
  };
}

function formFromReservation(r) {
  const s = toFormParts(r.start);
  const e = toFormParts(r.stop);
  return {
    vehicle: r.vehicle,
    driver: r.driver,
    startDate: s.date,
    startTime: s.time,
    stopDate: e.date,
    stopTime: e.time,
    destination: r.destination ?? '',
    project: r.project,
  };
}

export default function Reservations({ mode = 'employee' }) {
  const isAdmin = mode === 'admin';
  const { api, actor, users, vehicles, userMap, vehicleMap, projectMap, toast } = useDesktop();
  const corpList = useMemo(() => corporateVehicles(vehicles), [vehicles]);

  const [day, setDay] = useState(() => todayKst());
  const [tlTab, setTlTab] = useState('all');
  const [empListTab, setEmpListTab] = useState('mine');

  // 사원 S28 하단 새 예약 폼
  const [newForm, setNewForm] = useState(() => makeBlankForm(todayKst(), corpList[0]?.id ?? null, actor?.id ?? null, 9));
  const formRef = useRef(null);
  const listRef = useRef(null);

  // S29 (사원 내 예약 변경) 또는 S37 (관리자 예약 등록·변경) 인페이지 전환 상태
  // editView = null | { editing: r | null, form }
  const [editView, setEditView] = useState(null);
  // 타인 예약 읽기 전용 상세 모달 (사원)
  const [viewOther, setViewOther] = useState(null);
  // 취소 확인 창 (S30, S36)
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState(null);

  // 관리자 목록 필터 (S36)
  const [filters, setFilters] = useState({ vehicle: null, driver: null, from: '', to: '', status: 'all' });

  const state = useAsync(() => api.get('/reservations'), [api]);
  const reservations = state.data || [];
  const nowIso = new Date().toISOString();

  function handleSelectFreeSlot(v, slotDay, hour) {
    const filled = makeBlankForm(slotDay, v.id, actor?.id ?? null, hour);
    if (isAdmin) {
      setEditView({ editing: null, form: filled });
      return;
    }
    if (editView) {
      setEditView((ev) => (ev ? {
        ...ev,
        form: {
          ...ev.form,
          vehicle: v.id,
          startDate: filled.startDate,
          startTime: filled.startTime,
          stopDate: filled.stopDate,
          stopTime: filled.stopTime,
        },
      } : null));
    } else {
      setNewForm((prev) => ({
        ...filled,
        destination: prev.destination,
        project: prev.project,
      }));
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function handleSelectVehicle(v) {
    if (isAdmin) {
      setEditView((ev) => (ev
        ? { ...ev, form: { ...ev.form, vehicle: v.id } }
        : { editing: null, form: makeBlankForm(day, v.id, actor?.id ?? null, 9) }));
      return;
    }
    if (editView) {
      setEditView((ev) => (ev ? { ...ev, form: { ...ev.form, vehicle: v.id } } : null));
    } else {
      setNewForm((prev) => ({ ...prev, vehicle: v.id }));
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function handleSelectReservation(r) {
    if (r.cancelled) return;
    if (isAdmin) {
      setEditView({ editing: r, form: formFromReservation(r) });
      return;
    }
    if (r.driver === actor?.id) {
      setDay(dayKey(r.start) || day);
      setEditView({ editing: r, form: formFromReservation(r) });
    } else {
      setViewOther(r);
    }
  }

  function openNewBooking() {
    if (isAdmin) {
      setEditView({ editing: null, form: makeBlankForm(day, corpList[0]?.id ?? null, actor?.id ?? null, 9) });
    } else {
      setEditView(null);
      setNewForm(makeBlankForm(day, corpList[0]?.id ?? null, actor?.id ?? null, 9));
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function openEditView(r) {
    setDay(dayKey(r.start) || day);
    setEditView({ editing: r, form: formFromReservation(r) });
  }

  function openCancelModal(r) {
    setCancelError(null);
    setCancelTarget(r);
  }

  async function confirmCancel() {
    if (!cancelTarget) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      await api.remove(`/reservations/${cancelTarget.id}`);
      toast('예약을 취소했습니다.', 'success');
      if (editView?.editing?.id === cancelTarget.id) setEditView(null);
      setCancelTarget(null);
      await state.reload();
    } catch (e) {
      setCancelError(e);
    } finally {
      setCancelBusy(false);
    }
  }

  const carName = (id) => {
    const v = vehicleMap.get(id);
    return v ? `${v.model} · ${v.plate}` : `차량 #${id}`;
  };
  const driverLabel = (id) => {
    const u = userMap.get(id);
    return u ? `${u.name} · ${u.dept}` : `직원 #${id}`;
  };
  const projectLabel = (id) => {
    const p = projectMap.get(id);
    return p ? `${p.name} (${p.code})` : '-';
  };

  const empRows = useMemo(() => {
    if (empListTab === 'mine') {
      return reservations
        .filter((r) => r.driver === actor?.id)
        .slice()
        .sort((a, b) => {
          if (Boolean(a.cancelled) !== Boolean(b.cancelled)) return a.cancelled ? 1 : -1;
          return new Date(a.start) - new Date(b.start) || a.id - b.id;
        });
    }
    return reservations
      .filter((r) => !r.cancelled && (dayKey(r.start) === day || dayKey(r.stop) === day))
      .slice()
      .sort((a, b) => new Date(a.start) - new Date(b.start) || a.id - b.id);
  }, [reservations, empListTab, actor?.id, day]);

  const adminRows = useMemo(
    () => filterAdminReservations(reservations, filters, nowIso),
    [reservations, filters, nowIso],
  );

  const tableColumns = useMemo(() => [
    { key: 'vehicle', label: '차량', width: 170, render: (r) => carName(r.vehicle) },
    { key: 'driver', label: '예약자', width: 140, render: (r) => driverLabel(r.driver) },
    { key: 'time', label: '시간', width: 185, render: (r) => formatRangeKst(r.start, r.stop) },
    {
      key: 'destination',
      label: '목적지',
      width: 120,
      render: (r) => (r.destination == null ? <span className="dk-muted">비공개</span> : r.destination),
    },
    { key: 'project', label: '프로젝트', width: 170, render: (r) => projectLabel(r.project) },
    {
      key: 'status',
      label: '상태',
      align: 'center',
      width: 100,
      render: (r) => {
        const st = reservationStatus(r, nowIso);
        return <Badge tone={st.tone}>{st.label}</Badge>;
      },
    },
    {
      key: 'actions',
      label: '관리',
      align: 'center',
      width: 150,
      render: (r) => {
        if (r.cancelled) return <span className="dk-muted">-</span>;
        const canEdit = isAdmin || r.driver === actor?.id;
        if (!canEdit) return <span className="dk-muted">타인 예약</span>;
        return (
          <div className="dk-actions" style={{ gap: 8, justifyContent: 'center' }}>
            <Button variant="secondary" onClick={() => openEditView(r)}>변경</Button>
            <Button variant="ghost" onClick={() => openCancelModal(r)}>취소</Button>
          </div>
        );
      },
    },
  ], [isAdmin, actor?.id, vehicleMap, userMap, projectMap, nowIso]);

  const vehicleFilterOptions = useMemo(
    () => corpList.map((v) => [String(v.id), `${v.model} · ${v.plate}`]),
    [corpList],
  );
  const userFilterOptions = useMemo(
    () => users.map((u) => [String(u.id), `${u.name} · ${u.dept}`]),
    [users],
  );

  // 페이지 제목: S28 / S29 / S36 / S37
  const pageTitle = editView
    ? (isAdmin ? '예약 등록 및 변경' : '내 예약 변경')
    : (isAdmin ? '차량별 예약 관리' : '법인차량 예약 현황');

  return (
    <>
      <PageHead
        title={pageTitle}
        icon={editView ? 'calendar' : 'car'}
        actions={
          editView ? (
            <Button variant="secondary" onClick={() => setEditView(null)}>예약 현황 보기</Button>
          ) : null
        }
      />

      <AsyncView state={state}>
        {() => (
          <>
            {/* S37 관리자 등록·변경 화면 (원본 시안: 타임라인 없이 2패널 + 하단 액션 패널) */}
            {isAdmin && editView ? (
              <ReservationForm
                layout="s37"
                mode="admin"
                editing={editView.editing}
                form={editView.form}
                setForm={(updater) => setEditView((ev) => (ev ? {
                  ...ev,
                  form: typeof updater === 'function' ? updater(ev.form) : updater,
                } : null))}
                reservations={reservations}
                corporateList={corpList}
                onReloadReservations={() => state.reload()}
                onSaved={async (_res, savedForm) => {
                  await state.reload();
                  if (savedForm?.startDate) setDay(savedForm.startDate);
                  setEditView(null);
                }}
                onCancel={() => setEditView(null)}
                onDelete={editView.editing ? () => openCancelModal(editView.editing) : undefined}
                cancelLabel="예약 현황 보기"
                submitLabel={editView.editing ? '예약 변경' : '예약 등록'}
                idPrefix="adm-res"
              />
            ) : (
              <>
                <Timeline
                  day={day}
                  onDayChange={setDay}
                  tab={tlTab}
                  onTabChange={setTlTab}
                  vehicles={vehicles}
                  reservations={reservations}
                  actor={actor}
                  userMap={userMap}
                  selectedId={editView?.editing?.id ?? viewOther?.id ?? null}
                  selectedVehicleId={editView ? editView.form.vehicle : newForm.vehicle}
                  onSelectFreeSlot={handleSelectFreeSlot}
                  onSelectReservation={handleSelectReservation}
                  onSelectVehicle={handleSelectVehicle}
                  footer={
                    !editView ? (
                      isAdmin ? (
                        <Button variant="primary" onClick={openNewBooking} style={{ width: '100%' }}>
                          예약 등록
                        </Button>
                      ) : (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                          <Button
                            variant="secondary"
                            style={{ width: '100%' }}
                            onClick={() => {
                              setEmpListTab('mine');
                              listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                          >
                            내 예약 관리
                          </Button>
                          <Button variant="primary" style={{ width: '100%' }} onClick={openNewBooking}>
                            새 예약
                          </Button>
                        </div>
                      )
                    ) : null
                  }
                />

                {/* S29 사원 내 예약 변경 (타임라인 바로 아래 2패널) */}
                {!isAdmin && editView && (
                  <ReservationForm
                    layout="s29"
                    mode="employee"
                    editing={editView.editing}
                    form={editView.form}
                    setForm={(updater) => setEditView((ev) => (ev ? {
                      ...ev,
                      form: typeof updater === 'function' ? updater(ev.form) : updater,
                    } : null))}
                    reservations={reservations}
                    corporateList={corpList}
                    onReloadReservations={() => state.reload()}
                    onSaved={async (_res, savedForm) => {
                      await state.reload();
                      if (savedForm?.startDate) setDay(savedForm.startDate);
                      setEditView(null);
                    }}
                    onCancel={() => setEditView(null)}
                    cancelLabel="기존 예약 유지"
                    submitLabel="예약 변경"
                    idPrefix="edit-res"
                  />
                )}

                {/* S28 사원 새 예약 등록 2패널 */}
                {!isAdmin && !editView && (
                  <div ref={formRef}>
                    <ReservationForm
                      layout="s28"
                      mode="employee"
                      editing={null}
                      form={newForm}
                      setForm={setNewForm}
                      reservations={reservations}
                      corporateList={corpList}
                      onReloadReservations={() => state.reload()}
                      onSaved={async (_res, savedForm) => {
                        await state.reload();
                        if (savedForm?.startDate) setDay(savedForm.startDate);
                        setNewForm((prev) => ({ ...prev, destination: '' }));
                      }}
                      submitLabel="예약 등록"
                      idPrefix="new-res"
                    />
                  </div>
                )}

                {/* 사원 내 예약 목록 / 선택일 전체 예약 */}
                {!isAdmin && !editView && (
                  <div ref={listRef}>
                    <Panel
                      title={empListTab === 'mine' ? '내 예약 목록' : `${fmtFullDate(`${day}T09:00:00+09:00`)} 전체 예약`}
                      icon="calendar"
                      actions={
                        <Segmented
                          value={empListTab}
                          options={[['mine', '내 예약'], ['day', '선택일 전체 예약']]}
                          onChange={setEmpListTab}
                        />
                      }
                    >
                      <DataTable
                        columns={tableColumns}
                        rows={empRows}
                        emptyText={empListTab === 'mine' ? '등록된 내 예약이 없습니다' : '선택한 날짜에 예약이 없습니다'}
                      />
                    </Panel>
                  </div>
                )}

                {/* S36 관리자 전체 예약 목록 */}
                {isAdmin && (
                  <Panel
                    title="전체 예약 목록"
                    icon="calendar"
                    actions={
                      <Button
                        variant="ghost"
                        onClick={() => setFilters({ vehicle: null, driver: null, from: '', to: '', status: 'all' })}
                      >
                        필터 초기화
                      </Button>
                    }
                  >
                    <div className="dk-filters" style={{ marginBottom: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
                      <Field label="차량">
                        <Select
                          value={filters.vehicle ?? ''}
                          onChange={(v) => setFilters((f) => ({ ...f, vehicle: v }))}
                          options={vehicleFilterOptions}
                          placeholder="전체 차량"
                        />
                      </Field>
                      <Field label="예약자">
                        <Select
                          value={filters.driver ?? ''}
                          onChange={(v) => setFilters((f) => ({ ...f, driver: v }))}
                          options={userFilterOptions}
                          placeholder="전체 직원"
                        />
                      </Field>
                      <Field label="기간 시작">
                        <Input
                          type="date"
                          value={filters.from}
                          onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
                        />
                      </Field>
                      <Field label="기간 종료">
                        <Input
                          type="date"
                          value={filters.to}
                          onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
                        />
                      </Field>
                      <Field label="상태">
                        <Select
                          value={filters.status}
                          onChange={(v) => setFilters((f) => ({ ...f, status: v || 'all' }))}
                          options={[['all', '전체 상태'], ['active', '확정 · 진행 중'], ['cancelled', '취소됨']]}
                        />
                      </Field>
                    </div>

                    <DataTable
                      columns={tableColumns}
                      rows={adminRows}
                      emptyText="조건에 맞는 예약이 없습니다"
                    />
                  </Panel>
                )}
              </>
            )}
          </>
        )}
      </AsyncView>

      {viewOther && (() => {
        const fallback = computeConflictInfo(reservations, corpList, {
          vehicleId: viewOther.vehicle,
          driverId: actor?.id ?? null,
          startIso: viewOther.start,
          stopIso: viewOther.stop,
        });
        const applySlotToForm = (vehicleId, startIso, stopIso) => {
          const s = toFormParts(startIso);
          const e = toFormParts(stopIso);
          setNewForm((prev) => ({
            ...prev,
            vehicle: vehicleId,
            startDate: s.date,
            startTime: s.time,
            stopDate: e.date,
            stopTime: e.time,
          }));
          if (s.date) setDay(s.date);
          setViewOther(null);
          formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        };
        return (
          <Modal title="예약 상세" onClose={() => setViewOther(null)} footer={<Button onClick={() => setViewOther(null)}>닫기</Button>}>
            <KV
              items={[
                ['차량', carName(viewOther.vehicle), 'car'],
                ['예약자', driverLabel(viewOther.driver), 'user'],
                ['이용일', fmtFullDate(viewOther.start), 'doc'],
                ['시간', `${fmtTime(viewOther.start)} – ${fmtTime(viewOther.stop)}`, 'clock'],
                ['목적지', viewOther.destination ?? '비공개', 'parking'],
                ['프로젝트', projectLabel(viewOther.project), 'folder'],
              ]}
            />
            <Notice tone="info">다른 직원의 예약은 변경하거나 취소할 수 없습니다. 아래 대안으로 바로 예약할 수 있습니다.</Notice>
            {(fallback.nearestSlot || fallback.altVehicles.length > 0) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="dk-label">대안 바로 선택</span>
                <div className="dk-actions">
                  {fallback.nearestSlot && (
                    <Button
                      variant="secondary"
                      onClick={() => applySlotToForm(viewOther.vehicle, fallback.nearestSlot.start, fallback.nearestSlot.stop)}
                    >
                      가장 가까운 빈 시간 ({formatTimeOnlyRange(fallback.nearestSlot.start, fallback.nearestSlot.stop, dayKey(viewOther.start))})으로 예약
                    </Button>
                  )}
                  {fallback.altVehicles.slice(0, 3).map((altCar) => (
                    <Button
                      key={altCar.id}
                      variant="secondary"
                      onClick={() => applySlotToForm(altCar.id, viewOther.start, viewOther.stop)}
                    >
                      빈 차량: {altCar.model} ({altCar.plate})로 예약
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </Modal>
        );
      })()}

      {cancelTarget && (
        <ConfirmModal
          title="예약 취소"
          confirmText="예약 취소 확정"
          danger
          busy={cancelBusy}
          onConfirm={confirmCancel}
          onClose={() => !cancelBusy && setCancelTarget(null)}
        >
          <KV
            items={[
              ['차량', carName(cancelTarget.vehicle), 'car'],
              ['예약자', driverLabel(cancelTarget.driver), 'user'],
              ['이용일', fmtFullDate(cancelTarget.start), 'doc'],
              ['시간', `${fmtTime(cancelTarget.start)} – ${fmtTime(cancelTarget.stop)}`, 'clock'],
              ['목적지', cancelTarget.destination ?? '비공개', 'parking'],
            ]}
          />
          <p style={{ margin: 0, color: 'var(--title)', fontWeight: 500 }}>
            예약을 취소할까요? 취소 즉시 이 시간대를 다른 직원이 예약할 수 있습니다.
          </p>
          {cancelError && <Notice tone="danger">{errorText(cancelError)}</Notice>}
        </ConfirmModal>
      )}
    </>
  );
}
