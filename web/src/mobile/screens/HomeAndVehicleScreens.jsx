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
import { findSsoUser } from '../../desktop/screens/entryDirectory.mjs';
import {
  findSlotConflict,
  formatDateDot,
  formatDateKorean,
  formatDateTimeCompact,
  formatKm,
  formatNumber,
  formatReviewStatus,
  formatTimeHHMM,
  nowKstIso,
} from '../utils/format.js';

// S01 직원 선택
// S01 사내 SSO 로그인(데모). 로그인 없이 직원 목록에서 고르는 길도 남긴다.
export function ScreenS01({ c }) {
  // ScreenRenderer가 화면별 key로 렌더하므로 여기서 훅을 써도 호출 순서가 고정된다.
  const [showList, setShowList] = React.useState(false);
  const [code, setCode] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState('');

  if (!showList) {
    const login = () => {
      if (!code.trim()) return setError('사번을 입력하세요.');
      if (!password) return setError('비밀번호를 입력하세요.');
      const user = findSsoUser(c.users, code);
      if (!user) return setError('등록되지 않은 사번입니다.');
      setError('');
      c.confirmActor(user);
    };
    return {
      content: (
        <>
          <PageTitle icon={<UserIcon size={24} />} title="사내 SSO 로그인" />
          <GlassPanel>
            <InputField id="s01-sso-code" icon={<UserIcon size={17} />} label="사번" value={code} onChange={setCode} placeholder="예: EMP-001" />
            <InputField id="s01-sso-password" icon={<DocIcon size={17} />} label="비밀번호" type="password" value={password} onChange={setPassword} />
            {error && <WarningBanner>{error}</WarningBanner>}
            <button type="button" className="m-link-btn" onClick={() => setShowList(true)}>
              로그인 없이 직원 선택으로 들어가기 (데모)
            </button>
          </GlassPanel>
        </>
      ),
      cta: { label: '로그인', onClick: login },
    };
  }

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
      onClick: () => c.confirmActor(),
      disabled: c.users.length === 0,
    },
  };
}

