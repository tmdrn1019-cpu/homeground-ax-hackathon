import React, { useRef } from 'react';
import {
  CameraIcon,
  CarIcon,
  CheckCircleIcon,
  ClockIcon,
  DocIcon,
  FolderIcon,
  GaugeIcon,
  ParkingIcon,
  PinIcon,
  SendIcon,
  WalletIcon,
} from '../components/Icons.jsx';
import {
  GlassPanel,
  InfoRow,
  InputField,
  PageTitle,
  SectionHeading,
  SegmentControl,
} from '../components/Layout.jsx';
import {
  formatDateDot,
  formatDateMonthDay,
  formatDateShortDay,
  formatKm,
  formatMonthKorean,
  formatNumber,
  formatTimeHHMM,
  formatWon,
  parseNonNegativeInt,
} from '../utils/format.js';

const ACCOUNT_OPTIONS = [
  { value: '여비교통비', label: '여비교통비' },
  { value: '차량유지비', label: '차량유지비' },
  { value: '복리후생비', label: '복리후생비' },
];

const PURPOSE_OPTIONS = [
  { value: '국내출장', label: '국내출장' },
  { value: '외근', label: '외근' },
  { value: '교육', label: '교육' },
  { value: '기타', label: '기타' },
];

const MONTH_OPTIONS = [
  { value: '2026-12', label: '2026년 12월' },
  { value: '2026-11', label: '2026년 11월' },
  { value: '2026-10', label: '2026년 10월' },
];

// S19 개인차량 증빙
export function ScreenS19({ c }) {
  const fileRef = useRef(null);
  const startPhoto = c.tripDraft.startPhoto;
  const endPhoto = c.tripDraft.endPhoto;

  const startCaptured = startPhoto?.captured ? formatTimeHHMM(startPhoto.captured) : '09:00';
  const startUploaded = startPhoto?.uploaded ? formatTimeHHMM(startPhoto.uploaded) : '09:01';
  const endCaptured = endPhoto?.captured ? formatTimeHHMM(endPhoto.captured) : null;
  const endUploaded = endPhoto?.uploaded ? formatTimeHHMM(endPhoto.uploaded) : '11:32';

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.replaceArrivalEvidencePhoto(file);
  };

  return {
    content: (
      <>
        <PageTitle icon={<CarIcon size={24} />} title="개인차량 증빙" />

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="도착 사진 교체"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <InputField
            id="s19-doc"
            icon={<DocIcon size={16} />}
            label="업무 문서번호"
            value={c.evidenceForm.document}
            onChange={(val) => c.setEvidenceForm((prev) => ({ ...prev, document: val }))}
            placeholder="예: EN-2026-1219"
          />
          <InputField
            id="s19-origin"
            icon={<PinIcon size={16} />}
            label="출발지"
            value={c.evidenceForm.origin}
            onChange={(val) => c.setEvidenceForm((prev) => ({ ...prev, origin: val }))}
          />
          <InputField
            id="s19-waypoint"
            icon={<PinIcon size={16} />}
            label="경유지 (선택)"
            value={c.evidenceForm.waypoint}
            onChange={(val) => c.setEvidenceForm((prev) => ({ ...prev, waypoint: val }))}
            placeholder="없으면 비워 두세요"
          />
          <InputField
            id="s19-destination"
            icon={<PinIcon size={16} />}
            label="도착지"
            value={c.evidenceForm.destination}
            onChange={(val) => c.setEvidenceForm((prev) => ({ ...prev, destination: val }))}
          />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<ClockIcon size={17} />} title="사진 촬영 시각" />
          <InfoRow
            icon={<DocIcon size={17} />}
            label="출발 촬영 / 업로드"
            value={`${startCaptured} / ${startUploaded}`}
          />
          <InfoRow
            icon={<DocIcon size={17} />}
            label="도착 촬영"
            pill={endCaptured ? undefined : '미확인'}
            value={endCaptured || undefined}
          />
          <InfoRow icon={<CameraIcon size={17} />} label="도착 사진 업로드" value={endUploaded} />
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => fileRef.current?.click()}
            disabled={c.busy}
          >
            도착 사진 교체
          </button>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '경비 입력',
      onClick: () => {
        if (!c.evidenceForm.document.trim()) {
          c.showToast('업무 문서번호를 입력해 주세요.');
          return;
        }
        if (!c.evidenceForm.origin.trim() || !c.evidenceForm.destination.trim()) {
          c.showToast('출발지와 도착지를 입력해 주세요.');
          return;
        }
        c.go('S20');
      },
    },
  };
}

