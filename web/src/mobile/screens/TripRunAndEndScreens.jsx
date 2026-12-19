import React, { useRef } from 'react';
import {
  CalendarIcon,
  CameraIcon,
  CarIcon,
  ClockIcon,
  CloseIcon,
  DocIcon,
  EditIcon,
  FolderIcon,
  FuelIcon,
  GaugeIcon,
  PinIcon,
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
  WarningBanner,
} from '../components/Layout.jsx';
import {
  DashboardClusterSvg,
  DashboardPreview,
  ReceiptPreview,
  VehicleCard,
} from '../components/Visuals.jsx';
import {
  formatDateMonthDay,
  formatDateTimeCompact,
  formatDateTimeKorean,
  formatKm,
  formatNumber,
  formatTimeHHMM,
  formatWon,
  fromDateTimeLocalValue,
  parseNonNegativeInt,
  toDateTimeLocalValue,
} from '../utils/format.js';

// S15 운행 중
export function ScreenS15({ c }) {
  const car = c.activeVehicle;
  const project = c.projectById(c.tripDraft.projectId);
  const fuel = c.tripDraft.fuel;
  const hasMaintAlert =
    car && !car.owner && c.primaryMaintenanceAlert && Number(car.id) === Number(c.primaryMaintenanceAlert.vehicle);

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="운행 중" />

        <GlassPanel>
          <VehicleCard
            vehicle={car}
            badge={car?.owner ? '개인차량' : '법인차량'}
            onClick={hasMaintAlert ? () => c.go('S47', { returnTo: 'S15' }) : undefined}
          />
          <InfoRow
            icon={<ClockIcon size={17} />}
            label="출발 시각"
            value={formatTimeHHMM(c.tripDraft.startAt)}
          />
          <InfoRow
            icon={<GaugeIcon size={17} />}
            label="출발 누적거리"
            value={formatKm(c.tripDraft.odo1)}
            highlight
          />
          <InfoRow icon={<FolderIcon size={17} />} label="프로젝트" value={project?.name || 'AX 설비 점검'} />
        </GlassPanel>

        <GlassPanel>
          <InfoRow icon={<PinIcon size={17} />} label="출발지" value={c.tripDraft.origin || '본사'} />
          <InputField
            id="s15-destination"
            icon={<PinIcon size={16} />}
            label="목적지 수정"
            value={c.tripDraft.destination}
            onChange={c.updateRunningDestination}
            placeholder="목적지 입력"
          />

          {!car?.owner && (
            <>
              <InfoRow
                icon={<FuelIcon size={17} />}
                label="주유 내역"
                value={fuel ? `${fuel.liters} L · ${formatWon(fuel.amount)}` : '없음'}
              />
              <button
                type="button"
                className="m-btn m-btn--secondary"
                onClick={() => c.go('S16')}
              >
                {fuel ? '주유 내역 수정' : '주유 내역 추가'}
              </button>
            </>
          )}
        </GlassPanel>
      </>
    ),
    cta: {
      label: '도착 사진 등록',
      onClick: () => c.go('S56'),
    },
  };
}

