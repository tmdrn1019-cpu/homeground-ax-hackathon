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
  StatusPill,
  WarningBanner,
} from '../components/Layout.jsx';
import {
  DashboardClusterSvg,
  DashboardPreview,
  ReceiptPreview,
  VehicleCard,
} from '../components/Visuals.jsx';
import {
  buildCompletionSummary,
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
        <PageTitle icon={<CameraIcon size={24} />} title="도착 사진 등록" onBack={() => c.go('S02')} />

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
            id="s56-destination"
            icon={<PinIcon size={16} />}
            label="목적지"
            value={c.tripDraft.destination}
            onChange={c.updateRunningDestination}
            placeholder="목적지 입력"
          />
          <InputField
            id="s56-stop-at"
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
        </GlassPanel>

        <GlassPanel>
          <SectionHeading icon={<CameraIcon size={17} />} title="도착 계기판" />
          <p className="m-helper">정차 후 누적 주행거리(ODO)가 보이게 촬영하거나 기존 사진을 선택하세요.</p>
          <button
            type="button"
            className="m-btn m-btn--secondary"
            onClick={() => fileRef.current?.click()}
            disabled={c.busy}
          >
            기존 사진 업로드
          </button>
        </GlassPanel>
      </>
    ),
    cta: {
      label: '카메라로 촬영',
      onClick: () => cameraRef.current?.click(),
      disabled: c.busy,
    },
  };
}

