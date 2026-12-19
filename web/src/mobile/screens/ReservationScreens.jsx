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
  pad2,
  suggestAlternativeSlot,
  suggestAlternativeVehicles,
  todayKst,
  toKstIso,
} from '../utils/format.js';

const TIME_OPTIONS = Array.from({ length: 15 }, (_, idx) => {
  const hh = pad2(idx + 8);
  return { value: `${hh}:00`, label: `${hh}:00` };
});

function ConflictSuggestions({ conflict, onSelectSlot, onSelectVehicle }) {
  if (!conflict) return null;
  const altVehicles = Array.isArray(conflict.alternativeVehicles) ? conflict.alternativeVehicles : [];
  return (
    <div className="m-conflict-box">
      <WarningBanner tone="warn">{conflict.message}</WarningBanner>
      {conflict.alternativeSlot && (
        <button
          type="button"
          className="m-btn m-btn--secondary"
          onClick={() => onSelectSlot(conflict.alternativeSlot)}
        >
          가장 가까운 빈 시간 ({conflict.alternativeSlot.label})
        </button>
      )}
      {altVehicles.slice(0, 2).map((altCar) => (
        <button
          key={altCar.id}
          type="button"
          className="m-btn m-btn--secondary"
          onClick={() => onSelectVehicle(altCar.id)}
        >
          다른 차량 ({altCar.shortModel || altCar.model} · {altCar.plate})
        </button>
      ))}
    </div>
  );
}