// S16 주유 내역 (수동 + 영수증 첨부 + O-01 연결)
export function ScreenS16({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadFuelReceipt(file, false);
  };

  return {
    content: (
      <>
        <PageTitle icon={<FuelIcon size={24} />} title="주유 내역" onBack={() => c.go('S15')} />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="영수증 카메라 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="영수증 파일 변경"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <InputField
            id="s16-liters"
            icon={<FuelIcon size={16} />}
            label="주유량 (L)"
            value={c.fuelForm.liters}
            inputMode="decimal"
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, liters: val }))}
            placeholder="예: 20.0"
          />
          <InputField
            id="s16-amount"
            icon={<FuelIcon size={16} />}
            label="주유 금액 (원)"
            value={c.fuelForm.amount}
            inputMode="numeric"
            formatCommas
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, amount: val }))}
            placeholder="예: 32,000"
          />

          <SectionHeading icon={<DocIcon size={17} />} title="결제 카드" />
          <SegmentControl
            ariaLabel="결제 카드 선택"
            value={c.fuelForm.card}
            options={[
              { value: 'corporate', label: '법인카드' },
              { value: 'personal', label: '개인카드' },
            ]}
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, card: val }))}
          />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="영수증 첨부" />
          <button type="button" className="m-btn m-btn--secondary" onClick={() => c.go('S42')}>
            영수증에서 자동 입력
          </button>

          <InfoRow
            icon={<FuelIcon size={17} />}
            label={c.fuelForm.fileName || c.tripDraft.receiptPhoto?.fileName || '첨부된 영수증 없음'}
            pill={c.fuelForm.fileName || c.tripDraft.receiptPhoto ? '첨부됨' : undefined}
            value={c.fuelForm.fileName || c.tripDraft.receiptPhoto ? undefined : '미첨부'}
          />

          <div className="m-btn-row">
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => cameraRef.current?.click()}
            >
              카메라 촬영
            </button>
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => fileRef.current?.click()}
            >
              파일 변경
            </button>
          </div>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '주유 내역 저장',
      onClick: c.saveFuelInfo,
      disabled: c.busy,
    },
  };
}

// S42 주유 영수증 등록 (O-01 모바일 UI)
export function ScreenS42({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const car = c.activeVehicle;

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadFuelReceipt(file, true);
  };

  return {
    content: (
      <>
        <PageTitle icon={<FuelIcon size={24} />} title="주유 영수증 등록" onBack={() => c.go('S16')} />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="주유 영수증 카메라 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="주유 영수증 기존 사진 업로드"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />
          <SectionHeading icon={<FuelIcon size={17} />} title="주유 내역 추가" />
          <p className="m-helper">영수증에서 주유량과 결제 금액을 읽습니다.</p>
          <button
            type="button"
            className="m-btn m-btn--primary"
            onClick={() => cameraRef.current?.click()}
            disabled={c.busy}
          >
            카메라 촬영
          </button>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => fileRef.current?.click()}
            disabled={c.busy}
          >
            기존 사진 업로드
          </button>
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="입력 방법" />
          <InfoRow icon={<DocIcon size={17} />} label="결제 카드" value="법인 · 개인 직접 선택" />
          <p className="m-helper">판독이 어려우면 직접 입력할 수 있습니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '직접 입력',
      variant: 'secondary',
      onClick: () => c.go('S16'),
    },
  };
}

// S43 주유 정보 확인 (O-01 인식 성공)
export function ScreenS43({ c }) {
  const fileRef = useRef(null);
  const amountNum = parseNonNegativeInt(c.fuelForm.amount) ?? 0;

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadFuelReceipt(file, true);
  };

  return {
    content: (
      <>
        <PageTitle icon={<FuelIcon size={24} />} title="주유 정보 확인" />

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="영수증 사진 변경"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <ReceiptPreview
            imageUrl={c.fuelForm.previewUrl}
            liters={c.fuelForm.liters || '20.00'}
            amount={formatNumber(amountNum)}
            onZoom={() =>
              c.setZoomModal({
                title: '주유 영수증 원본',
                imageUrl: c.fuelForm.previewUrl,
                fallbackNode: (
                  <ReceiptPreview
                    liters={c.fuelForm.liters || '20.00'}
                    amount={formatNumber(amountNum)}
                  />
                ),
              })
            }
          />
          <InfoRow
            icon={<DocIcon size={17} />}
            label={c.fuelForm.fileName || '영수증.jpg'}
            pill="인식 완료"
          />
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => fileRef.current?.click()}
          >
            사진 변경
          </button>
        </GlassPanel>

        <GlassPanel>
          <InputField
            id="s43-liters"
            icon={<FuelIcon size={16} />}
            label="주유량 (L)"
            value={c.fuelForm.liters}
            inputMode="decimal"
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, liters: val }))}
          />
          <InputField
            id="s43-amount"
            icon={<DocIcon size={16} />}
            label="결제 금액 (원)"
            value={c.fuelForm.amount}
            inputMode="numeric"
            formatCommas
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, amount: val }))}
          />
          <SegmentControl
            ariaLabel="결제 카드 선택"
            value={c.fuelForm.card}
            options={[
              { value: 'corporate', label: '법인카드' },
              { value: 'personal', label: '개인카드' },
            ]}
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, card: val }))}
          />
          <InfoRow
            icon={<SendIcon size={17} />}
            label="운행기록부에 반영"
            value={`${c.fuelForm.liters || 0} L / ${formatWon(amountNum)}`}
          />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '확인하고 저장',
      onClick: c.saveFuelInfo,
      disabled: c.busy,
    },
  };
}