// S02 오늘의 운행 (상태 기반 홈 화면 — Socar 흐름)
export function ScreenS02({ c }) {
  const state = c.homeState;

  if (state.mode === 'running') {
    const running = state.trip;
    const runningVehicle = c.vehicleById(running.vehicleId ?? running.vehicle);
    const runningProject = c.projectById(running.projectId ?? running.project);
    const startAt = running.startAt || running.start;

    return {
      content: (
        <>
          <PageTitle icon={<SendIcon size={24} />} title="오늘의 운행" />

          <GlassPanel className="m-running-card">
            <SectionHeading
              icon={<SendIcon size={17} />}
              title="현재 운행 중인 차량"
              right={<StatusPill tone="info">운행 중</StatusPill>}
            />
            <VehicleCard vehicle={runningVehicle} badge={runningVehicle?.owner ? '개인차량' : '법인차량'} />
            <InfoRow
              icon={<ClockIcon size={17} />}
              label="출발 시각"
              value={formatDateTimeCompact(startAt)}
            />
            <InfoRow
              icon={<FolderIcon size={17} />}
              label="프로젝트"
              value={runningProject?.name || '-'}
            />
            <InfoRow
              icon={<PinIcon size={17} />}
              label="목적지"
              value={running.destination || '-'}
            />
            <InfoRow
              icon={<GaugeIcon size={17} />}
              label="출발 시 주행거리"
              value={formatKm(running.odo1)}
              highlight
            />
            <button type="button" className="m-btn m-btn--secondary" onClick={() => c.go('S15')}>
              운행 상세
            </button>
          </GlassPanel>
        </>
      ),
      cta: {
        label: '도착하기',
        onClick: c.openArrivalFromHome,
      },
    };
  }

  if (state.mode === 'reservation_available' || state.mode === 'reservation_upcoming') {
    const res = state.reservation;
    const isAvailable = state.mode === 'reservation_available';
    const resVehicle = c.vehicleById(res.vehicle) || c.corporateVehicles[0];
    const resProject = c.projectById(res.project);

    return {
      content: (
        <>
          <PageTitle icon={<SendIcon size={24} />} title="오늘의 운행" />

          <GlassPanel>
            <SectionHeading
              icon={<CalendarIcon size={17} />}
              title={isAvailable ? '지금 이용 가능한 예약' : '오늘 예정된 예약'}
              right={
                <StatusPill tone={isAvailable ? 'success' : 'info'}>
                  {isAvailable ? '이용 가능' : '예약 시작 전'}
                </StatusPill>
              }
            />
            <VehicleCard vehicle={resVehicle} badge="법인차량" />
            <InfoRow
              icon={<CalendarIcon size={17} />}
              label="예약일"
              value={formatDateKorean(res.start)}
            />
            <InfoRow
              icon={<ClockIcon size={17} />}
              label="예약 시간"
              value={`${formatTimeHHMM(res.start)} – ${formatTimeHHMM(res.stop)}`}
              highlight={isAvailable}
            />
            <InfoRow
              icon={<FolderIcon size={17} />}
              label="프로젝트"
              value={resProject?.name || '-'}
            />
            <InfoRow
              icon={<PinIcon size={17} />}
              label="목적지"
              value={res.destination || '-'}
            />
          </GlassPanel>
        </>
      ),
      cta: isAvailable
        ? { label: '운행 시작', onClick: () => c.startFromReservation(res) }
        : { label: '예약 상세', onClick: () => c.openReservationDetail(res) },
    };
  }

  // Priority 3: 예약과 운행이 없을 때
  const suggestion = c.recentSuggestion;
  const recentTrips = c.recentCompletedTrips || [];

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="오늘의 운행" />

        <GlassPanel>
          <SectionHeading icon={<CalendarIcon size={17} />} title="예약된 운행이 없습니다" />
          <p className="m-helper">법인차량을 예약하거나 바로 운행을 등록할 수 있습니다.</p>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => c.startQuickTrip()}
          >
            바로 운행 등록
          </button>
        </GlassPanel>

        {suggestion?.vehicle && (
          <GlassPanel className="m-panel--compact">
            <SectionHeading
              icon={<CarIcon size={17} />}
              title="최근 사용 제안"
              right={<StatusPill tone="neutral">1탭 시작</StatusPill>}
            />
            <VehicleCard
              vehicle={suggestion.vehicle}
              badge={suggestion.vehicle.owner ? '개인차량' : '법인차량'}
              subtitle={suggestion.project ? `프로젝트 · ${suggestion.project.name}` : undefined}
              onClick={() => c.startQuickTrip(suggestion.vehicle.id, suggestion.project?.id ?? null)}
            />
          </GlassPanel>
        )}

        <GlassPanel className="m-panel--compact">
          <SectionHeading
            icon={<DocIcon size={17} />}
            title="최근 운행 기록"
            right={
              recentTrips.length > 0 ? (
                <button
                  type="button"
                  className="m-link-btn"
                  onClick={() => c.openHistory(c.historyMonth)}
                >
                  전체 보기
                </button>
              ) : null
            }
          />
          {recentTrips.length === 0 ? (
            <p className="m-helper" style={{ textAlign: 'center', padding: '12px 0' }}>
              완료된 운행 기록이 없습니다.
            </p>
          ) : (
            <div className="m-recent-list">
              {recentTrips.map((t) => {
                const car = c.vehicleById(t.vehicle);
                const review = formatReviewStatus(t.review);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="m-recent-item"
                    onClick={() => c.openTripDetail(t)}
                  >
                    <span className="m-recent-main">
                      <span className="m-recent-top">
                        <span>{formatDateDot(t.start)}</span>
                        <span className="m-recent-car">{car ? `${car.model} · ${car.plate}` : '운행 차량'}</span>
                      </span>
                      <span className="m-recent-sub">
                        {t.destination || '-'} · {formatKm(t.km ?? 0)}
                      </span>
                    </span>
                    <StatusPill tone={review.tone}>{review.label}</StatusPill>
                  </button>
                );
              })}
            </div>
          )}
        </GlassPanel>
      </>
    ),
    cta: {
      label: '차량 예약',
      onClick: () => c.go('S05'),
    },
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

  const nowStart = myRes?.start || c.nowIso || nowKstIso();
  const nowStop =
    myRes?.stop || nowKstIso((Date.parse(nowStart) || Date.now()) + 60 * 60 * 1000);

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
  const car = alert ? c.vehicleById(alert.vehicle) || c.corporateVehicles[0] : c.corporateVehicles[0];

  if (!alert) {
    return {
      content: (
        <>
          <PageTitle icon={<WrenchIcon size={24} />} title="정비 알림" onBack={() => c.go(c.returnScreen || 'S02')} />
          <GlassPanel>
            <SectionHeading icon={<WrenchIcon size={17} />} title="교체 예정 소모품 없음" />
            <p className="m-helper">현재 교체 주기에 도달하거나 임박한 정비 알림이 없습니다.</p>
          </GlassPanel>
        </>
      ),
      cta: {
        label: '확인',
        onClick: () => c.go(c.returnScreen === 'S15' ? 'S15' : 'S02'),
      },
    };
  }

  const remaining = Number(alert.remainingKm ?? 0);
  const bannerText =
    remaining <= 0
      ? `${alert.item} 교체 주기를 ${formatNumber(Math.abs(remaining))} km 초과했습니다.`
      : `${alert.item} 교체까지 ${formatNumber(remaining)} km 남았습니다.`;

  return {
    content: (
      <>
        <PageTitle icon={<WrenchIcon size={24} />} title="정비 알림" onBack={() => c.go(c.returnScreen || 'S02')} />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />
          <WarningBanner tone={remaining <= 0 ? 'danger' : 'warn'}>{bannerText}</WarningBanner>
          <InfoRow icon={<GaugeIcon size={17} />} label="현재 누적거리" value={formatKm(alert.currentOdo)} />
          <InfoRow icon={<DocIcon size={17} />} label="교환 기준" value={formatKm(alert.nextThresholdOdo)} />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<CarIcon size={17} />} title="차량 인수 전 확인" />
          <InfoRow icon={<WrenchIcon size={17} />} label="정비 담당" value={alert.manager || 'P&C 차량관리'} />
          <InfoRow icon={<WrenchIcon size={17} />} label="최근 정비" value={alert.lastServiceDate || '미등록'} />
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