// S20 출장 정보
export function ScreenS20({ c }) {
  const project = c.projectById(c.bizTripForm.projectId);
  const dynamicAccounts = Array.isArray(c.expenseCategories)
    ? c.expenseCategories.map((cat) => cat.account).filter(Boolean)
    : [];
  const accountOptions = dynamicAccounts.length > 0 ? dynamicAccounts : ACCOUNT_OPTIONS;

  return {
    content: (
      <>
        <PageTitle icon={<DocIcon size={24} />} title="출장 정보" onBack={() => c.go('S19')} />

        <GlassPanel>
          <InfoRow
            icon={<DocIcon size={17} />}
            label="사용부서 · 작성자"
            value={c.actor ? `${c.actor.dept} · ${c.actor.name}` : '개발팀 · 데모A'}
          />
          <InfoRow
            icon={<SendIcon size={17} />}
            label="운행일"
            value={formatDateShortDay(c.tripDraft.startAt)}
          />
          <InputField
            id="s20-account"
            icon={<DocIcon size={16} />}
            label="계정과목"
            value={c.bizTripForm.account}
            options={accountOptions}
            rightIcon="chevron"
            onChange={(val) => c.setBizTripForm((prev) => ({ ...prev, account: val }))}
          />
          <InputField
            id="s20-purpose"
            icon={<DocIcon size={16} />}
            label="외근·출장 구분"
            value={c.bizTripForm.purpose}
            options={PURPOSE_OPTIONS}
            rightIcon="chevron"
            onChange={(val) => c.setBizTripForm((prev) => ({ ...prev, purpose: val }))}
          />
          <InputField
            id="s20-company"
            icon={<DocIcon size={16} />}
            label="업체명"
            value={c.bizTripForm.company}
            onChange={(val) => c.setBizTripForm((prev) => ({ ...prev, company: val }))}
            placeholder="방문 업체명 입력"
          />
          <InputField
            id="s20-project"
            icon={<FolderIcon size={16} />}
            label="프로젝트 검색"
            value={project ? project.name : ''}
            readOnly
            placeholder="프로젝트 선택"
            onClick={() => c.openProjectPicker('S20', c.bizTripForm.projectId)}
          />
          <InputField
            id="s20-memo"
            icon={<DocIcon size={16} />}
            label="적요"
            value={c.bizTripForm.memo}
            onChange={(val) => c.setBizTripForm((prev) => ({ ...prev, memo: val }))}
            placeholder="업무 내용 입력"
          />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '비용 입력',
      onClick: () => {
        if (!c.bizTripForm.company.trim() || !c.bizTripForm.memo.trim()) {
          c.showToast('업체명과 적요를 모두 입력해 주세요.');
          return;
        }
        c.go('S21');
      },
    },
  };
}

// S21 개인차량 경비
export function ScreenS21({ c }) {
  const s = c.personalExpenseSummary;

  return {
    content: (
      <>
        <PageTitle icon={<CarIcon size={24} />} title="개인차량 경비" onBack={() => c.go('S20')} />

        <GlassPanel>
          <InfoRow
            icon={<DocIcon size={17} />}
            label={`${formatNumber(s.km)} km × ${formatNumber(s.rate)}원`}
            value={formatWon(s.fuel)}
            highlight
          />
          <InputField
            id="s21-toll"
            icon={<DocIcon size={16} />}
            label="통행요금"
            value={c.expenseForm.toll}
            inputMode="numeric"
            suffix="원"
            formatCommas
            onChange={(val) => c.setExpenseForm((prev) => ({ ...prev, toll: val }))}
          />
          <InputField
            id="s21-parking"
            icon={<ParkingIcon size={16} />}
            label="주차요금"
            value={c.expenseForm.parking}
            inputMode="numeric"
            suffix="원"
            formatCommas
            onChange={(val) => c.setExpenseForm((prev) => ({ ...prev, parking: val }))}
          />
          <InputField
            id="s21-daily"
            icon={<DocIcon size={16} />}
            label="일비"
            value={c.expenseForm.daily}
            inputMode="numeric"
            suffix="원"
            formatCommas
            onChange={(val) => c.setExpenseForm((prev) => ({ ...prev, daily: val }))}
          />
          <InputField
            id="s21-holiday"
            icon={<DocIcon size={16} />}
            label="휴일 근무"
            value={c.expenseForm.holiday}
            inputMode="numeric"
            suffix="원"
            formatCommas
            onChange={(val) => c.setExpenseForm((prev) => ({ ...prev, holiday: val }))}
          />
          <InputField
            id="s21-other"
            icon={<DocIcon size={16} />}
            label="기타 비용"
            value={c.expenseForm.other}
            inputMode="numeric"
            suffix="원"
            formatCommas
            onChange={(val) => c.setExpenseForm((prev) => ({ ...prev, other: val }))}
          />

          <button type="button" className="m-btn m-btn--secondary" onClick={() => c.go('S45')}>
            출장 수당 계산
          </button>

          <InfoRow
            icon={<DocIcon size={17} />}
            label="총 청구액"
            value={formatWon(s.total)}
            highlight
          />
        </GlassPanel>
      </>
    ),
    cta: {
      label: c.tripDraft.expenseSubmitted ? '제출 내역 보기' : '경비 저장',
      onClick: () => c.submitPersonalExpense(null),
      disabled: c.busy,
    },
  };
}

