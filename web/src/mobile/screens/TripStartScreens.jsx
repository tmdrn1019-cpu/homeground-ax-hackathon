import React, { useRef } from 'react';
import RoutePreview from '../components/RoutePreview.jsx';
import {
  CalendarIcon,
  CameraIcon,
  CarIcon,
  CheckCircleIcon,
  ClockIcon,
  DocIcon,
  FolderIcon,
  GaugeIcon,
  PinIcon,
  SearchIcon,
  SendIcon,
  UserIcon,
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
import { DashboardClusterSvg, DashboardPreview, VehicleCard } from '../components/Visuals.jsx';
import {
  formatDateTimeCompact,
  formatDateTimeKorean,
  formatKm,
  formatTimeHHMM,
  fromDateTimeLocalValue,
  parseNonNegativeInt,
  toDateTimeLocalValue,
} from '../utils/format.js';

// S10 출발 준비 / 운행 기본 정보 (~3탭 출발: 정보 확인 + 계기판 촬영/선택 바로 실행)
export function ScreenS10({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const car = c.activeVehicle;
  const project = c.projectById(c.tripDraft.projectId);

  const validateBeforeCapture = () => {
    if (!String(c.tripDraft.origin || '').trim()) {
      c.showToast('출발지를 입력해 주세요.');
      return false;
    }
    if (!String(c.tripDraft.destination || '').trim()) {
      c.showToast('목적지를 입력해 주세요.');
      return false;
    }
    if (!c.tripDraft.projectId) {
      c.showToast('프로젝트를 선택해 주세요.');
      return false;
    }
    return true;
  };

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadOdometerPhoto('start', file);
  };

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="출발 준비" onBack={() => c.go('S02')} />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="출발 계기판 카메라 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="출발 계기판 기존 사진 선택"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <VehicleCard
            vehicle={car}
            badge="차량 변경"
            onClick={() => c.go('S03')}
          />
          <InfoRow
            icon={<UserIcon size={17} />}
            label="운전자"
            value={c.actor ? `${c.actor.name} · ${c.actor.dept}` : '-'}
          />
          <InputField
            id="s10-start-at"
            icon={<CalendarIcon size={16} />}
            label="출발 일시"
            type="datetime-local"
            value={toDateTimeLocalValue(c.tripDraft.startAt)}
            displayValue={formatDateTimeKorean(c.tripDraft.startAt)}
            rightIcon="chevron"
            onChange={(val) => {
              const iso = fromDateTimeLocalValue(val);
              if (iso) c.setTripDraft((prev) => ({ ...prev, startAt: iso }));
            }}
          />
        </GlassPanel>

        <GlassPanel>
          <InputField
            id="s10-origin"
            icon={<PinIcon size={16} />}
            label="출발지"
            value={c.tripDraft.origin}
            onChange={(val) => c.setTripDraft((prev) => ({ ...prev, origin: val, routeStart: null }))}
            placeholder="출발지 입력"
          />
          <InputField
            id="s10-destination"
            icon={<PinIcon size={16} />}
            label="목적지"
            value={c.tripDraft.destination}
            onChange={(val) => c.setTripDraft((prev) => ({ ...prev, destination: val, routeEnd: null }))}
            placeholder="목적지 입력"
          />
          <InputField
            id="s10-project"
            icon={<FolderIcon size={16} />}
            label="프로젝트"
            value={project ? `${project.name} · ${project.code}` : ''}
            readOnly
            placeholder="프로젝트를 선택해 주세요"
            onClick={() => c.openProjectPicker('S10', c.tripDraft.projectId)}
          />
        </GlassPanel>

        <RoutePreview c={c} />

        <GlassPanel className="m-panel--compact">
          <SectionHeading icon={<CameraIcon size={17} />} title="출발 계기판 사진" />
          <p className="m-helper">누적 주행거리(ODO)가 보이게 촬영하거나 기존 사진을 선택하세요.</p>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            disabled={c.busy}
            onClick={() => {
              if (validateBeforeCapture()) fileRef.current?.click();
            }}
          >
            기존 사진 선택
          </button>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '계기판 촬영',
      onClick: () => {
        if (validateBeforeCapture()) cameraRef.current?.click();
      },
      disabled: c.busy,
    },
  };
}

