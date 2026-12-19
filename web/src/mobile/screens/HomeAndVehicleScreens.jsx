import React from 'react';
import {
  CalendarIcon,
  CarIcon,
  ClockIcon,
  DocIcon,
  FolderIcon,
  GaugeIcon,
  PinIcon,
  SearchIcon,
  SendIcon,
  UserIcon,
  UsersIcon,
  WalletIcon,
  WrenchIcon,
} from '../components/Icons.jsx';
import {
  GlassPanel,
  InfoRow,
  InputField,
  PageTitle,
  SectionHeading,
  SegmentControl,
  StatusPill,
  WarningBanner,
} from '../components/Layout.jsx';
import { VehicleCard } from '../components/Visuals.jsx';
import {
  findSlotConflict,
  formatDateKorean,
  formatKm,
  formatNumber,
  formatTimeHHMM,
} from '../utils/format.js';

// S01 직원 선택
export function ScreenS01({ c }) {
  const nameCounts = c.users.reduce((acc, u) => {
    acc[u.name] = (acc[u.name] || 0) + 1;
    return acc;
  }, {});

  return {
    content: (
      <>
        <PageTitle icon={<UsersIcon size={24} />} title="직원 선택" />
        <GlassPanel>
          <InputField
            id="s01-user-search"
            icon={<SearchIcon size={17} />}
            label="이름 또는 부서 검색"
            value={c.userQuery}
            onChange={c.searchUsers}
            placeholder="이름 또는 부서 입력"
          />

          <SectionHeading icon={<SearchIcon size={17} />} title="조직도 검색 결과" />

          {c.users.length === 0 ? (
            <p className="m-helper" style={{ textAlign: 'center', padding: '16px 0' }}>
              일치하는 직원이 없습니다.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {c.users.map((u) => {
                const selected = Number(c.pendingActorId) === Number(u.id);
                const isDup = nameCounts[u.name] > 1;
                const display = isDup ? `${u.name} · ${u.dept} (#${u.id})` : `${u.name} · ${u.dept}`;
                return (
                  <InfoRow
                    key={u.id}
                    icon={<DocIcon size={17} />}
                    label={display}
                    pill={selected ? '선택됨' : undefined}
                    value={selected ? undefined : '선택'}
                    onClick={() => c.setPendingActorId(u.id)}
                  />
                );
              })}
            </div>
          )}

          <p className="m-helper">선택한 직원의 부서가 운행기록에 자동 입력됩니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '이 직원으로 계속',
      onClick: c.confirmActor,
      disabled: c.users.length === 0,
    },
  };
}