// S45 출장 수당 계산 (EXT)
export function ScreenS45({ c }) {
  const preview = c.allowancePreview;

  return {
    content: (
      <>
        <PageTitle icon={<DocIcon size={24} />} title="출장 수당 계산" onBack={() => c.go('S21')} />

        <GlassPanel>
          <InfoRow
            icon={<DocIcon size={17} />}
            label="출장일"
            value={formatDateShortDay(c.tripDraft.startAt)}
          />
          <InfoRow icon={<DocIcon size={17} />} label="업무 구분" value={c.bizTripForm.purpose || '국내출장'} />
          <InfoRow icon={<DocIcon size={17} />} label="휴일 근무 여부" value="직원 확인 필요" />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="계산 기준 · 시연용" />
          <InputField
            id="s45-daily-rate"
            icon={<DocIcon size={16} />}
            label="일비 (1일)"
            value={c.allowanceForm.dailyRate}
            inputMode="numeric"
            suffix="원"
            formatCommas
            onChange={(val) => c.setAllowanceForm((prev) => ({ ...prev, dailyRate: val }))}
          />
          <InputField
            id="s45-holiday-rate"
            icon={<DocIcon size={16} />}
            label="휴일근무비 (1일)"
            value={c.allowanceForm.holidayRate}
            inputMode="numeric"
            suffix="원"
            formatCommas
            onChange={(val) => c.setAllowanceForm((prev) => ({ ...prev, holidayRate: val }))}
          />
          <SegmentControl
            ariaLabel="휴일 근무 선택"
            value={c.allowanceForm.isHolidayWork ? 'holiday' : 'normal'}
            options={[
              { value: 'normal', label: '휴일 근무 없음' },
              { value: 'holiday', label: '휴일 근무' },
            ]}
            onChange={(val) =>
              c.setAllowanceForm((prev) => ({ ...prev, isHolidayWork: val === 'holiday' }))
            }
          />
          <InfoRow
            icon={<DocIcon size={17} />}
            label="예상 수당"
            value={formatWon(preview.expected)}
            highlight
          />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '경비에 한 번만 반영',
      onClick: () => c.go('S46'),
    },
  };
}

// S46 수당 적용 확인 (기존 일비·휴일 대체, 중복 가산 금지)
export function ScreenS46({ c }) {
  const sum = c.allowanceReplacedSummary;
  const tollParking =
    (parseNonNegativeInt(c.expenseForm.toll) ?? 0) + (parseNonNegativeInt(c.expenseForm.parking) ?? 0);
  const otherVal = parseNonNegativeInt(c.expenseForm.other) ?? 0;

  return {
    content: (
      <>
        <PageTitle icon={<CheckCircleIcon size={24} />} title="수당 적용 확인" onBack={() => c.go('S45')} />

        <GlassPanel>
          <InfoRow icon={<GaugeIcon size={17} />} label="주행거리" value={formatKm(sum.km)} />
          <InfoRow icon={<DocIcon size={17} />} label="유류환산" value={formatWon(sum.fuel)} />
          <InfoRow icon={<ParkingIcon size={17} />} label="통행료 · 주차료" value={formatWon(tollParking)} />
          <InfoRow icon={<DocIcon size={17} />} label="일비" value={formatWon(c.allowancePreview.daily)} />
          <InfoRow icon={<DocIcon size={17} />} label="휴일 근무" value={formatWon(c.allowancePreview.holiday)} />
          <InfoRow icon={<DocIcon size={17} />} label="기타" value={formatWon(otherVal)} />
          <InfoRow icon={<DocIcon size={17} />} label="총 청구액" value={formatWon(sum.total)} highlight />
        </GlassPanel>

        <GlassPanel>
          <p className="m-helper">저장하면 기존 일비를 계산 결과로 대체합니다.</p>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => {
              c.setExpenseForm((prev) => ({
                ...prev,
                daily: String(c.allowancePreview.daily),
                holiday: String(c.allowancePreview.holiday),
              }));
              c.go('S21');
            }}
          >
            직접 수정
          </button>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '정산 내역 저장',
      onClick: () => c.submitPersonalExpense(c.allowancePreview),
      disabled: c.busy,
    },
  };
}