// S11 프로젝트 선택
export function ScreenS11({ c }) {
  const recentList = c.recentProjectIds.map((id) => c.projectById(id)).filter(Boolean);
  const shown = c.projectTab === 'recent' ? recentList : c.projectResults;
  const selected = c.projectById(c.projectPickerSelectedId) || shown[0] || c.projects[0];

  return {
    content: (
      <>
        <PageTitle
          icon={<FolderIcon size={24} />}
          title="프로젝트 선택"
          onBack={() => c.go(c.projectReturnTo || 'S10')}
        />

        <GlassPanel>
          <InputField
            id="s11-project-search"
            icon={<FolderIcon size={16} />}
            label="프로젝트 검색"
            value={c.projectQuery}
            onChange={c.searchProjects}
            placeholder="프로젝트명 또는 코드 검색"
          />

          <SegmentControl
            ariaLabel="프로젝트 목록 보기"
            value={c.projectTab}
            options={[
              { value: 'results', label: '검색 결과' },
              { value: 'recent', label: '최근 선택' },
            ]}
            onChange={c.setProjectTab}
          />

          <SectionHeading
            icon={<SearchIcon size={17} />}
            title={c.projectTab === 'recent' ? `최근 선택 ${shown.length}건` : `검색 결과 ${shown.length}건`}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {shown.map((p) => {
              const isSelected = Number(c.projectPickerSelectedId) === Number(p.id);
              return (
                <InfoRow
                  key={p.id}
                  icon={<DocIcon size={17} />}
                  label={p.name}
                  pill={isSelected ? '선택됨' : undefined}
                  value={isSelected ? undefined : p.code}
                  onClick={() => c.setProjectPickerSelectedId(p.id)}
                />
              );
            })}
          </div>
        </GlassPanel>

        <GlassPanel>
          <SectionHeading
            icon={<FolderIcon size={17} />}
            title={`선택한 프로젝트 · ${c.actor?.dept || '개발팀'}`}
          />
          {selected ? (
            <InfoRow icon={<DocIcon size={17} />} label={selected.name} value={selected.code} />
          ) : (
            <p className="m-helper">선택된 프로젝트가 없습니다.</p>
          )}
          <p className="m-helper">운행기록과 경비 정산서에 함께 반영됩니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '이 프로젝트 적용',
      onClick: () => c.applySelectedProject(selected?.id),
      disabled: !selected,
    },
  };
}

// S23 프로젝트 검색 결과 없음
export function ScreenS23({ c }) {
  const recentList = c.recentProjectIds.map((id) => c.projectById(id)).filter(Boolean);

  return {
    content: (
      <>
        <PageTitle icon={<FolderIcon size={24} />} title="프로젝트 검색 결과 없음" />

        <GlassPanel>
          <InputField
            id="s23-project-search"
            icon={<FolderIcon size={16} />}
            label="프로젝트명 또는 코드"
            value={c.projectQuery}
            onChange={c.searchProjects}
            placeholder="프로젝트명 또는 코드 검색"
          />

          <SectionHeading icon={<FolderIcon size={17} />} title="일치하는 프로젝트가 없습니다" />
          <p className="m-helper">코드 또는 이름을 확인해 주세요.</p>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => c.searchProjects('')}
          >
            검색어 지우기
          </button>
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="최근 선택" />
          {recentList.map((p) => (
            <InfoRow
              key={p.id}
              icon={<DocIcon size={17} />}
              label={p.name}
              value={p.code}
              onClick={() => c.applySelectedProject(p.id)}
            />
          ))}
        </GlassPanel>
      </>
    ),
    cta: {
      label: '기존 선택 유지',
      variant: 'secondary',
      onClick: () => c.go(c.projectReturnTo || 'S10'),
    },
  };
}

