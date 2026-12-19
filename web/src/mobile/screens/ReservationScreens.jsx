import React from 'react';
import {
  CalendarIcon,
  CarIcon,
  ClockIcon,
  DocIcon,
  FolderIcon,
  PinIcon,
  UserIcon,
} from '../components/Icons.jsx';
import {
  GlassPanel,
  InfoRow,
  InputField,
  PageTitle,
  SectionHeading,
  SegmentControl,
  WarningBanner,
} from '../components/Layout.jsx';
import { VehicleCard } from '../components/Visuals.jsx';
import {
  findSlotConflict,
  formatDateDotShort,
  formatDateKorean,
  formatDateMonthDay,
  formatTimeHHMM,
  getDurationHours,
  normalizeAlternativeSlot,
  pad2,
  suggestAlternativeSlot,
  toKstIso,
} from '../utils/format.js';

const TIME_OPTIONS = Array.from({ length: 14 }, (_, idx) => {
  const hh = pad2(idx + 8);
  return { value: `${hh}:00`, label: `${hh}:00` };
});

const EDIT_RANGE_OPTIONS = [
  { value: '09:00-12:00', label: '09시 – 12시', startTime: '09:00', stopTime: '12:00' },
  { value: '10:00-13:00', label: '10시 – 13시', startTime: '10:00', stopTime: '13:00' },
  { value: '11:00-14:00', label: '11시 – 14시', startTime: '11:00', stopTime: '14:00' },
  { value: '13:00-16:00', label: '13시 – 16시', startTime: '13:00', stopTime: '16:00' },
  { value: '14:00-17:00', label: '14시 – 17시', startTime: '14:00', stopTime: '17:00' },
  { value: '15:00-18:00', label: '15시 – 18시', startTime: '15:00', stopTime: '18:00' },
];