// S22 개인 경비 제출 완료 / 내 운행 내역
export function ScreenS22({ c }) {
  const monthTrips = c.trips.filter(
    (t) => t.state === 'done' && String(t.start || '').startsWith(c.historyMonth),
  );
  const featured =
    monthTrips.find((t) => Number(t.id) === Number(c.selectedHistoryTripId)) || monthTrips[0] || null;
  const featuredDetails =
    featured && typeof featured.details === 'string'
      ? JSON.parse(featured.details || '{}')
      : featured?.details || {};

  const routeText = featured
    ? [featured.origin || '본사', featuredDetails.waypoint, featured.destination || '판교']
        .filter(Boolean)
        .join(' → ')
    : [c.evidenceForm.origin || '본사', c.evidenceForm.waypoint, c.evidenceForm.destination || '본사']
        .filter(Boolean)
        .join(' → ');

  const featuredKm = featured?.km ?? c.personalExpenseSummary.km;
  const featuredTotal = featured?.expenseTotal ?? c.personalExpenseSummary.total;
  const featuredProject =
    (featured && c.projectById(featured.project)?.name) ||
    c.projectById(c.bizTripForm.projectId)?.name ||
    'AX 설비 점검';
  const reviewLabel =
    featured?.review === 'checked' ? '확인 완료' : featured?.review === 'attention' ? '재확인 필요' : '검토 대기';

  return {
    content: (
      <>
        <PageTitle icon={<WalletIcon size={24} />} title="개인 경비 제출 완료" />

        <GlassPanel>
          <InfoRow
            icon={<CarIcon size={17} />}
            label={`${formatDateMonthDay(featured?.start || c.tripDraft.startAt)} · ${featured?.personal_owner === null ? '법인차량' : '개인차량'}`}
            pill={reviewLabel}
            pillTone={featured?.review === 'checked' ? 'success' : featured?.review === 'attention' ? 'warn' : 'info'}
          />
          <SectionHeading icon={<DocIcon size={17} />} title={routeText} />
          <InfoRow icon={<GaugeIcon size={17} />} label="운행거리" value={formatKm(featuredKm)} highlight />
          <InfoRow icon={<DocIcon size={17} />} label="총 청구액" value={formatWon(featuredTotal)} highlight />
          <InfoRow icon={<FolderIcon size={17} />} label="프로젝트" value={featuredProject} />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading
            icon={<SendIcon size={17} />}
            title="내 운행 내역"
            right={
              <select
                aria-label="조회 월 선택"
                className="m-month-select"
                value={c.historyMonth}
                onChange={(e) => c.openHistory(e.target.value)}
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            }
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {monthTrips.map((t) => {
              const det = typeof t.details === 'string' ? JSON.parse(t.details || '{}') : t.details || {};
              const purpose = det.purpose || (t.personal_owner == null ? '법인운행' : '국내출장');
              const amountDisplay =
                t.expenseTotal != null ? formatWon(t.expenseTotal) : formatKm(t.km ?? 0);
              return (
                <InfoRow
                  key={t.id}
                  icon={<DocIcon size={17} />}
                  label={`${formatDateDot(t.start)}  ${purpose}`}
                  value={amountDisplay}
                  onClick={() => c.setSelectedHistoryTripId(t.id)}
                />
              );
            })}
          </div>

          <p className="m-helper">관리자가 확인하기 전까지 미확인으로 표시됩니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '홈으로',
      onClick: () => c.go('S02'),
    },
  };
}

// S57 운행 내역 없음
export function ScreenS57({ c }) {
  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="운행 내역 없음" />

        <GlassPanel>
          <InputField
            id="s57-month"
            icon={<DocIcon size={16} />}
            label="조회 월"
            value={c.historyMonth}
            options={MONTH_OPTIONS}
            rightIcon="chevron"
            onChange={(val) => c.openHistory(val)}
          />

          <SectionHeading icon={<SendIcon size={17} />} title="등록한 운행이 없습니다" />
          <p className="m-helper">조회 기간을 변경하거나 새 운행을 등록하세요.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '운행 등록',
      onClick: () => c.go('S03'),
    },
  };
}