// S24 프로젝트 조회 실패
export function ScreenS24({ c }) {
  const car = c.activeVehicle;

  return {
    content: (
      <>
        <PageTitle icon={<FolderIcon size={24} />} title="프로젝트 조회 실패" />

        <GlassPanel>
          <WarningBanner tone="warn">
            {c.projectLoadError || '프로젝트 목록을 불러오지 못했습니다.'}
          </WarningBanner>
          <p className="m-helper">입력한 운행 정보는 유지됩니다.</p>
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="현재 입력 내용" />
          <InfoRow
            icon={<CarIcon size={17} />}
            label="차량"
            value={`${car?.shortModel || '카니발'} ${car?.plate || '12가 3456'}`}
          />
          <InfoRow icon={<PinIcon size={17} />} label="출발지" value={c.tripDraft.origin || '본사'} />
          <InfoRow icon={<PinIcon size={17} />} label="목적지" value={c.tripDraft.destination || '판교'} />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '다시 조회',
      onClick: c.retryLoadProjects,
      disabled: c.busy,
    },
  };
}

// S12 출발 계기판
export function ScreenS12({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const project = c.projectById(c.tripDraft.projectId);

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadOdometerPhoto('start', file);
  };

  return {
    content: (
      <>
        <PageTitle icon={<CameraIcon size={24} />} title="출발 계기판" onBack={() => c.go('S10')} />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="출발 계기판 카메라 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="출발 계기판 기존 사진 업로드"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <InfoRow icon={<FolderIcon size={17} />} label="프로젝트" value={project?.name || 'AX 설비 점검'} />
          <InfoRow
            icon={<CalendarIcon size={17} />}
            label="출발 일시"
            value={formatDateTimeCompact(c.tripDraft.startAt)}
          />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<GaugeIcon size={17} />} title="누적 주행거리가 보이게 찍어 주세요" />
          <p className="m-helper">정차 후 계기판 전체가 나오도록 촬영하세요.</p>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => fileRef.current?.click()}
          >
            기존 사진 업로드
          </button>
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="판독 기준" />
          <InfoRow icon={<GaugeIcon size={17} />} label="누적 주행거리" value="ODO 또는 TOTAL" />
          <InfoRow icon={<DocIcon size={17} />} label="제외" value="TRIP · 주행 가능 거리" />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '카메라로 촬영',
      onClick: () => cameraRef.current?.click(),
    },
  };
}

// S53 계기판 분석 중 (차량·프로젝트·목적지·시각 항상 유지)
export function ScreenS53({ c }) {
  const isEnd = c.ocrPhase === 'end';
  const photo = isEnd ? c.tripDraft.endPhoto : c.tripDraft.startPhoto;
  const car = c.activeVehicle;
  const project = c.projectById(c.tripDraft.projectId);
  const atIso = isEnd ? c.tripDraft.stopAt : c.tripDraft.startAt;
  const timeText = formatTimeHHMM(atIso);

  return {
    content: (
      <>
        <PageTitle icon={<CameraIcon size={24} />} title="AI 분석 중" />

        <GlassPanel>
          <SectionHeading
            icon={<CameraIcon size={17} />}
            title={isEnd ? '도착 계기판 분석 중' : '출발 계기판 분석 중'}
            right={<StatusPill tone="info">분석 중</StatusPill>}
          />

          <DashboardPreview
            imageUrl={photo?.previewUrl}
            badgeLabel={`${isEnd ? '도착' : '출발'} ${timeText}`}
            odoValue={isEnd ? c.tripDraft.odo2 : c.tripDraft.odo1}
            tripValue={isEnd ? '128.0' : '0.0'}
            timeText={timeText}
            analyzing
          />

          <p className="m-helper">누적 주행거리(ODO)를 자동으로 읽고 있습니다.</p>
        </GlassPanel>

        <GlassPanel className="m-panel--compact">
          <SectionHeading icon={<DocIcon size={17} />} title="입력된 운행 정보" />
          <InfoRow
            icon={<CarIcon size={17} />}
            label="차량"
            value={car ? `${car.model} · ${car.plate}` : '-'}
          />
          <InfoRow
            icon={<FolderIcon size={17} />}
            label="프로젝트"
            value={project?.name || '-'}
          />
          <InfoRow
            icon={<PinIcon size={17} />}
            label="목적지"
            value={c.tripDraft.destination || '-'}
          />
          <InfoRow
            icon={<ClockIcon size={17} />}
            label={isEnd ? '도착 시각' : '출발 시각'}
            value={formatDateTimeCompact(atIso)}
          />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '직접 입력으로 전환',
      variant: 'secondary',
      onClick: c.switchToManualFromAnalyzing,
    },
  };
}