// S02 오늘의 운행 (홈 화면 + 진행 중 운행 복구)
export function ScreenS02({ c }) {
  const res = c.myTodayReservation;
  const resVehicle = res ? c.vehicleById(res.vehicle) : c.corporateVehicles[0];
  const resProject = res ? c.projectById(res.project) : null;
  const running = c.runningTrip;
  const runningVehicle = running ? c.vehicleById(running.vehicleId ?? running.vehicle) : null;

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="오늘의 운행" />

        {running && (
          <GlassPanel className="m-running-card">
            <SectionHeading
              icon={<SendIcon size={17} />}
              title="진행 중인 운행이 있습니다"
              right={<StatusPill tone="info">운행 중</StatusPill>}
            />
            <InfoRow
              icon={<CarIcon size={17} />}
              label={runningVehicle ? `${runningVehicle.model} · ${runningVehicle.plate}` : '운행 차량'}
              value={formatKm(running.odo1)}
            />
            <InfoRow
              icon={<PinIcon size={17} />}
              label="운행 경로"
              value={`${running.origin || '본사'} → ${running.destination || '판교'}`}
            />
            <button type="button" className="m-btn m-btn--secondary" onClick={() => c.go('S15')}>
              운행 화면으로 복귀
            </button>
          </GlassPanel>
        )}

        <GlassPanel>
          {res ? (
            <>
              <VehicleCard vehicle={resVehicle} badge="법인차량" />
              <InfoRow
                icon={<DocIcon size={17} />}
                label={formatDateKorean(res.start)}
                pill="예약 확정"
              />
              <InfoRow
                icon={<ClockIcon size={17} />}
                label="이용 시간"
                value={`${formatTimeHHMM(res.start)} – ${formatTimeHHMM(res.stop)}`}
              />
              <InfoRow icon={<PinIcon size={17} />} label="목적지" value={res.destination || '판교'} />
              <InfoRow
                icon={<FolderIcon size={17} />}
                label="프로젝트"
                value={resProject?.name || 'AX 설비 점검'}
              />
            </>
          ) : (
            <>
              <SectionHeading icon={<CalendarIcon size={17} />} title="오늘 예정된 예약이 없습니다" />
              <p className="m-helper">법인차량을 예약하거나 바로 차량을 선택해 운행을 시작할 수 있습니다.</p>
            </>
          )}
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="바로가기" />
          <InfoRow
            icon={<CalendarIcon size={17} />}
            label="내 예약 관리"
            arrow
            onClick={() => c.go('S07')}
          />
          <InfoRow
            icon={<CarIcon size={17} />}
            label="법인차량 예약"
            arrow
            onClick={() => c.go('S05')}
          />
          <InfoRow
            icon={<CarIcon size={17} />}
            label="개인차량 운행"
            arrow
            onClick={() => c.go('S04')}
          />
          <InfoRow
            icon={<WalletIcon size={17} />}
            label="개인 경비 내역"
            arrow
            onClick={() => c.openHistory('2026-12')}
          />
        </GlassPanel>
      </>
    ),
    cta: running
      ? { label: '운행 중인 기록 이어가기', onClick: () => c.go('S15') }
      : res
        ? { label: '예약 차량으로 운행 시작', onClick: () => c.startFromReservation(res) }
        : { label: '차량 선택하고 운행 시작', onClick: () => c.go('S03') },
  };
}