// S17 도착 확인 (목적지·도착 ODO·이상치 차단·접이식 주유 입력 포함)
export function ScreenS17({ c }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const receiptCameraRef = useRef(null);
  const receiptFileRef = useRef(null);

  const car = c.activeVehicle;
  const isCorporate = !car?.owner;
  const endPhoto = c.tripDraft.endPhoto;
  const parsedEnd = parseNonNegativeInt(c.finishOdoInput);
  const startOdo = c.tripDraft.odo1 ?? 0;
  const firstAi = endPhoto?.first_odo;
  const distance = parsedEnd != null ? parsedEnd - startOdo : null;
  const aiDiff = firstAi != null && parsedEnd != null ? parsedEnd - firstAi : 0;
  const stopTime = formatTimeHHMM(c.tripDraft.stopAt);
  const startMs = Date.parse(c.tripDraft.startAt);
  const stopMs = Date.parse(c.tripDraft.stopAt);
  const timeReversed = Number.isFinite(startMs) && Number.isFinite(stopMs) && stopMs < startMs;
  const odoReversed = distance != null && distance < 0;
  const lowConfidence =
    Boolean(endPhoto?.low_confidence) ||
    endPhoto?.reason === 'LOW_CONFIDENCE' ||
    (endPhoto?.confidence != null && Number.isFinite(Number(endPhoto.confidence)) && Number(endPhoto.confidence) < 0.8);
  const samePhoto = Boolean(
    (c.tripDraft.startPhoto?.sha && endPhoto?.sha && c.tripDraft.startPhoto.sha === endPhoto.sha) ||
      endPhoto?.duplicatePhoto,
  );
  const needsAck = (distance === 0 || samePhoto) && !odoReversed && !timeReversed;

  const onFileSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadOdometerPhoto('end', file);
  };

  const onReceiptSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) c.uploadFuelReceipt(file, true, { stayOnScreen: true });
  };

  return {
    content: (
      <>
        <PageTitle icon={<SendIcon size={24} />} title="도착 확인" onBack={() => c.go('S56')} />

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
        <input
          ref={receiptCameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="m-sr-only"
          aria-label="주유 영수증 카메라 촬영"
          onChange={onReceiptSelected}
        />
        <input
          ref={receiptFileRef}
          type="file"
          accept="image/*"
          className="m-sr-only"
          aria-label="주유 영수증 기존 사진"
          onChange={onReceiptSelected}
        />

        <GlassPanel>
          <VehicleCard vehicle={car} badge={isCorporate ? '법인차량' : '개인차량'} />
          <InputField
            id="s17-destination"
            icon={<PinIcon size={16} />}
            label="목적지"
            value={c.tripDraft.destination}
            onChange={c.updateRunningDestination}
            placeholder="목적지 입력"
          />
          <InputField
            id="s17-stop-at"
            icon={<CalendarIcon size={16} />}
            label="도착 일시"
            type="datetime-local"
            value={toDateTimeLocalValue(c.tripDraft.stopAt)}
            displayValue={formatDateTimeKorean(c.tripDraft.stopAt)}
            rightIcon="chevron"
            error={timeReversed ? '도착 시각이 출발 시각보다 빠릅니다.' : ''}
            onChange={(val) => {
              const iso = fromDateTimeLocalValue(val);
              if (iso) c.setTripDraft((prev) => ({ ...prev, stopAt: iso }));
            }}
          />

          <DashboardPreview
            imageUrl={endPhoto?.previewUrl}
            badgeLabel={`도착 ${stopTime}`}
            odoValue={parsedEnd ?? startOdo}
            tripValue={distance != null && distance >= 0 ? `${distance}.0` : '0.0'}
            timeText={stopTime}
            onZoom={() =>
              c.setZoomModal({
                title: '도착 계기판 원본',
                imageUrl: endPhoto?.previewUrl,
                fallbackNode: (
                  <DashboardClusterSvg
                    odoValue={parsedEnd ?? startOdo}
                    tripValue={distance != null && distance >= 0 ? `${distance}.0` : '0.0'}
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
            label="도착 누적거리 (확인·수정)"
            value={c.finishOdoInput}
            inputMode="numeric"
            suffix="km"
            formatCommas
            error={odoReversed ? '도착 누적거리가 출발보다 작습니다.' : ''}
            onChange={c.setFinishOdoInput}
            placeholder="숫자만 입력"
          />

          {lowConfidence && (
            <WarningBanner tone="warn">
              AI 인식 신뢰도가 낮습니다
              {endPhoto?.confidence != null ? ` (${Math.round(Number(endPhoto.confidence) * 100)}%)` : ''}. 계기판 숫자를 직접 확인해 주세요.
            </WarningBanner>
          )}

          {aiDiff !== 0 && !odoReversed && (
            <WarningBanner tone="warn">
              최초 인식값({formatKm(firstAi)})보다 {formatNumber(Math.abs(aiDiff))} km {aiDiff < 0 ? '낮게' : '높게'} 수정했습니다.
            </WarningBanner>
          )}

          {odoReversed && (
            <WarningBanner tone="danger">
              도착 누적거리({formatKm(parsedEnd)})가 출발 누적거리({formatKm(startOdo)})보다{' '}
              {formatNumber(Math.abs(distance))} km 작습니다. 숫자를 수정하거나 사진을 다시 촬영해 주세요.
            </WarningBanner>
          )}

          {timeReversed && (
            <WarningBanner tone="danger">
              도착 시각({formatDateTimeCompact(c.tripDraft.stopAt)})이 출발 시각(
              {formatDateTimeCompact(c.tripDraft.startAt)})보다 빠릅니다. 도착 일시를 수정해 주세요.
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
                  ? '동일하거나 중복된 계기판 사진이 감지되었습니다. 이상 없음을 확인하고 완료합니다.'
                  : '이동거리가 0 km입니다. 이상 없음을 확인하고 완료합니다.'}
              </span>
            </label>
          )}

          <InfoRow
            icon={<GaugeIcon size={17} />}
            label="자동 계산 주행거리"
            value={distance != null && distance >= 0 ? formatKm(distance) : '확인 필요'}
            highlight={distance != null && distance >= 0}
          />
        </GlassPanel>

        {isCorporate && (
          <GlassPanel className="m-panel--compact">
            <SectionHeading
              icon={<FuelIcon size={17} />}
              title="주유 여부"
              right={
                c.refueled ? <StatusPill tone="info">주유 입력</StatusPill> : <StatusPill tone="neutral">선택</StatusPill>
              }
            />
            <SegmentControl
              ariaLabel="주유 여부 선택"
              value={c.refueled ? 'yes' : 'no'}
              options={[
                { value: 'no', label: '주유 안 함' },
                { value: 'yes', label: '주유했음' },
              ]}
              onChange={(val) => c.setRefueled(val === 'yes')}
            />

            {c.refueled && (
              <div className="m-fuel-collapse">
                <div className="m-btn-row">
                  <button
                    type="button"
                    className="m-btn m-btn--secondary"
                    disabled={c.busy}
                    onClick={() => receiptCameraRef.current?.click()}
                  >
                    영수증 촬영
                  </button>
                  <button
                    type="button"
                    className="m-btn m-btn--secondary"
                    disabled={c.busy}
                    onClick={() => receiptFileRef.current?.click()}
                  >
                    기존 사진
                  </button>
                </div>

                {c.fuelForm.partialReason && (
                  <WarningBanner tone="warn">{c.fuelForm.partialReason}</WarningBanner>
                )}

                {(c.fuelForm.fileName || c.tripDraft.receiptPhoto) && (
                  <InfoRow
                    icon={<DocIcon size={16} />}
                    label={c.fuelForm.fileName || c.tripDraft.receiptPhoto?.fileName || '주유영수증.jpg'}
                    pill="영수증 첨부됨"
                    pillTone="success"
                    onClick={
                      c.fuelForm.previewUrl || c.tripDraft.receiptPhoto?.previewUrl
                        ? () =>
                            c.setZoomModal({
                              title: '주유 영수증 원본',
                              imageUrl: c.fuelForm.previewUrl || c.tripDraft.receiptPhoto?.previewUrl,
                            })
                        : undefined
                    }
                  />
                )}

                <div className="m-field-grid">
                  <InputField
                    id="s17-fuel-liters"
                    icon={<FuelIcon size={15} />}
                    label="주유량 (L)"
                    value={c.fuelForm.liters}
                    inputMode="decimal"
                    onChange={(val) => c.setFuelForm((prev) => ({ ...prev, liters: val }))}
                    placeholder="예: 20.5"
                  />
                  <InputField
                    id="s17-fuel-amount"
                    icon={<DocIcon size={15} />}
                    label="주유 비용 (원)"
                    value={c.fuelForm.amount}
                    inputMode="numeric"
                    formatCommas
                    onChange={(val) => c.setFuelForm((prev) => ({ ...prev, amount: val }))}
                    placeholder="예: 35,000"
                  />
                </div>

                <SegmentControl
                  ariaLabel="주유 결제 카드"
                  value={c.fuelForm.card || 'corporate'}
                  options={[
                    { value: 'corporate', label: '법인카드' },
                    { value: 'personal', label: '개인카드' },
                  ]}
                  onChange={(val) => c.setFuelForm((prev) => ({ ...prev, card: val }))}
                />
              </div>
            )}
          </GlassPanel>
        )}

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
      label: '도착 완료',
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

// S52 운행 저장 완료
export function ScreenS52({ c }) {
  const sourceTrip = c.completedTrip || c.tripDraft;
  const car = c.vehicleById(sourceTrip.vehicle ?? sourceTrip.vehicleId) || c.activeVehicle;
  const project = c.projectById(sourceTrip.project ?? sourceTrip.projectId);
  const summary = buildCompletionSummary({ trip: sourceTrip, vehicle: car, project });

  return {
    content: (
      <>
        <PageTitle icon={<CarIcon size={24} />} title="운행 완료" />

        <GlassPanel>
          <SectionHeading
            icon={<CarIcon size={17} />}
            title="운행 기록 저장 완료"
            right={
              <StatusPill tone={summary.reviewStatus.tone}>{summary.reviewStatus.label}</StatusPill>
            }
          />
          <VehicleCard vehicle={car} badge={car?.owner ? '개인차량' : '법인차량'} />
          <InfoRow icon={<ClockIcon size={17} />} label="출발 · 도착 시각" value={summary.timeRange} />
          <InfoRow icon={<PinIcon size={17} />} label="목적지" value={summary.route} />
          <InfoRow icon={<FolderIcon size={17} />} label="프로젝트" value={summary.projectName} />
          <InfoRow icon={<GaugeIcon size={17} />} label="출발 · 도착 거리" value={summary.odoRange} />
          <InfoRow icon={<GaugeIcon size={17} />} label="총 주행거리" value={summary.kmText} highlight />
          <InfoRow
            icon={<DocIcon size={17} />}
            label="관리자 확인 상태"
            pill={summary.reviewStatus.label}
            pillTone={summary.reviewStatus.tone}
          />
        </GlassPanel>

        {summary.fuel && (
          <GlassPanel className="m-panel--compact">
            <SectionHeading icon={<FuelIcon size={17} />} title="주유 기록" />
            <InfoRow
              icon={<FuelIcon size={17} />}
              label="주유량 · 금액"
              value={`${summary.fuel.liters} L / ${formatWon(summary.fuel.amount)}`}
            />
            <InfoRow
              icon={<DocIcon size={17} />}
              label="결제 수단"
              value={summary.fuel.card === 'personal' ? '개인카드' : '법인카드'}
            />
          </GlassPanel>
        )}

        {String(c.tripDraft.issueReport || c.completedTrip?.issue_report || '').trim() && (
          <GlassPanel className="m-panel--compact">
            <SectionHeading icon={<DocIcon size={17} />} title="반납 문제사항 보고" />
            <InfoRow icon={<DocIcon size={17} />} label="보고 상태" pill="관리자 보고됨" pillTone="warn" />
            <p className="m-helper" style={{ color: '#172943', marginTop: 6 }}>
              {String(c.tripDraft.issueReport || c.completedTrip?.issue_report || '').trim()}
            </p>
          </GlassPanel>
        )}

        <button
          type="button"
          className="m-btn m-btn--secondary"
          onClick={() => c.openTripDetail(sourceTrip)}
        >
          기록 상세
        </button>
      </>
    ),
    cta: {
      label: '홈으로',
      onClick: () => c.go('S02'),
    },
  };
}