// S44 주유 정보 재확인 (O-01 부분 실패 -> 누락 필드 수동 보완)
export function ScreenS44({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const amountNum = parseNonNegativeInt(c.fuelForm.amount) ?? 32000;

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadFuelReceipt(file, true);
  };

  return {
    content: (
      <>
        <PageTitle icon={<FuelIcon size={24} />} title="주유 정보 재확인" />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="영수증 재촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="영수증 사진 변경"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <ReceiptPreview
            imageUrl={c.fuelForm.previewUrl}
            partialFail
            amount={formatNumber(amountNum)}
            onZoom={() =>
              c.setZoomModal({
                title: '주유 영수증 원본',
                imageUrl: c.fuelForm.previewUrl,
                fallbackNode: <ReceiptPreview partialFail amount={formatNumber(amountNum)} />,
              })
            }
          />
          <WarningBanner tone="warn">
            {c.fuelForm.partialReason || '주유량을 읽지 못했습니다. 금액은 유지됩니다.'}
          </WarningBanner>
          <div className="m-btn-row">
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => cameraRef.current?.click()}
            >
              재촬영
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
          <InputField
            id="s44-liters"
            icon={<FuelIcon size={16} />}
            label="주유량 직접 입력 (L)"
            value={c.fuelForm.liters}
            inputMode="decimal"
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, liters: val }))}
            placeholder="예: 20.00"
          />
          <InputField
            id="s44-amount"
            icon={<DocIcon size={16} />}
            label="결제 금액 (원)"
            value={c.fuelForm.amount}
            inputMode="numeric"
            formatCommas
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, amount: val }))}
          />
          <SegmentControl
            ariaLabel="결제 카드 선택"
            value={c.fuelForm.card}
            options={[
              { value: 'corporate', label: '법인카드' },
              { value: 'personal', label: '개인카드' },
            ]}
            onChange={(val) => c.setFuelForm((prev) => ({ ...prev, card: val }))}
          />
        </GlassPanel>
      </>
    ),
    cta: {
      label: '수정 후 저장',
      onClick: c.saveFuelInfo,
      disabled: c.busy,
    },
  };
}

// S56 도착 사진 등록
export function ScreenS56({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const car = c.activeVehicle;

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadOdometerPhoto('end', file);
  };

  return {
    content: (
      <>
        <PageTitle icon={<CameraIcon size={24} />} title="도착 사진 등록" onBack={() => c.go('S15')} />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="도착 계기판 카메라 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="도착 계기판 기존 사진 업로드"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <VehicleCard vehicle={car} badge={car?.owner ? '개인차량' : '법인차량'} />
          <InfoRow icon={<GaugeIcon size={17} />} label="출발 누적거리" value={formatKm(c.tripDraft.odo1)} />
          <InputField
            id="s56-stop-at"
            icon={<CalendarIcon size={16} />}
            label="도착 일시"
            type="datetime-local"
            value={toDateTimeLocalValue(c.tripDraft.stopAt)}
            displayValue={formatDateMonthDay(c.tripDraft.stopAt) + ' ' + formatTimeHHMM(c.tripDraft.stopAt).replace(':', '시 ') + '분'}
            rightIcon="chevron"
            onChange={(val) => {
              const iso = fromDateTimeLocalValue(val);
              if (iso) c.setTripDraft((prev) => ({ ...prev, stopAt: iso }));
            }}
          />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<CameraIcon size={17} />} title="도착 계기판" />
          <p className="m-helper">정차 후 계기판 전체를 촬영하세요.</p>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => fileRef.current?.click()}
          >
            기존 사진 업로드
          </button>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '카메라로 촬영',
      onClick: () => cameraRef.current?.click(),
    },
  };
}