// S13 출발 값 확인
export function ScreenS13({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const car = c.activeVehicle;
  const project = c.projectById(c.tripDraft.projectId);
  const photo = c.tripDraft.startPhoto;
  const parsedOdo = parseNonNegativeInt(c.odoInput);
  const startTime = formatTimeHHMM(c.tripDraft.startAt);
  const firstAi = photo?.first_odo;
  const lowConfidence =
    Boolean(photo?.low_confidence) ||
    photo?.reason === 'LOW_CONFIDENCE' ||
    (photo?.confidence != null && Number.isFinite(Number(photo.confidence)) && Number(photo.confidence) < 0.8);
  const prevLastOdo = car ? car.lastOdo ?? car.last_odo : null;
  const continuityMismatch =
    car && !car.owner && prevLastOdo != null && parsedOdo != null && Number(parsedOdo) !== Number(prevLastOdo);

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadOdometerPhoto('start', file);
  };

  return {
    content: (
      <>
        <PageTitle icon={<CheckCircleIcon size={24} />} title="출발 값 확인" onBack={() => c.go('S10')} />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="출발 사진 다시 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="출발 사진 변경"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <InfoRow
            icon={<DocIcon size={17} />}
            label={car ? `${car.shortModel || car.model} · ${car.plate}` : '차량'}
            pill={firstAi == null && photo ? '직접 입력' : lowConfidence ? '확인 필요' : '인식 완료'}
            pillTone={firstAi == null && photo ? 'warn' : lowConfidence ? 'warn' : 'info'}
          />

          <DashboardPreview
            imageUrl={photo?.previewUrl}
            badgeLabel={`출발 ${startTime}`}
            odoValue={parsedOdo ?? 0}
            tripValue="0.0"
            timeText={startTime}
            onZoom={() =>
              c.setZoomModal({
                title: '출발 계기판 원본',
                imageUrl: photo?.previewUrl,
                fallbackNode: (
                  <DashboardClusterSvg odoValue={parsedOdo ?? 0} tripValue="0.0" timeText={startTime} />
                ),
              })
            }
          />

          <div className="m-btn-row">
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => cameraRef.current?.click()}
            >
              다시 촬영
            </button>
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => fileRef.current?.click()}
            >
              사진 변경
            </button>
          </div>
        </GlassPanel>

        <GlassPanel>
          <InfoRow
            icon={<DocIcon size={17} />}
            label="AI 최초 인식"
            value={firstAi != null ? formatKm(firstAi) : photo ? '판독 불가' : formatKm(c.tripDraft.odo1)}
          />

          <InputField
            id="s13-odo"
            icon={<GaugeIcon size={16} />}
            label="출발 누적거리 (확인·수정)"
            value={c.odoInput}
            inputMode="numeric"
            suffix="km"
            formatCommas
            onChange={c.setOdoInput}
            placeholder="숫자만 입력"
          />

          {lowConfidence && (
            <WarningBanner tone="warn">
              AI 인식 신뢰도가 낮습니다
              {photo?.confidence != null ? ` (${Math.round(Number(photo.confidence) * 100)}%)` : ''}. 계기판 숫자를 직접 확인해 주세요.
            </WarningBanner>
          )}

          {continuityMismatch && (
            <WarningBanner tone="warn">
              직전 반납 누적거리({formatKm(prevLastOdo)})와 다릅니다. 기록 누락 가능 여부를 확인해 주세요.
            </WarningBanner>
          )}

          <InfoRow icon={<PinIcon size={17} />} label="목적지" value={c.tripDraft.destination || '-'} />
          <InfoRow icon={<FolderIcon size={17} />} label="프로젝트" value={project?.name || '-'} />
          <InfoRow icon={<ClockIcon size={17} />} label="출발 시각" value={formatDateTimeCompact(c.tripDraft.startAt)} />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '출발',
      onClick: c.confirmStartTrip,
      disabled: c.busy,
    },
  };
}