// S05 차량 예약
export function ScreenS05({ c }) {
  const { date, startTime, stopTime, vehicleId } = c.reserveForm;
  const availList = c.vehicleAvailability || [];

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

  const availableCount = availList.filter((v) => v.available).length;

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
            onChange={(val) => {
              c.setReserveForm((prev) => ({ ...prev, date: val }));
              c.setReserveConflict(null);
            }}
          />

          <div className="m-field-grid">
            <InputField
              id="s05-start"
              label="시작 시간"
              value={startTime}
              options={TIME_OPTIONS}
              rightIcon={<ClockIcon size={17} />}
              onChange={(val) => {
                c.setReserveForm((prev) => ({ ...prev, startTime: val }));
                c.setReserveConflict(null);
              }}
            />
            <InputField
              id="s05-stop"
              label="종료 시간"
              value={stopTime}
              options={TIME_OPTIONS}
              rightIcon={<ClockIcon size={17} />}
              onChange={(val) => {
                c.setReserveForm((prev) => ({ ...prev, stopTime: val }));
                c.setReserveConflict(null);
              }}
            />
          </div>
        </GlassPanel>

        <GlassPanel>
          <SectionHeading
            title={`차량 선택 (${availableCount}/${availList.length}대 이용 가능)`}
          />

          <ConflictSuggestions
            conflict={c.reserveConflict}
            onSelectSlot={c.applyReserveAlternativeSlot}
            onSelectVehicle={c.applyReserveAlternativeVehicle}
          />

          <div className="m-vehicle-list">
            {availList.map((v) => {
              const isSelected = Number(vehicleId) === Number(v.id);
              const badgePill = v.available
                ? isSelected
                  ? { label: '선택됨', tone: 'info' }
                  : { label: '이용 가능', tone: 'success' }
                : { label: '이용 불가', tone: 'danger' };
              return (
                <VehicleCard
                  key={v.id}
                  vehicle={v}
                  selected={isSelected && v.available}
                  muted={!v.available || !isSelected}
                  badgePill={badgePill}
                  subtitle={v.available ? null : v.reason || '해당 시간 예약 충돌'}
                  subtitleTone={v.available ? 'muted' : 'danger'}
                  onClick={() => c.selectReserveVehicle(v)}
                />
              );
            })}
          </div>
        </GlassPanel>

        <GlassPanel className="m-panel--compact">
          <SectionHeading title="시간대별 예약 현황" />

          <div className="m-timeline" aria-label="차량별 시간 예약 현황">
            <div className="m-timeline-axis">
              <span />
              <div className="m-timeline-ticks">
                {ticks.map((t) => (
                  <span key={t}>{t}</span>
                ))}
              </div>
            </div>

            {availList.map((v) => {
              const vBlocks = dayReservations.filter((r) => Number(r.vehicle) === Number(v.id));
              const visibleBlocks = vBlocks
                .map((r) => {
                  const sH = Number(formatTimeHHMM(r.start).slice(0, 2));
                  const eH = Number(formatTimeHHMM(r.stop).slice(0, 2));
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
                  aria-pressed={Number(vehicleId) === Number(v.id)}
                  onClick={() => c.selectReserveVehicle(v)}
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
        </GlassPanel>
      </>
    ),
    cta: {
      label: c.vehicleById(vehicleId) ? c.vehicleById(vehicleId).plate + ' 차량으로 계속' : '선택한 차량으로 계속',
      onClick: c.continueToReserveConfirm,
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

  return {
    content: (
      <>
        <PageTitle icon={<CalendarIcon size={24} />} title="예약 확인" onBack={() => c.go('S05')} />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />
          <InfoRow
            icon={<UserIcon size={17} />}
            label="예약자"
            value={c.actor ? `${c.actor.name} · ${c.actor.dept}` : '-'}
          />
          <InfoRow icon={<CalendarIcon size={17} />} label="날짜" value={formatDateKorean(date)} />
          <InfoRow icon={<ClockIcon size={17} />} label="시간" value={`${startTime} – ${stopTime}`} />
        </GlassPanel>

        {c.reserveConflict && (
          <GlassPanel className="m-panel--compact">
            <ConflictSuggestions
              conflict={c.reserveConflict}
              onSelectSlot={c.applyReserveAlternativeSlot}
              onSelectVehicle={c.applyReserveAlternativeVehicle}
            />
            <button type="button" className="m-btn m-btn--secondary" onClick={() => c.go('S05')}>
              시간·차량 다시 선택
            </button>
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
  const activeVehicleId = c.editReserveForm.vehicleId ?? target?.vehicle;
  const car = c.vehicleById(activeVehicleId) || c.corporateVehicles[0];
  const reqStart = toKstIso(c.editReserveForm.date, c.editReserveForm.startTime);
  const reqStop = toKstIso(c.editReserveForm.date, c.editReserveForm.stopTime);
  const liveOverlap = target
    ? findSlotConflict(c.reservations, {
        vehicle: activeVehicleId,
        start: reqStart,
        stop: reqStop,
        excludeId: target.id,
      })
    : null;
  const conflict =
    c.editReserveConflict ||
    (liveOverlap
      ? {
          message: `${formatTimeHHMM(liveOverlap.start)}부터 ${c.userById(liveOverlap.driver)?.name || '다른 직원'} 님이 예약했습니다. 기존 예약은 유지됩니다.`,
          alternativeSlot: suggestAlternativeSlot(c.reservations, {
            vehicle: activeVehicleId,
            date: c.editReserveForm.date,
            durationHours: Math.max(1, Math.round(getDurationHours(reqStart, reqStop))),
            excludeId: target.id,
            preferFromHour: Number(c.editReserveForm.startTime.slice(0, 2)) || 9,
            skipStart: target.start,
          }),
          alternativeVehicles: suggestAlternativeVehicles(c.corporateVehicles, c.reservations, {
            start: reqStart,
            stop: reqStop,
            excludeVehicleId: activeVehicleId,
          }),
        }
      : null);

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
            displayValue={formatDateDotShort(c.editReserveForm.date)}
            rightIcon="chevron"
            onChange={(val) => c.updateEditReserveForm({ date: val })}
          />

          <div className="m-field-grid">
            <InputField
              id="s08-start"
              label="시작 시간"
              value={c.editReserveForm.startTime}
              options={TIME_OPTIONS}
              rightIcon={<ClockIcon size={17} />}
              onChange={(val) => c.updateEditReserveForm({ startTime: val })}
            />
            <InputField
              id="s08-stop"
              label="종료 시간"
              value={c.editReserveForm.stopTime}
              options={TIME_OPTIONS}
              rightIcon={<ClockIcon size={17} />}
              onChange={(val) => c.updateEditReserveForm({ stopTime: val })}
            />
          </div>

          <ConflictSuggestions
            conflict={conflict}
            onSelectSlot={c.applyEditAlternativeSlot}
            onSelectVehicle={c.applyEditAlternativeVehicle}
          />
        </GlassPanel>

        <GlassPanel className="m-panel--compact">
          <SectionHeading icon={<ClockIcon size={17} />} title="기존 예약 정보" />
          <InfoRow
            icon={<CalendarIcon size={17} />}
            label="기존 시간"
            value={
              target
                ? `${formatDateMonthDay(target.start)} ${formatTimeHHMM(target.start)} – ${formatTimeHHMM(target.stop)}`
                : '-'
            }
          />
          <InfoRow
            icon={<PinIcon size={17} />}
            label="목적지"
            value={target?.destination || '-'}
          />
        </GlassPanel>
      </>
    ),
    cta:
      conflict && conflict.alternativeSlot
        ? {
            label: `${conflict.alternativeSlot.label}로 변경`,
            onClick: () => c.submitEditReservation(conflict.alternativeSlot, null),
            disabled: c.busy,
          }
        : {
            label: `${c.editReserveForm.startTime} – ${c.editReserveForm.stopTime}로 변경`,
            onClick: () => c.submitEditReservation(null, null),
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
            value={c.userById(target?.driver)?.name || c.actor?.name || '-'}
          />
          <InfoRow
            icon={<DocIcon size={17} />}
            label={formatDateMonthDay(target?.start || todayKst())}
            value={
              target ? `${formatTimeHHMM(target.start)} – ${formatTimeHHMM(target.stop)}` : '-'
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
            value={car ? `${car.shortModel || car.model} · ${car.plate}` : '-'}
          />
          <InfoRow
            icon={<DocIcon size={17} />}
            label="이용일"
            value={formatDateKorean(cancelled?.start || todayKst())}
          />
          <InfoRow
            icon={<ClockIcon size={17} />}
            label="예약 시간"
            value={
              cancelled
                ? `${formatTimeHHMM(cancelled.start)} – ${formatTimeHHMM(cancelled.stop)}`
                : '-'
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