// S05 차량 예약
export function ScreenS05({ c }) {
  const { date, startTime, stopTime, vehicleId } = c.reserveForm;
  const effectiveVehicleId =
    c.corporateVehicles.find((v) => Number(v.id) === Number(vehicleId))?.id ??
    c.corporateVehicles[0]?.id ??
    vehicleId;
  const reqStart = toKstIso(date, startTime);
  const reqStop = toKstIso(date, stopTime);
  const invalidTime = !Date.parse(reqStart) || !Date.parse(reqStop) || Date.parse(reqStart) >= Date.parse(reqStop);

  function updateReserveAndCheck(patch) {
    c.updateReserveForm(patch);
  }

  function selectVehicle(v) {
    c.updateReserveForm({ vehicleId: v.id });
  }

  function applyAltSlot(rawSlot) {
    const slot = normalizeAlternativeSlot(rawSlot, date);
    if (!slot) return;
    c.updateReserveForm({
      date: slot.date || date,
      startTime: slot.startHour,
      stopTime: slot.stopHour,
    });
  }

  const liveConflict = c.reserveConflict || (invalidTime ? { kind: 'invalid_time', message: '종료 시간은 시작 시간보다 뒤여야 합니다.' } : null);
  const normalizedAltSlot = liveConflict?.alternativeSlot
    ? normalizeAlternativeSlot(liveConflict.alternativeSlot, date)
    : null;

  const startOptions = TIME_OPTIONS.some((o) => o.value === startTime)
    ? TIME_OPTIONS
    : [...TIME_OPTIONS, { value: startTime, label: startTime }].sort((a, b) => a.value.localeCompare(b.value));
  const stopOptions = TIME_OPTIONS.some((o) => o.value === stopTime)
    ? TIME_OPTIONS
    : [...TIME_OPTIONS, { value: stopTime, label: stopTime }].sort((a, b) => a.value.localeCompare(b.value));

  const windowStartHour = Math.min(9, Number(startTime.slice(0, 2)) || 9);
  const windowEndHour = Math.max(18, Number(stopTime.slice(0, 2)) || 18);
  const spanHours = Math.max(3, windowEndHour - windowStartHour);
  const ticks = [0, 1, 2, 3].map((i) => {
    const h = windowStartHour + Math.round((spanHours * i) / 3);
    return `${pad2(h)}:00`;
  });

  const dayReservations = c.reservations.filter(
    (r) => !r.cancelled && String(r.start || '').startsWith(date),
  );

  return {
    content: (
      <>
        <PageTitle icon={<CarIcon size={24} />} title="차량 예약" />

        <GlassPanel>
          <InputField
            id="s05-date"
            icon={<CalendarIcon size={16} />}
            label="예약 날짜"
            type="date"
            value={date}
            displayValue={formatDateDotShort(date)}
            rightIcon="chevron"
            onChange={(val) => updateReserveAndCheck({ date: val })}
          />

          <div className="m-field-grid">
            <InputField
              id="s05-start"
              label="시작 시간"
              value={startTime}
              options={startOptions}
              rightIcon={<ClockIcon size={17} />}
              onChange={(val) => updateReserveAndCheck({ startTime: val })}
            />
            <InputField
              id="s05-stop"
              label="종료 시간"
              value={stopTime}
              options={stopOptions}
              rightIcon={<ClockIcon size={17} />}
              onChange={(val) => updateReserveAndCheck({ stopTime: val })}
            />
          </div>
        </GlassPanel>

        <GlassPanel>
          <SectionHeading title={`차량 이용 현황 (${c.corporateVehicles.length}대)`} />

          <div
            className="m-timeline"
            aria-label="차량별 시간 예약 현황"
            style={{ maxHeight: 240, overflowY: 'auto', paddingRight: 2 }}
          >
            <div className="m-timeline-axis">
              <span />
              <div className="m-timeline-ticks">
                {ticks.map((t) => (
                  <span key={t}>{t}</span>
                ))}
              </div>
            </div>

            {c.corporateVehicles.map((v) => {
              const vBlocks = dayReservations.filter((r) => Number(r.vehicle) === Number(v.id));
              const visibleBlocks = vBlocks
                .map((r) => {
                  const sH = Number(formatTimeHHMM(r.start).slice(0, 2)) + Number(formatTimeHHMM(r.start).slice(3, 5)) / 60;
                  const eH = Number(formatTimeHHMM(r.stop).slice(0, 2)) + Number(formatTimeHHMM(r.stop).slice(3, 5)) / 60;
                  const leftPct = Math.max(0, ((sH - windowStartHour) / spanHours) * 100);
                  const rightPct = Math.min(100, ((eH - windowStartHour) / spanHours) * 100);
                  if (rightPct <= leftPct) return null;
                  const driverName = c.userById(r.driver)?.name || `직원#${r.driver}`;
                  return { id: r.id, leftPct, widthPct: rightPct - leftPct, driverName };
                })
                .filter(Boolean);

              return (
                <button
                  type="button"
                  key={v.id}
                  className="m-timeline-row"
                  aria-pressed={Number(effectiveVehicleId) === Number(v.id)}
                  onClick={() => selectVehicle(v)}
                >
                  <span className="m-timeline-plate">{v.plate}</span>
                  <span className="m-timeline-track">
                    {visibleBlocks.length === 0 && <span className="m-timeline-free-label">이용 가능</span>}
                    {visibleBlocks.map((b) => (
                      <span
                        key={b.id}
                        className="m-timeline-block"
                        style={{ left: `${b.leftPct}%`, width: `${b.widthPct}%` }}
                        title={`${b.driverName} 예약`}
                      >
                        {b.driverName}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>

          {liveConflict && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <WarningBanner tone="warn">{liveConflict.message}</WarningBanner>
              {normalizedAltSlot && (
                <button
                  type="button"
                  className="m-btn m-btn--secondary"
                  onClick={() => applyAltSlot(normalizedAltSlot)}
                >
                  가장 가까운 빈 시간 ({normalizedAltSlot.label}) 선택
                </button>
              )}
              {liveConflict.alternativeVehicles?.slice(0, 3).map((altCar) => (
                <button
                  key={altCar.id}
                  type="button"
                  className="m-btn m-btn--secondary"
                  onClick={() => updateReserveAndCheck({ vehicleId: altCar.id })}
                >
                  대안 차량 ({altCar.shortModel || altCar.model} · {altCar.plate}) 선택
                </button>
              ))}
            </div>
          )}

          {c.corporateVehicles.map((v, idx) => {
            const conflict = !invalidTime
              ? findSlotConflict(c.reservations, {
                  vehicle: v.id,
                  start: reqStart,
                  stop: reqStop,
                })
              : null;
            const isSelected = Number(effectiveVehicleId) === Number(v.id);
            if (idx < 2) {
              return (
                <VehicleCard
                  key={v.id}
                  vehicle={v}
                  selected={isSelected && !conflict}
                  muted={!isSelected}
                  badge={conflict ? '예약 중' : isSelected ? '선택됨' : '예약 가능'}
                  onClick={() => selectVehicle(v)}
                />
              );
            }
            return (
              <InfoRow
                key={v.id}
                icon={<DocIcon size={17} />}
                label={`${v.shortModel || v.model} · ${v.plate}`}
                pill={conflict ? '예약 중' : isSelected ? '선택됨' : '예약 가능'}
                pillTone={conflict ? 'warn' : isSelected ? 'ok' : 'info'}
                highlight={isSelected && !conflict}
                onClick={() => selectVehicle(v)}
              />
            );
          })}
        </GlassPanel>
      </>
    ),
    cta: {
      label: c.vehicleById(effectiveVehicleId)
        ? `${c.vehicleById(effectiveVehicleId).plate} 차량으로 계속`
        : '선택한 차량으로 계속',
      onClick: c.continueToReserveConfirm,
      disabled: invalidTime || c.corporateVehicles.length === 0,
    },
  };
}

// S06 예약 확인
export function ScreenS06({ c }) {
  const { date, startTime, stopTime, vehicleId, destination, projectId } = c.reserveForm;
  const car = c.vehicleById(vehicleId) || c.corporateVehicles[0];
  const project = c.projectById(projectId);
  const start = toKstIso(date, startTime);
  const stop = toKstIso(date, stopTime);
  const duration = getDurationHours(start, stop);
  const normalizedAltSlot = c.reserveConflict?.alternativeSlot
    ? normalizeAlternativeSlot(c.reserveConflict.alternativeSlot, date)
    : null;

  return {
    content: (
      <>
        <PageTitle icon={<CalendarIcon size={24} />} title="예약 확인" onBack={() => c.go('S05')} />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />
          <InfoRow
            icon={<UserIcon size={17} />}
            label="예약자"
            value={c.actor ? `${c.actor.name} · ${c.actor.dept}` : '데모A · 개발팀'}
          />
          <InfoRow icon={<CalendarIcon size={17} />} label="날짜" value={formatDateKorean(date)} />
          <InfoRow icon={<ClockIcon size={17} />} label="시간" value={`${startTime} – ${stopTime}`} />
        </GlassPanel>

        {c.reserveConflict && (
          <GlassPanel className="m-panel--compact">
            <WarningBanner tone="warn">{c.reserveConflict.message}</WarningBanner>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {normalizedAltSlot && (
                <button
                  type="button"
                  className="m-btn m-btn--secondary"
                  onClick={() => {
                    c.setReserveForm((prev) => ({
                      ...prev,
                      date: normalizedAltSlot.date || prev.date,
                      startTime: normalizedAltSlot.startHour,
                      stopTime: normalizedAltSlot.stopHour,
                    }));
                    c.setReserveConflict(null);
                  }}
                >
                  가장 가까운 빈 시간 ({normalizedAltSlot.label}) 적용
                </button>
              )}
              {c.reserveConflict.alternativeVehicles?.slice(0, 3).map((altCar) => (
                <button
                  key={altCar.id}
                  type="button"
                  className="m-btn m-btn--secondary"
                  onClick={() => {
                    c.setReserveForm((prev) => ({
                      ...prev,
                      vehicleId: altCar.id,
                    }));
                    c.setReserveConflict(null);
                  }}
                >
                  대안 차량 ({altCar.shortModel || altCar.model} · {altCar.plate}) 선택
                </button>
              ))}
              <button type="button" className="m-btn m-btn--secondary" onClick={() => c.go('S05')}>
                차량·시간 다시 선택
              </button>
            </div>
          </GlassPanel>
        )}

        <GlassPanel>
          <InputField
            id="s06-dest"
            icon={<PinIcon size={16} />}
            label="목적지"
            value={destination}
            onChange={(val) => c.setReserveForm((prev) => ({ ...prev, destination: val }))}
            placeholder="목적지 입력"
          />
          <InputField
            id="s06-project"
            icon={<FolderIcon size={16} />}
            label="프로젝트 검색"
            value={project ? project.name : ''}
            readOnly
            placeholder="프로젝트 선택"
            onClick={() => c.openProjectPicker('S06', projectId)}
          />
          <InfoRow
            icon={<ClockIcon size={17} />}
            label="이용 시간"
            value={`${duration}시간`}
            highlight
          />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '예약 확정',
      onClick: c.submitReservation,
      disabled: c.busy,
    },
  };
}

// S07 내 예약
export function ScreenS07({ c }) {
  const mine = c.reservations.filter((r) => !c.actor || Number(r.driver) === Number(c.actor.id));
  const filtered = mine.filter((r) => {
    if (c.myReserveTab === 'cancelled') return Boolean(r.cancelled);
    if (c.myReserveTab === 'done') {
      return !r.cancelled && c.trips.some((t) => Number(t.reservation) === Number(r.id) && t.state === 'done');
    }
    return !r.cancelled && !c.trips.some((t) => Number(t.reservation) === Number(r.id) && t.state === 'done');
  });

  const current =
    filtered.find((r) => Number(r.id) === Number(c.activeReservationId)) || filtered[0] || null;
  const car = current ? c.vehicleById(current.vehicle) : c.corporateVehicles[0];
  const project = current ? c.projectById(current.project) : null;

  return {
    content: (
      <>
        <PageTitle icon={<CalendarIcon size={24} />} title="내 예약" />

        <GlassPanel>
          {current && <VehicleCard vehicle={car} badge="법인차량" />}

          <SegmentControl
            ariaLabel="예약 상태 탭"
            value={c.myReserveTab}
            options={[
              { value: 'upcoming', label: '예정' },
              { value: 'done', label: '이용 완료' },
              { value: 'cancelled', label: '취소' },
            ]}
            onChange={c.setMyReserveTab}
          />

          {!current ? (
            <p className="m-helper" style={{ textAlign: 'center', padding: '18px 0' }}>
              해당 상태의 예약이 없습니다.
            </p>
          ) : (
            <>
              <InfoRow
                icon={<UserIcon size={17} />}
                label="예약자"
                value={c.userById(current.driver)?.name || c.actor?.name || '데모A'}
              />
              <InfoRow
                icon={<DocIcon size={17} />}
                label={formatDateMonthDay(current.start)}
                value={`${formatTimeHHMM(current.start)} – ${formatTimeHHMM(current.stop)}`}
              />
              <InfoRow icon={<FolderIcon size={17} />} label="프로젝트" value={project?.name || 'AX 설비 점검'} />
              <InfoRow icon={<PinIcon size={17} />} label="목적지" value={current.destination || '판교'} />

              {c.myReserveTab === 'upcoming' && (
                <div className="m-btn-row">
                  <button
                    type="button"
                    className="m-btn m-btn--secondary"
                    onClick={() => c.openEditReservation(current)}
                  >
                    예약 변경
                  </button>
                  <button
                    type="button"
                    className="m-btn m-btn--secondary"
                    onClick={() => {
                      c.setActiveReservationId(current.id);
                      c.go('S09');
                    }}
                  >
                    예약 취소
                  </button>
                </div>
              )}

              {filtered.length > 1 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                  <p className="m-helper">다른 예약 선택 ({filtered.length}건)</p>
                  {filtered.map((item) => {
                    const v = c.vehicleById(item.vehicle);
                    return (
                      <InfoRow
                        key={item.id}
                        icon={<CalendarIcon size={16} />}
                        label={`${v?.shortModel || '차량'} · ${formatDateMonthDay(item.start)}`}
                        pill={item.id === current.id ? '선택됨' : undefined}
                        value={
                          item.id === current.id
                            ? undefined
                            : `${formatTimeHHMM(item.start)}–${formatTimeHHMM(item.stop)}`
                        }
                        onClick={() => c.setActiveReservationId(item.id)}
                      />
                    );
                  })}
                </div>
              )}
            </>
          )}
        </GlassPanel>

        <GlassPanel className="m-panel--compact">
          <p className="m-helper">예약 정보는 운행 시작 화면에 자동으로 입력됩니다.</p>
        </GlassPanel>
      </>
    ),
    cta:
      current && c.myReserveTab === 'upcoming'
        ? { label: '운행 시작', onClick: () => c.startFromReservation(current) }
        : { label: '새 차량 예약', onClick: () => c.go('S05') },
  };
}

// S08 예약 변경
export function ScreenS08({ c }) {
  const target =
    c.reservations.find((r) => Number(r.id) === Number(c.editReserveForm.id)) || c.myTodayReservation;
  const car = target ? c.vehicleById(target.vehicle) : c.corporateVehicles[0];
  const currentRangeVal = `${c.editReserveForm.startTime}-${c.editReserveForm.stopTime}`;
  const reqStart = toKstIso(c.editReserveForm.date, c.editReserveForm.startTime);
  const reqStop = toKstIso(c.editReserveForm.date, c.editReserveForm.stopTime);
  const durationHours = Math.max(1, Math.round(getDurationHours(reqStart, reqStop)));

  const liveDriverOverlap = target
    ? findSlotConflict(c.reservations, {
        driver: target.driver,
        start: reqStart,
        stop: reqStop,
        excludeId: target.id,
      })
    : null;
  const liveOverlap = target
    ? findSlotConflict(c.reservations, {
        vehicle: target.vehicle,
        start: reqStart,
        stop: reqStop,
        excludeId: target.id,
      })
    : null;

  const computedAltSlot = target
    ? suggestAlternativeSlot(c.reservations, {
        vehicle: target.vehicle,
        driver: target.driver,
        date: c.editReserveForm.date,
        durationHours,
        excludeId: target.id,
        preferFromHour: Number(String(c.editReserveForm.startTime || '09:00').slice(0, 2)) || 9,
        skipStart: target.start,
      })
    : null;

  const conflict =
    c.editReserveConflict ||
    (liveDriverOverlap
      ? {
          kind: 'driver',
          message: `이미 ${formatTimeHHMM(liveDriverOverlap.start)}–${formatTimeHHMM(liveDriverOverlap.stop)} 예약이 있습니다. 기존 예약은 유지됩니다.`,
          alternativeSlot: computedAltSlot,
        }
      : liveOverlap
        ? {
            kind: 'vehicle',
            message: `${Number(formatTimeHHMM(liveOverlap.start).slice(0, 2))}시부터 ${c.userById(liveOverlap.driver)?.name || '다른 직원'} 님이 예약했습니다. 기존 예약은 유지됩니다.`,
            alternativeSlot: computedAltSlot,
          }
        : null);

  const altSlot = normalizeAlternativeSlot(
    conflict?.alternativeSlot || computedAltSlot,
    c.editReserveForm.date,
  );

  const rangeOptions = EDIT_RANGE_OPTIONS.some((o) => o.value === currentRangeVal)
    ? EDIT_RANGE_OPTIONS
    : [
        ...EDIT_RANGE_OPTIONS,
        {
          value: currentRangeVal,
          label: `${c.editReserveForm.startTime} – ${c.editReserveForm.stopTime}`,
          startTime: c.editReserveForm.startTime,
          stopTime: c.editReserveForm.stopTime,
        },
      ];

  return {
    content: (
      <>
        <PageTitle icon={<CalendarIcon size={24} />} title="예약 변경" onBack={() => c.go('S07')} />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />

          <InputField
            id="s08-date"
            icon={<CalendarIcon size={16} />}
            label="예약일"
            type="date"
            value={c.editReserveForm.date}
            displayValue={formatDateDotShort(c.editReserveForm.date).replace(/\.\s*[월화수목금토일]$/, '.')}
            onChange={(val) => c.updateEditReserveForm({ date: val })}
          />

          <InputField
            id="s08-range"
            icon={<ClockIcon size={16} />}
            label="변경 시간"
            value={currentRangeVal}
            options={rangeOptions}
            rightIcon="chevron"
            onChange={(val) => {
              const found = rangeOptions.find((o) => o.value === val);
              if (found) {
                c.updateEditReserveForm({ startTime: found.startTime, stopTime: found.stopTime });
              }
            }}
          />

          {conflict && <WarningBanner tone="warn">{conflict.message}</WarningBanner>}
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<ClockIcon size={17} />} title="가능한 다른 시간" />
          <InfoRow
            icon={<CalendarIcon size={17} />}
            label="기존 예약"
            value={
              target
                ? `${formatTimeHHMM(target.start)} – ${formatTimeHHMM(target.stop)}`
                : '09:00 – 12:00'
            }
          />
          {altSlot ? (
            <InfoRow
              icon={<DocIcon size={17} />}
              label="변경 가능"
              value={altSlot.label}
              onClick={() =>
                c.updateEditReserveForm({
                  date: altSlot.date || c.editReserveForm.date,
                  startTime: altSlot.startHour,
                  stopTime: altSlot.stopHour,
                })
              }
            />
          ) : (
            <p className="m-helper">같은 길이로 변경 가능한 빈 시간이 없습니다. 날짜를 바꿔 주세요.</p>
          )}
        </GlassPanel>
      </>
    ),
    cta: conflict
      ? altSlot
        ? {
            label: `${altSlot.label}로 변경`,
            onClick: () => c.submitEditReservation(altSlot),
            disabled: c.busy,
          }
        : {
            label: '기존 예약 유지',
            onClick: () => c.go('S07'),
            disabled: c.busy,
          }
      : {
          label: `${c.editReserveForm.startTime} – ${c.editReserveForm.stopTime}로 변경`,
          onClick: () => c.submitEditReservation(null),
          disabled: c.busy,
        },
  };
}

// S09 예약 취소
export function ScreenS09({ c }) {
  const target =
    c.reservations.find((r) => Number(r.id) === Number(c.activeReservationId)) || c.myTodayReservation;
  const car = target ? c.vehicleById(target.vehicle) : c.corporateVehicles[0];

  return {
    content: (
      <>
        <PageTitle icon={<CalendarIcon size={24} />} title="예약 취소" />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />
          <InfoRow
            icon={<UserIcon size={17} />}
            label="예약자"
            value={c.userById(target?.driver)?.name || c.actor?.name || '데모A'}
          />
          <InfoRow
            icon={<DocIcon size={17} />}
            label={formatDateMonthDay(target?.start || '2026-12-19')}
            value={
              target ? `${formatTimeHHMM(target.start)} – ${formatTimeHHMM(target.stop)}` : '09:00 – 12:00'
            }
          />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<CalendarIcon size={17} />} title="이 예약을 취소할까요?" />
          <p className="m-helper">취소하면 다른 직원이 이 시간에 차량을 예약할 수 있습니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      dual: true,
      left: { label: '예약 유지', onClick: () => c.go('S07'), disabled: c.busy },
      right: { label: '취소 확정', onClick: c.confirmCancelReservation, disabled: c.busy },
    },
  };
}

// S54 예약 취소 완료
export function ScreenS54({ c }) {
  const cancelled = c.cancelledReservation;
  const car = cancelled ? c.vehicleById(cancelled.vehicle) : c.corporateVehicles[0];

  return {
    content: (
      <>
        <PageTitle icon={<CalendarIcon size={24} />} title="예약 취소 완료" />

        <GlassPanel>
          <SectionHeading icon={<CalendarIcon size={17} />} title="취소된 예약" />
          <InfoRow
            icon={<CarIcon size={17} />}
            label="차량"
            value={`${car?.shortModel || '카니발'} · ${car?.plate || '12가 3456'}`}
          />
          <InfoRow
            icon={<DocIcon size={17} />}
            label="이용일"
            value={formatDateKorean(cancelled?.start || '2026-12-19')}
          />
          <InfoRow
            icon={<ClockIcon size={17} />}
            label="예약 시간"
            value={
              cancelled
                ? `${formatTimeHHMM(cancelled.start)} – ${formatTimeHHMM(cancelled.stop)}`
                : '09:00 – 12:00'
            }
          />
          <InfoRow icon={<DocIcon size={17} />} label="상태" pill="취소됨" />
        </GlassPanel>

        <GlassPanel className="m-panel--compact">
          <p className="m-helper">다른 직원이 해당 시간대를 예약할 수 있습니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '차량 예약으로',
      onClick: () => c.go('S05'),
    },
  };
}