// S03 차량 선택
export function ScreenS03({ c }) {
  const myRes = c.myTodayReservation;
  const reservedVehicle = myRes ? c.vehicleById(myRes.vehicle) : c.corporateVehicles[0];
  function selectCar(id) {
    c.setSelectedVehicleId(id);
    c.setReserveForm(prev => ({ ...prev, vehicleId: id }));
    c.setReserveConflict(null);
    c.setVehicleBusyNotice(null);
  }
  const selectedCar = c.vehicleById(c.selectedVehicleId) || reservedVehicle;
  const selectedShort = selectedCar?.shortModel || selectedCar?.model?.split(' ').slice(-1)[0] || '차량';

  const nowStart = myRes?.start || '2026-12-19T10:00:00+09:00';
  const nowStop = myRes?.stop || '2026-12-19T11:00:00+09:00';

  function handleBusyVehicleClick(v, busyBooking) {
    const driverName = c.userById(busyBooking.driver)?.name || '다른 직원';
    const altFree = c.corporateVehicles.find(
      (other) =>
        other.id !== v.id &&
        !findSlotConflict(c.reservations, {
          vehicle: other.id,
          start: nowStart,
          stop: nowStop,
          excludeId: myRes?.id,
        }),
    );
    c.setVehicleBusyNotice({
      vehicle: v,
      message: `${v.shortModel || v.model} (${v.plate})은 ${formatTimeHHMM(busyBooking.start)}–${formatTimeHHMM(busyBooking.stop)}에 ${driverName} 님이 예약 중입니다.`,
      alternativeVehicle: altFree || null,
    });
  }

  return {
    content: (
      <>
        <PageTitle icon={<CarIcon size={24} />} title="차량 선택" />

        <GlassPanel>
          <SegmentControl
            ariaLabel="차량 구분"
            value="corporate"
            options={[
              { value: 'corporate', label: '법인차량' },
              { value: 'personal', label: '개인차량' },
            ]}
            onChange={(val) => {
              if (val === 'personal') c.go('S04');
            }}
          />

        </GlassPanel>

        {selectedCar && (
          <div className="m-selected-vehicle" role="status" aria-atomic="true">
            <VehicleCard vehicle={selectedCar} selected badge="선택됨" />
          </div>
        )}

        <GlassPanel>
          <SectionHeading icon={<CarIcon size={17} />} title="법인차량 목록" />
          {reservedVehicle && (
            <InfoRow
              icon={<CarIcon size={17} />}
              label={`${reservedVehicle.model} · ${reservedVehicle.plate}`}
              pill={myRes ? '내 예약' : '최근 이용'}
              onClick={() => selectCar(reservedVehicle.id)}
            />
          )}

          {myRes && (
            <>
              <InfoRow
                icon={<ClockIcon size={17} />}
                label="예약 시간"
                value={`${formatTimeHHMM(myRes.start)} – ${formatTimeHHMM(myRes.stop)}`}
              />
              <InfoRow
                icon={<UserIcon size={17} />}
                label="예약자"
                value={c.userById(myRes.driver)?.name || c.actor?.name || '데모A'}
              />
            </>
          )}

          {c.vehicleBusyNotice && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <WarningBanner tone="warn">{c.vehicleBusyNotice.message}</WarningBanner>
              <div className="m-btn-row">
                {c.vehicleBusyNotice.alternativeVehicle && (
                  <button
                    type="button"
                    className="m-btn m-btn--secondary"
                    onClick={() => selectCar(c.vehicleBusyNotice.alternativeVehicle.id)}
                  >
                    {c.vehicleBusyNotice.alternativeVehicle.shortModel || c.vehicleBusyNotice.alternativeVehicle.model} 선택
                  </button>
                )}
                <button
                  type="button"
                  className="m-btn m-btn--secondary"
                  onClick={() => {
                    const nextForm = {
                      ...c.reserveForm,
                      vehicleId: c.vehicleBusyNotice.vehicle.id,
                    };
                    c.setReserveForm(nextForm);
                    c.setReserveConflict(c.evaluateReserveConflict(nextForm));
                    c.setVehicleBusyNotice(null);
                    c.go('S05');
                  }}
                >
                  빈 시간 예약하기
                </button>
              </div>
            </div>
          )}

          {c.corporateVehicles.filter(v => v.id !== reservedVehicle?.id).map((v, idx) => {
            const busyByOther = findSlotConflict(c.reservations, {
              vehicle: v.id,
              start: nowStart,
              stop: nowStop,
              excludeId: myRes?.id,
            });
            const isSelected = Number(c.selectedVehicleId) === Number(v.id);
            if (idx === 0) {
              return (
                <VehicleCard
                  key={v.id}
                  vehicle={v}
                  muted={!isSelected}
                  selected={isSelected && !busyByOther}
                  badge={busyByOther ? '예약 중' : isSelected ? '선택됨' : '예약 가능'}
                  onClick={() => {
                    if (busyByOther) handleBusyVehicleClick(v, busyByOther);
                    else selectCar(v.id);
                  }}
                />
              );
            }
            return (
              <InfoRow
                key={v.id}
                icon={<DocIcon size={17} />}
                label={`${v.shortModel || v.model} · ${v.plate}`}
                pill={busyByOther ? '예약 중' : isSelected ? '선택됨' : undefined}
                pillTone={busyByOther ? 'warn' : 'info'}
                value={!busyByOther && !isSelected ? '예약 가능' : undefined}
                onClick={() => {
                  if (busyByOther) handleBusyVehicleClick(v, busyByOther);
                  else selectCar(v.id);
                }}
              />
            );
          })}

          <button type="button" className="m-btn m-btn--secondary" onClick={() => c.go('S05')}>
            예약 현황 보기
          </button>
        </GlassPanel>
      </>
    ),
    cta: {
      label: `${selectedShort}로 계속`,
      onClick: () => c.proceedWithVehicle(selectedCar?.id),
      disabled: !selectedCar,
    },
  };
}