// S14 계기판 확인 필요 (인식 실패 / 낮은 신뢰도 / 직접 입력 — 0 km 자동 저장 금지)
export function ScreenS14({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const phase = c.ocrFailInfo.phase || 'start';
  const photo = phase === 'end' ? c.tripDraft.endPhoto : c.tripDraft.startPhoto;
  const hasManualDigits = String(c.ocrFailInfo.manualInput || '').replace(/[^\d]/g, '').length > 0;
  const confPct =
    typeof c.ocrFailInfo.confidence === 'number' ? Math.round(c.ocrFailInfo.confidence * 100) : null;
  const isLowConf = Boolean(c.ocrFailInfo.lowConfidence && c.ocrFailInfo.firstOdo != null);
  const firstAiValue = isLowConf
    ? `${formatKm(c.ocrFailInfo.firstOdo)} (신뢰도 ${confPct ?? '?'}%)`
    : undefined;

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadOdometerPhoto(phase, file);
  };

  return {
    content: (
      <>
        <PageTitle icon={<CameraIcon size={24} />} title="AI 확인 필요" />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="계기판 다시 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="계기판 파일 선택"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <SectionHeading
            icon={<CameraIcon size={17} />}
            title={phase === 'end' ? '도착 계기판 판독 실패' : '출발 계기판 판독 실패'}
            right={<StatusPill tone="warn">확인 필요</StatusPill>}
          />

          <WarningBanner tone="warn">
            {c.ocrFailInfo.reason || '계기판 숫자를 읽지 못했습니다. 다시 촬영하거나 직접 입력해 주세요.'}
          </WarningBanner>

          {photo?.previewUrl && (
            <DashboardPreview
              imageUrl={photo.previewUrl}
              badgeLabel="원본 사진"
              failed
              onZoom={() =>
                c.setZoomModal({
                  title: '업로드한 계기판 사진',
                  imageUrl: photo.previewUrl,
                })
              }
            />
          )}

          <InfoRow
            icon={<DocIcon size={17} />}
            label="파일명"
            value={c.ocrFailInfo.fileName || (phase === 'end' ? '도착 사진.jpg' : '출발 사진.jpg')}
          />

          <div className="m-btn-row">
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => cameraRef.current?.click()}
            >
              다시 촬영
            </button>
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => fileRef.current?.click()}
            >
              파일 선택
            </button>
          </div>
        </GlassPanel>

        <GlassPanel>
          <InfoRow
            icon={<DocIcon size={17} />}
            label="AI 최초 인식"
            value={firstAiValue}
            pill={isLowConf ? undefined : '확인 필요'}
            pillTone={isLowConf ? undefined : 'warn'}
          />
          <InputField
            id="s14-manual-odo"
            icon={<GaugeIcon size={16} />}
            label="직접 입력 (누적 주행거리)"
            value={c.ocrFailInfo.manualInput}
            inputMode="numeric"
            suffix="km"
            formatCommas
            onChange={(val) => c.setOcrFailInfo((prev) => ({ ...prev, manualInput: val }))}
            placeholder="예: 25,086"
          />
          <p className="m-helper">
            {c.ocrFailInfo.lowConfidence
              ? '신뢰도가 낮아 재촬영하거나 누적거리를 직접 입력해야 다음 단계로 진행할 수 있습니다.'
              : '인식 실패 값은 0 km로 저장되지 않습니다. 숫자를 직접 확인 후 입력해 주세요.'}
          </p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '직접 입력 확인',
      onClick: c.confirmManualOdo,
      disabled: !hasManualDigits,
    },
  };
}