// S17 운행 종료
export function ScreenS17({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const car = c.activeVehicle;
  const endPhoto = c.tripDraft.endPhoto;
  const parsedEnd = parseNonNegativeInt(c.finishOdoInput);
  const startOdo = c.tripDraft.odo1 ?? 25086;
  const firstAi = endPhoto?.first_odo;
  const distance = parsedEnd != null ? parsedEnd - startOdo : null;
  const aiDiff = firstAi != null && parsedEnd != null ? parsedEnd - firstAi : 0;
  const stopTime = formatTimeHHMM(c.tripDraft.stopAt);
  const samePhoto = Boolean(
    c.tripDraft.startPhoto?.sha && endPhoto?.sha && c.tripDraft.startPhoto.sha === endPhoto.sha,
  );
  const needsAck = (distance === 0 || samePhoto) && (distance == null || distance >= 0);

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadOdometerPhoto('end', file);
  };

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="운행 종료" />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="도착 사진 다시 촬영"
          onChange={onFileSelected}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="도착 사진 변경"
          onChange={onFileSelected}
        />

        <GlassPanel>
          <VehicleCard vehicle={car} badge={car?.owner ? '개인차량' : '법인차량'} />
          <InputField
            id="s17-stop-at"
            icon={<CalendarIcon size={16} />}
            label="도착 일시"
            type="datetime-local"
            value={toDateTimeLocalValue(c.tripDraft.stopAt)}
            displayValue={formatDateTimeKorean(c.tripDraft.stopAt)}
            rightIcon="chevron"
            onChange={(val) => {
              const iso = fromDateTimeLocalValue(val);
              if (iso) c.setTripDraft((prev) => ({ ...prev, stopAt: iso }));
            }}
          />

          <DashboardPreview
            imageUrl={endPhoto?.previewUrl}
            badgeLabel={`도착 ${stopTime}`}
            odoValue={parsedEnd ?? 25214}
            tripValue={distance != null && distance >= 0 ? `${distance}.0` : '128.0'}
            timeText={stopTime}
            onZoom={() =>
              c.setZoomModal({
                title: '도착 계기판 원본',
                imageUrl: endPhoto?.previewUrl,
                fallbackNode: (
                  <DashboardClusterSvg
                    odoValue={parsedEnd ?? 25214}
                    tripValue={distance != null && distance >= 0 ? `${distance}.0` : '128.0'}
                    timeText={stopTime}
                  />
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
          <InfoRow icon={<GaugeIcon size={17} />} label="출발 누적거리" value={formatKm(startOdo)} />
          <InfoRow
            icon={<DocIcon size={17} />}
            label="AI 최초 인식"
            value={firstAi != null ? formatKm(firstAi) : endPhoto ? '판독 불가' : formatKm(c.tripDraft.odo2)}
          />
          <InputField
            id="s17-end-odo"
            icon={<GaugeIcon size={16} />}
            label="도착 누적거리 수정"
            value={c.finishOdoInput}
            inputMode="numeric"
            suffix="km"
            formatCommas
            onChange={c.setFinishOdoInput}
            placeholder="숫자만 입력"
          />

          {aiDiff !== 0 && (
            <WarningBanner tone="warn">
              최초 인식값보다 {formatNumber(Math.abs(aiDiff))} km {aiDiff < 0 ? '낮게' : '높게'} 수정했습니다.
            </WarningBanner>
          )}

          {distance != null && distance < 0 && (
            <WarningBanner tone="danger">
              도착 누적거리가 출발보다 {formatNumber(Math.abs(distance))} km 작습니다.
            </WarningBanner>
          )}

          {needsAck && (
            <label className="m-ack-box">
              <input
                type="checkbox"
                checked={c.tripDraft.acknowledged}
                onChange={(e) => c.setTripDraft((prev) => ({ ...prev, acknowledged: e.target.checked }))}
              />
              <span>
                {samePhoto
                  ? '출발과 같은 사진이 등록됐습니다. 0 km 운행이 맞음을 확인합니다.'
                  : '이동거리가 0 km입니다. 이상 없음을 확인하고 완료합니다.'}
              </span>
            </label>
          )}

          <InfoRow
            icon={<GaugeIcon size={17} />}
            label="이동거리"
            value={distance != null && distance >= 0 ? formatKm(distance) : '확인 필요'}
            highlight={distance != null && distance >= 0}
          />

          {!car?.owner && (
            <InfoRow
              icon={<FuelIcon size={17} />}
              label="주유 내역"
              value={
                c.tripDraft.fuel
                  ? `${c.tripDraft.fuel.liters} L · ${formatWon(c.tripDraft.fuel.amount)}`
                  : '없음'
              }
            />
          )}
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<DocIcon size={17} />} title="반납 시 차량 문제사항 (선택)" />
          <div className="m-issue-chips" role="group" aria-label="자주 발생하는 문제사항 빠른 선택">
            {['외관 스크래치', '타이어/공기압', '경고등 점등', '실내 오염', '기타 이상'].map((tag) => {
              const cur = String(c.tripDraft.issueReport || '');
              const active = cur.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  className={`m-issue-chip ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    c.setTripDraft((prev) => {
                      const text = String(prev.issueReport || '').trim();
                      if (text.includes(tag)) return prev;
                      return { ...prev, issueReport: text ? `${text}, ${tag}` : tag };
                    });
                  }}
                >
                  {tag}
                </button>
              );
            })}
          </div>
          <textarea
            id="s17-issue-report"
            className="m-textarea"
            rows={3}
            maxLength={1000}
            value={c.tripDraft.issueReport || ''}
            onChange={(e) => c.setTripDraft((prev) => ({ ...prev, issueReport: e.target.value }))}
            placeholder="이상이 없으면 비워 두세요. 입력 시 관리자에게 자동 보고됩니다. (예: 우측 범퍼 스크래치, 경고등 점등)"
          />
          <p className="m-helper">입력한 문제사항은 운행 완료와 동시에 P&amp;C 관리자 페이지에 보고됩니다.</p>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '운행 완료',
      onClick: c.submitFinishTrip,
      disabled: c.busy,
    },
  };
}

// S18 운행 정보 재확인 (시간 역전 / 음수 거리 차단)
export function ScreenS18({ c }) {
  const startOdo = c.tripDraft.odo1 ?? 25086;
  const parsedEnd = parseNonNegativeInt(c.finishOdoInput);
  const odoDiff = parsedEnd != null && parsedEnd < startOdo ? startOdo - parsedEnd : null;
  const timeReversed = Date.parse(c.tripDraft.stopAt) < Date.parse(c.tripDraft.startAt);
  const showBothFallback = !timeReversed && odoDiff == null;

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="운행 정보 재확인" />

        {(timeReversed || showBothFallback) && (
          <GlassPanel>
            <WarningBanner tone="warn">도착 시간이 출발보다 빠릅니다.</WarningBanner>
            <InfoRow
              icon={<CalendarIcon size={17} />}
              label="출발 일시"
              value={formatDateTimeCompact(c.tripDraft.startAt)}
            />
            <InputField
              id="s18-stop-at"
              icon={<CalendarIcon size={16} />}
              label="도착 일시 수정"
              type="datetime-local"
              value={toDateTimeLocalValue(c.tripDraft.stopAt)}
              displayValue={formatDateMonthDay(c.tripDraft.stopAt) + ' ' + formatTimeHHMM(c.tripDraft.stopAt).replace(':', '시 ') + '분'}
              rightIcon="chevron"
              onChange={(val) => {
                const iso = fromDateTimeLocalValue(val);
                if (iso) c.setTripDraft((prev) => ({ ...prev, stopAt: iso }));
              }}
            />
          </GlassPanel>
        )}

        {(odoDiff != null || showBothFallback) && (
          <GlassPanel>
            <WarningBanner tone="warn">
              도착 누적거리가 출발보다 {formatNumber(odoDiff ?? 10)} km 작습니다.
            </WarningBanner>
            <InfoRow icon={<DocIcon size={17} />} label="출발" value={formatKm(startOdo)} />
            <InputField
              id="s18-end-odo"
              icon={<EditIcon size={16} />}
              label="도착 값 수정"
              value={c.finishOdoInput}
              inputMode="numeric"
              suffix="km"
              formatCommas
              onChange={c.setFinishOdoInput}
            />
            <button
              type="button"
              className="m-btn m-btn--secondary"
              onClick={() => c.go('S56')}
            >
              사진 다시 선택
            </button>
          </GlassPanel>
        )}
      </>
    ),
    cta: {
      label: '수정 후 다시 확인',
      onClick: c.recheckFixedFinish,
    },
  };
}

// S55 운행 중복 확인
export function ScreenS55({ c }) {
  const conflict = c.duplicateConflict || {
    vehicle: c.tripDraft.vehicleId,
    driver: c.actor?.id || 1,
    start: c.tripDraft.startAt,
    stop: c.tripDraft.stopAt,
    km: Math.max(0, (c.tripDraft.odo2 ?? 25214) - (c.tripDraft.odo1 ?? 25086)),
    origin: c.tripDraft.origin,
    destination: c.tripDraft.destination,
  };
  const car = c.vehicleById(conflict.vehicle) || c.activeVehicle;
  const driver = c.userById(conflict.driver) || c.actor;

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="운행 중복 확인" />

        <GlassPanel>
          <WarningBanner tone="warn">같은 차량과 시간으로 등록한 운행이 있습니다.</WarningBanner>
          <InfoRow
            icon={<CarIcon size={17} />}
            label="차량"
            value={`${car?.shortModel || '카니발'} · ${car?.plate || '12가 3456'}`}
          />
          <InfoRow icon={<UserIcon size={17} />} label="운전자" value={driver?.name || '데모A'} />
          <InfoRow icon={<CalendarIcon size={17} />} label="날짜" value={formatDateMonthDay(conflict.start)} />
          <InfoRow
            icon={<ClockIcon size={17} />}
            label="운행 시간"
            value={`${formatTimeHHMM(conflict.start)} – ${formatTimeHHMM(conflict.stop)}`}
          />
          <InfoRow icon={<GaugeIcon size={17} />} label="이동거리" value={formatKm(conflict.km)} />
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => c.setShowConflictModal(true)}
          >
            기존 기록 보기
          </button>
        </GlassPanel>

        <GlassPanel className="m-panel--compact">
          <p className="m-helper">중복 여부를 확인할 때까지 새 기록은 임시 저장됩니다.</p>
        </GlassPanel>

        {c.showConflictModal && (
          <div
            className="m-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="기존 운행 기록 상세"
            onClick={() => c.setShowConflictModal(false)}
          >
            <div className="m-modal" onClick={(e) => e.stopPropagation()}>
              <div className="m-modal-head">
                <h3 className="m-modal-title">기존 등록 운행</h3>
                <button
                  type="button"
                  className="m-icon-btn"
                  onClick={() => c.setShowConflictModal(false)}
                  aria-label="닫기"
                >
                  <CloseIcon size={20} />
                </button>
              </div>
              <InfoRow icon={<CarIcon size={17} />} label="차량" value={`${car?.model || '카니발'} (${car?.plate || '12가 3456'})`} />
              <InfoRow icon={<PinIcon size={17} />} label="운행 경로" value={`${conflict.origin || '본사'} → ${conflict.destination || '판교'}`} />
              <InfoRow icon={<ClockIcon size={17} />} label="운행 시간" value={`${formatTimeHHMM(conflict.start)} – ${formatTimeHHMM(conflict.stop)}`} />
              <InfoRow icon={<GaugeIcon size={17} />} label="이동거리" value={formatKm(conflict.km)} highlight />
              <button
                type="button"
                className="m-btn m-btn--primary"
                onClick={() => c.setShowConflictModal(false)}
              >
                확인
              </button>
            </div>
          </div>
        )}
      </>
    ),
    cta: {
      label: '입력 정보 검토',
      onClick: () => c.go('S17'),
    },
  };
}

// S52 법인차량 운행 완료
export function ScreenS52({ c }) {
  const car = c.activeVehicle;
  const project = c.projectById(c.tripDraft.projectId);
  const km = Math.max(0, (c.tripDraft.odo2 ?? 25214) - (c.tripDraft.odo1 ?? 25086));
  const fuel = c.tripDraft.fuel;

  return {
    content: (
      <>
        <PageTitle icon={<CarIcon size={24} />} title="법인차량 운행 완료" />

        <GlassPanel>
          <VehicleCard vehicle={car} badge="법인차량" />
          <InfoRow icon={<SendIcon size={17} />} label="운행 상태" pill="검토 대기" />
          <InfoRow
            icon={<ClockIcon size={17} />}
            label="운행 시간"
            value={`${formatTimeHHMM(c.tripDraft.startAt)} – ${formatTimeHHMM(c.tripDraft.stopAt)}`}
          />
          <InfoRow
            icon={<SendIcon size={17} />}
            label="운행 경로"
            value={`${c.tripDraft.origin || '본사'} → ${c.tripDraft.destination || '판교'}`}
          />
          <InfoRow icon={<FolderIcon size={17} />} label="프로젝트" value={project?.name || 'AX 설비 점검'} />
          <InfoRow icon={<GaugeIcon size={17} />} label="운행거리" value={formatKm(km)} highlight />
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<FuelIcon size={17} />} title="주유 기록" />
          {fuel ? (
            <>
              <InfoRow
                icon={<FuelIcon size={17} />}
                label="주유량 · 금액"
                value={`${fuel.liters} L / ${formatWon(fuel.amount)}`}
              />
              <InfoRow
                icon={<DocIcon size={17} />}
                label="결제 수단"
                value={fuel.card === 'personal' ? '개인카드' : '법인카드'}
              />
            </>
          ) : (
            <p className="m-helper">등록된 주유 내역이 없습니다.</p>
          )}
        </GlassPanel>

        {String(c.tripDraft.issueReport || c.completedTrip?.issue_report || '').trim() && (
          <GlassPanel>
            <SectionHeading icon={<DocIcon size={17} />} title="반납 문제사항 보고" />
            <InfoRow icon={<DocIcon size={17} />} label="보고 상태" pill="관리자 보고됨" pillTone="warn" />
            <p className="m-helper" style={{ color: '#172943', marginTop: 6 }}>
              {String(c.tripDraft.issueReport || c.completedTrip?.issue_report || '').trim()}
            </p>
          </GlassPanel>
        )}
      </>
    ),
    cta: {
      label: '홈으로',
      onClick: () => c.go('S02'),
    },
  };
}