// S04 개인차량 등록
export function ScreenS04({ c }) {
  const hasPersonal = c.personalVehicles.length > 0;
  const selectedPersonal = c.personalVehicles.find((v) => Number(v.id) === Number(c.selectedVehicleId));

  return {
    content: (
      <>
        <PageTitle icon={<CarIcon size={24} />} title="개인차량 등록" />

        <GlassPanel>
          <SegmentControl
            ariaLabel="차량 구분"
            value="personal"
            options={[
              { value: 'corporate', label: '법인차량' },
              { value: 'personal', label: '개인차량' },
            ]}
            onChange={(val) => {
              if (val === 'corporate') c.go('S03');
            }}
          />

          <SectionHeading icon={<CarIcon size={17} />} title="내 차량" />
          {!hasPersonal ? (
            <p className="m-helper">등록한 개인차량이 없습니다.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {c.personalVehicles.map((v) => {
                const isSelected = Number(c.selectedVehicleId) === Number(v.id);
                return (
                  <VehicleCard
                    key={v.id}
                    vehicle={v}
                    badge={isSelected ? '선택됨' : '선택'}
                    selected={isSelected}
                    muted={!isSelected}
                    onClick={() => c.setSelectedVehicleId(v.id)}
                  />
                );
              })}
              {selectedPersonal && (
                <button
                  type="button"
                  className="m-btn m-btn--secondary"
                  onClick={() => c.proceedWithVehicle(selectedPersonal.id)}
                >
                  선택한 내 차량으로 운행 시작
                </button>
              )}
            </div>
          )}
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<CarIcon size={17} />} title="새 차량 정보" />
          <InputField
            id="s04-plate"
            icon={<CarIcon size={16} />}
            label="차량번호"
            value={c.personalForm.plate}
            onChange={(val) => c.setPersonalForm((p) => ({ ...p, plate: val }))}
            placeholder="예: 78라 4567"
            error={c.personalError && !c.personalForm.plate.trim() ? '차량번호를 입력해 주세요.' : ''}
          />
          <InputField
            id="s04-model"
            icon={<DocIcon size={16} />}
            label="차종"
            value={c.personalForm.model}
            onChange={(val) => c.setPersonalForm((p) => ({ ...p, model: val }))}
            placeholder="예: 아반떼"
            error={c.personalError && c.personalForm.plate.trim() ? c.personalError : ''}
          />
          <p className="m-helper">등록한 차량은 다음 운행부터 바로 선택할 수 있습니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '등록하고 선택',
      onClick: c.registerPersonalVehicle,
      disabled: c.busy,
    },
  };
}

// S47 정비 알림 (O-02 모바일 UI)
export function ScreenS47({ c }) {
  const alert = c.primaryMaintenanceAlert;
  const car = c.vehicleById(alert.vehicle) || c.corporateVehicles[0];

  return {
    content: (
      <>
        <PageTitle icon={<WrenchIcon size={24} />} title="정비 알림" />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />
          <WarningBanner tone="warn">
            {alert.item} 교체까지 {formatNumber(alert.remainingKm)} km 남았습니다.
          </WarningBanner>
          <InfoRow icon={<GaugeIcon size={17} />} label="현재 누적거리" value={formatKm(alert.currentOdo)} />
          <InfoRow icon={<DocIcon size={17} />} label="교환 기준" value={formatKm(alert.nextThresholdOdo)} />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<CarIcon size={17} />} title="차량 인수 전 확인" />
          <InfoRow icon={<WrenchIcon size={17} />} label="정비 담당" value={alert.manager || 'P&C 차량관리'} />
          <InfoRow icon={<WrenchIcon size={17} />} label="최근 정비" value={alert.lastServiceDate || '2026. 11. 02.'} />
          <InfoRow icon={<DocIcon size={17} />} label="교환 주기" value={formatKm(alert.cycleKm || 10000)} />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '알림 확인',
      onClick: () => c.go(c.returnScreen === 'S15' ? 'S15' : 'S03'),
    },
  };
}
