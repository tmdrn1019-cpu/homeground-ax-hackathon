// S28 새 예약 / S29 내 예약 변경 / S37 관리자 예약 등록·변경 폼 (원본 시안 PNG 2패널 레이아웃).
import { useEffect, useMemo, useState } from 'react';
import { Button, Field, Icon, Input, KV, Notice, Panel, Select, useDesktop } from '../../ui.jsx';
import { errorText } from '../../lib/model.mjs';
import { fmtFullDate, fmtTime } from '../../lib/format.mjs';
import ProjectPicker from './ProjectPicker.jsx';
import EcoRecommendCard from './EcoRecommendCard.jsx';
import {
  TIME_OPTIONS,
  computeConflictInfo,
  formatConflictMessage,
  formatDriverConflictMessage,
  formatDuration,
  formatTimeOnlyRange,
  toFormParts,
  toKstIso,
  validateReservationForm,
} from './logic.mjs';

function optionsWithValue(base, value) {
  if (!value || base.some(([v]) => v === value)) return base;
  return [...base, [value, value]].sort((a, b) => a[0].localeCompare(b[0]));
}

export default function ReservationForm({
  layout = 's28',
  mode,
  editing = null,
  form,
  setForm,
  reservations,
  corporateList,
  onSaved,
  onCancel,
  onDelete,
  onReloadReservations,
  submitLabel,
  cancelLabel,
  idPrefix = 'res',
}) {
  const { api, actor, users, userMap, vehicleMap, toast } = useDesktop();
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState(null);
  const [serverConflict, setServerConflict] = useState(null);

  const isAdmin = mode === 'admin';
  const validation = useMemo(
    () => validateReservationForm(form, { requireDriver: isAdmin }),
    [form, isAdmin],
  );

  useEffect(() => {
    setServerConflict(null);
    setServerError(null);
  }, [form.driver, form.vehicle, form.startDate, form.startTime, form.stopDate, form.stopTime, editing?.id]);

  useEffect(() => {
    if (!form.vehicle && corporateList.length > 0) {
      setForm((prev) => (prev.vehicle ? prev : { ...prev, vehicle: corporateList[0].id }));
    }
  }, [corporateList, form.vehicle, setForm]);

  const driverId = isAdmin ? form.driver : actor?.id;
  const liveConflict = useMemo(
    () => computeConflictInfo(reservations, corporateList, {
      vehicleId: form.vehicle ? Number(form.vehicle) : null,
      driverId: driverId ? Number(driverId) : null,
      startIso: validation.startIso,
      stopIso: validation.stopIso,
      excludeId: editing?.id ?? null,
    }),
    [reservations, corporateList, form.vehicle, driverId, validation.startIso, validation.stopIso, editing?.id],
  );

  const activeConflict = serverConflict || (liveConflict.kind ? liveConflict : null);

  function updateField(patch) {
    setForm((prev) => ({ ...prev, ...patch }));
  }

  async function submitWith(nextForm) {
    const v = validateReservationForm(nextForm, { requireDriver: isAdmin });
    setTouched(true);
    if (!v.valid) return;

    setBusy(true);
    setServerError(null);
    setServerConflict(null);

    const payload = {
      vehicle: Number(nextForm.vehicle),
      start: v.startIso,
      stop: v.stopIso,
      project: Number(nextForm.project),
      destination: nextForm.destination.trim(),
    };
    if (isAdmin && nextForm.driver) {
      payload.driver = Number(nextForm.driver);
    }

    try {
      const res = editing
        ? await api.put(`/reservations/${editing.id}`, payload)
        : await api.post('/reservations', payload);
      toast(editing ? '예약을 변경했습니다.' : '예약을 등록했습니다.', 'success');
      await onSaved?.(res, nextForm);
    } catch (e) {
      const errCode = e?.code || e?.detail;
      if (e.status === 409 && (errCode === 'SLOT_TAKEN' || errCode === 'DRIVER_BUSY')) {
        const fresh = (await onReloadReservations?.()) || reservations;
        const info = computeConflictInfo(fresh, corporateList, {
          vehicleId: Number(nextForm.vehicle),
          driverId: payload.driver ?? actor?.id ?? null,
          startIso: v.startIso,
          stopIso: v.stopIso,
          excludeId: editing?.id ?? null,
        });
        const serverSlotRaw = e?.data?.alternativeSlot || e?.data?.alternatives?.nearestSlot || null;
        const serverSlot = serverSlotRaw?.start && serverSlotRaw?.stop
          ? { start: toKstIso(serverSlotRaw.start), stop: toKstIso(serverSlotRaw.stop) }
          : null;
        const serverAltVehicles = Array.isArray(e?.data?.alternativeVehicles)
          ? e.data.alternativeVehicles
          : Array.isArray(e?.data?.alternatives?.otherVehicles)
            ? e.data.alternatives.otherVehicles
            : [];
        const resolvedKind = info.kind || (errCode === 'DRIVER_BUSY' ? 'driver' : 'vehicle');
        setServerConflict({
          kind: resolvedKind,
          driverConflicts: info.driverConflicts,
          conflicts: info.conflicts,
          nearestSlot: info.nearestSlot || serverSlot,
          altVehicles: resolvedKind === 'driver'
            ? []
            : (info.altVehicles.length > 0 ? info.altVehicles : serverAltVehicles),
          fromServer: true,
        });
      } else {
        setServerError(e);
      }
    } finally {
      setBusy(false);
    }
  }

  function applyNearestSlot() {
    if (!activeConflict?.nearestSlot) return;
    const s = toFormParts(activeConflict.nearestSlot.start);
    const e = toFormParts(activeConflict.nearestSlot.stop);
    const next = {
      ...form,
      startDate: s.date,
      startTime: s.time,
      stopDate: e.date,
      stopTime: e.time,
    };
    setForm(next);
    const check = validateReservationForm(next, { requireDriver: isAdmin });
    if (check.valid) submitWith(next);
    else setTouched(true);
  }

  function applyAltVehicle(v) {
    const next = { ...form, vehicle: v.id };
    setForm(next);
    const check = validateReservationForm(next, { requireDriver: isAdmin });
    if (check.valid) submitWith(next);
    else setTouched(true);
  }

  const startOptions = useMemo(() => optionsWithValue(TIME_OPTIONS, form.startTime), [form.startTime]);
  const stopOptions = useMemo(() => optionsWithValue(TIME_OPTIONS, form.stopTime), [form.stopTime]);
  const carOptions = useMemo(
    () => corporateList.map((v) => [String(v.id), `${v.model} · ${v.plate}`]),
    [corporateList],
  );
  const userOptions = useMemo(
    () => users.map((u) => [String(u.id), `${u.name} · ${u.dept}`]),
    [users],
  );

  const editingCar = editing ? vehicleMap.get(editing.vehicle) : null;
  const actionVerb = editing ? '변경' : '예약';

  const vehicleAndTimeFields = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Field label="차량" icon="car" error={touched ? validation.fieldErrors.vehicle : undefined}>
        <Select
          id={`${idPrefix}-vehicle`}
          value={form.vehicle ? String(form.vehicle) : ''}
          onChange={(v) => updateField({ vehicle: v ? Number(v) : null })}
          options={carOptions}
          placeholder="법인차량을 선택하세요"
        />
      </Field>

      {isAdmin ? (
        <Field label="예약자" icon="user" error={touched ? validation.fieldErrors.driver : undefined}>
          <Select
            id={`${idPrefix}-driver`}
            value={form.driver ? String(form.driver) : ''}
            onChange={(v) => updateField({ driver: v ? Number(v) : null })}
            options={userOptions}
            placeholder="예약자를 선택하세요"
          />
        </Field>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 2px', fontSize: 15 }}>
          <span className="dk-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon name="user" size={18} />예약자
          </span>
          <span style={{ fontWeight: 700, color: 'var(--title)' }}>
            {actor ? `${actor.name} · ${actor.dept}` : '-'}
          </span>
        </div>
      )}

      <Field label="시작" icon="doc" error={touched ? validation.fieldErrors.start : undefined}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 116px', gap: 8 }}>
          <Input
            type="date"
            value={form.startDate}
            onChange={(e) => {
              const nextDate = e.target.value;
              updateField({
                startDate: nextDate,
                stopDate: !form.stopDate || form.stopDate < nextDate ? nextDate : form.stopDate,
              });
            }}
            aria-label="시작 날짜"
          />
          <Select
            value={form.startTime}
            onChange={(v) => updateField({ startTime: v || '' })}
            options={startOptions}
            placeholder="시각"
            aria-label="시작 시각"
          />
        </div>
      </Field>

      <Field label="종료" icon="doc" error={touched || validation.timeError ? validation.fieldErrors.stop : undefined}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 116px', gap: 8 }}>
          <Input
            type="date"
            value={form.stopDate}
            onChange={(e) => updateField({ stopDate: e.target.value })}
            aria-label="종료 날짜"
          />
          <Select
            value={form.stopTime}
            onChange={(v) => updateField({ stopTime: v || '' })}
            options={stopOptions}
            placeholder="시각"
            aria-label="종료 시각"
          />
        </div>
      </Field>
    </div>
  );

  const destinationAndProjectFields = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Field label="목적지" icon="parking" error={touched ? validation.fieldErrors.destination : undefined}>
        <Input
          id={`${idPrefix}-destination`}
          value={form.destination}
          onChange={(e) => updateField({ destination: e.target.value })}
          placeholder="예: 판교, 오창 공장"
        />
      </Field>

      <ProjectPicker
        value={form.project}
        onChange={(projectId) => updateField({ project: projectId })}
        error={touched ? validation.fieldErrors.project : undefined}
      />

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 2px' }}>
        <span className="dk-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="clock" size={18} />예약 시간
        </span>
        <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--title)', fontVariantNumeric: 'tabular-nums' }}>
          {formatDuration(validation.hours)}
        </span>
      </div>
    </div>
  );

  const missingHint = !validation.valid ? (
    <span className="dk-muted">
      {validation.missing.length > 0
        ? `필수 입력 누락: ${validation.missing.join(', ')}`
        : validation.timeError}
    </span>
  ) : null;

  const conflictMessage = activeConflict?.kind === 'driver'
    ? `${formatDriverConflictMessage(activeConflict.driverConflicts, vehicleMap, validation.startIso)}${editing ? ' 기존 예약은 유지됩니다.' : ''}`
    : activeConflict
      ? `${formatConflictMessage(activeConflict.conflicts, userMap, validation.startIso)}${editing ? ' 기존 예약은 유지됩니다.' : ''}`
      : '';

  const alternativeButtons = activeConflict && (activeConflict.nearestSlot || activeConflict.altVehicles.length > 0) ? (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span className="dk-label">가능 시간 · 빈 차량 바로 선택</span>
      <div className="dk-actions">
        {activeConflict.nearestSlot && (
          <Button variant="secondary" disabled={busy} onClick={applyNearestSlot}>
            가장 가까운 빈 시간: {formatTimeOnlyRange(activeConflict.nearestSlot.start, activeConflict.nearestSlot.stop, form.startDate)}로 {actionVerb}
          </Button>
        )}
        {activeConflict.altVehicles.slice(0, 4).map((v) => (
          <Button key={v.id} variant="secondary" disabled={busy} onClick={() => applyAltVehicle(v)}>
            빈 차량: {v.model} ({v.plate})로 {actionVerb}
          </Button>
        ))}
      </div>
    </div>
  ) : null;

  // S29: 내 예약 변경 (원본 시안: 왼쪽 기존 예약·변경 요청·충돌 경고, 오른쪽 다른 시간 선택·가능 시간·50/50 버튼)
  if (layout === 's29' && editing) {
    return (
      <form
        onSubmit={(e) => { e.preventDefault(); submitWith(form); }}
        className="dk-grid dk-grid-2"
      >
        <Panel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <KV
              items={[
                ['기존 차량', editingCar ? `${editingCar.model} · ${editingCar.plate}` : `차량 #${editing.vehicle}`, 'car'],
                ['기존 예약 시간', `${fmtFullDate(editing.start)} · ${fmtTime(editing.start)} – ${fmtTime(editing.stop)}`, 'calendar'],
              ]}
            />

            {vehicleAndTimeFields}

            <div className="dk-grid dk-grid-2" style={{ gap: 12 }}>
              <Field label="목적지" icon="parking" error={touched ? validation.fieldErrors.destination : undefined}>
                <Input
                  id={`${idPrefix}-destination`}
                  value={form.destination}
                  onChange={(e) => updateField({ destination: e.target.value })}
                  placeholder="예: 판교"
                />
              </Field>
              <ProjectPicker
                value={form.project}
                onChange={(projectId) => updateField({ project: projectId })}
                error={touched ? validation.fieldErrors.project : undefined}
              />
            </div>

            {activeConflict && (
              <Notice tone={activeConflict.fromServer ? 'danger' : 'warning'}>{conflictMessage}</Notice>
            )}
            {serverError && <Notice tone="danger">{errorText(serverError)}</Notice>}
          </div>
        </Panel>

        <Panel title="다른 시간 선택" icon="clock">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <KV
              items={[
                ['변경 요청 시간', validation.startIso && validation.stopIso
                  ? `${fmtTime(validation.startIso)} – ${fmtTime(validation.stopIso)}`
                  : '-', 'clock'],
                ['예약 시간', formatDuration(validation.hours), 'calendar'],
              ]}
            />

            {activeConflict ? (
              alternativeButtons || (
                <Notice tone="info">7일 이내에 같은 길이의 빈 시간을 찾지 못했습니다. 시간을 직접 조정해 주세요.</Notice>
              )
            ) : (
              <Notice tone="info">선택한 시간에 겹치는 예약이 없습니다. 바로 변경할 수 있습니다.</Notice>
            )}

            {missingHint}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 'auto' }}>
              <Button variant="secondary" onClick={onCancel} disabled={busy} style={{ width: '100%' }}>
                {cancelLabel || '기존 예약 유지'}
              </Button>
              <Button type="submit" variant="primary" disabled={busy || !validation.valid} style={{ width: '100%' }}>
                {busy ? '변경 중...' : (submitLabel || '예약 변경')}
              </Button>
            </div>
          </div>
        </Panel>
      </form>
    );
  }

  // S37: 관리자 예약 등록 및 변경 (원본 시안: 상단 2패널 + 하단 전체 폭 충돌 안내 및 50/50 버튼)
  if (layout === 's37') {
    return (
      <form
        onSubmit={(e) => { e.preventDefault(); submitWith(form); }}
        style={{ display: 'flex', flexDirection: 'column', gap: 24 }}
      >
        <div className="dk-grid dk-grid-2">
          <Panel>
            {editing && (
              <div style={{ marginBottom: 14, paddingBottom: 12, borderBottom: '1px solid var(--blue2)' }}>
                <KV
                  items={[
                    ['기존 차량', editingCar ? `${editingCar.model} · ${editingCar.plate}` : `차량 #${editing.vehicle}`],
                    ['기존 예약 시간', `${fmtFullDate(editing.start)} · ${fmtTime(editing.start)} – ${fmtTime(editing.stop)}`],
                  ]}
                />
              </div>
            )}
            {vehicleAndTimeFields}
          </Panel>

          <Panel>
            {destinationAndProjectFields}
            {missingHint && <div style={{ marginTop: 12 }}>{missingHint}</div>}
          </Panel>
        </div>

        <Panel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {activeConflict && (
              <Notice tone={activeConflict.fromServer ? 'danger' : 'warning'}>{conflictMessage}</Notice>
            )}
            {alternativeButtons}
            {serverError && <Notice tone="danger">{errorText(serverError)}</Notice>}

            <div style={{ display: 'grid', gridTemplateColumns: onDelete ? '1fr 1fr 1fr' : '1fr 1fr', gap: 12 }}>
              <Button variant="secondary" onClick={onCancel} disabled={busy} style={{ width: '100%' }}>
                {cancelLabel || '예약 현황 보기'}
              </Button>
              {onDelete && (
                <Button variant="danger" onClick={onDelete} disabled={busy} style={{ width: '100%' }}>
                  이 예약 취소
                </Button>
              )}
              <Button type="submit" variant="primary" disabled={busy || !validation.valid} style={{ width: '100%' }}>
                {busy ? '저장 중...' : (submitLabel || (editing ? '예약 변경' : '예약 등록'))}
              </Button>
            </div>
          </div>
        </Panel>
      </form>
    );
  }

  // S28: 사원 새 예약 등록 (원본 시안: 2패널 나란히 + 오른쪽 패널 하단 전체 폭 예약 등록 버튼)
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); submitWith(form); }}
      style={{ display: 'flex', flexDirection: 'column', gap: 20 }}
    >
      <div className="dk-grid dk-grid-2">
        <Panel>{vehicleAndTimeFields}</Panel>

        <Panel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%' }}>
            {destinationAndProjectFields}
            {missingHint}
            <div style={{ marginTop: 'auto' }}>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !validation.valid}
                style={{ width: '100%' }}
              >
                {busy ? '등록 중...' : (submitLabel || '예약 등록')}
              </Button>
            </div>
          </div>
        </Panel>
      </div>

      {!isAdmin && (
        <EcoRecommendCard
          startIso={validation.startIso}
          stopIso={validation.stopIso}
          destination={form.destination}
          selectedVehicleId={form.vehicle}
          corporateList={corporateList}
          reservations={reservations}
          onSelectVehicle={(vehicleId) => updateField({ vehicle: vehicleId })}
        />
      )}

      {(activeConflict || serverError) && (
        <Panel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {serverError && <Notice tone="danger">{errorText(serverError)}</Notice>}
            {activeConflict && (
              <Notice tone={activeConflict.fromServer ? 'danger' : 'warning'}>{conflictMessage}</Notice>
            )}
            {alternativeButtons}
          </div>
        </Panel>
      )}
    </form>
  );
}
