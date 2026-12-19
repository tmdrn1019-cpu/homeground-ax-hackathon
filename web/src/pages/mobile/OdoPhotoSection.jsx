import { useEffect, useRef, useState } from 'react';
import { upload } from '../../api.js';
import { formatKm, resizeImageForAi } from './mobileUtils.js';

export default function OdoPhotoSection({
  title = '계기판 사진',
  photo,
  onPhotoResult,
  kmValue,
  onKmChange,
  confirmed,
  onConfirmedChange,
  lastOdoKm = null,
  checkContinuity = false,
  minKm = null,
  departPhotoHash = null,
}) {
  const cameraInputRef = useRef(null);
  const albumInputRef = useRef(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [reading, setReading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [zoomOpen, setZoomOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function handleFilePicked(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploadError('');
    setReading(true);
    onConfirmedChange(false);

    const localUrl = URL.createObjectURL(file);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return localUrl;
    });

    try {
      const formData = new FormData();
      formData.append('photo', file, file.name || 'dashboard.jpg');

      const resized = await resizeImageForAi(file, 1600, 0.85);
      if (resized) {
        formData.append('ai_image', resized, 'ai.jpg');
      }

      const result = await upload('/api/ocr/odometer', formData);
      onPhotoResult(result);
    } catch (err) {
      setUploadError(err.message || '사진 인식에 실패했습니다.');
    } finally {
      setReading(false);
    }
  }

  const parsedKm = kmValue !== '' && /^\d+$/.test(String(kmValue).trim())
    ? Number(String(kmValue).trim())
    : NaN;
  const hasValidKm = Number.isInteger(parsedKm) && parsedKm > 0;

  const isBelowMin = hasValidKm && minKm !== null && parsedKm < minKm;
  const isDuplicateDepartPhoto = Boolean(
    photo && departPhotoHash && photo.photo_hash === departPhotoHash,
  );
  const isRecognitionFailed = Boolean(photo && photo.ai_km === null);
  const isLowConfidence = Boolean(
    photo
    && !isRecognitionFailed
    && (photo.odo_status === '확인 필요' || (typeof photo.ai_confidence === 'number' && photo.ai_confidence < 0.7)),
  );
  const isContinuityGap = Boolean(
    checkContinuity
    && lastOdoKm !== null
    && hasValidKm
    && parsedKm !== lastOdoKm,
  );

  let inputClass = 'm-odo-input';
  if (isBelowMin) {
    inputClass += ' is-danger';
  } else if (isRecognitionFailed || isLowConfidence || isContinuityGap) {
    inputClass += ' is-warning';
  }

  const activeImageSrc = previewUrl || photo?.photo_path || '';

  return (
    <section className="panel m-stack-md">
      <div className="m-section-head" style={{ marginBottom: 0 }}>
        <h2 className="m-section-title">{title}</h2>
        {photo && !reading && (
          <span className={`badge ${photo.odo_status === '확인 필요' ? 'warning' : 'info'}`}>
            {photo.odo_status}
          </span>
        )}
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="m-sr-file"
        onChange={handleFilePicked}
      />
      <input
        ref={albumInputRef}
        type="file"
        accept="image/*"
        className="m-sr-file"
        onChange={handleFilePicked}
      />

      {activeImageSrc && (
        <div className="m-photo-row">
          <button
            type="button"
            className="m-thumb-btn"
            onClick={() => setZoomOpen(true)}
            aria-label="계기판 사진 크게 보기"
          >
            <img src={activeImageSrc} alt="계기판 미리보기" className="m-thumb-img" />
            {reading && <span className="m-thumb-overlay">읽는 중</span>}
          </button>
          <div className="m-photo-meta">
            {reading ? (
              <span className="m-muted">AI가 누적 주행거리를 읽고 있습니다.</span>
            ) : photo ? (
              <>
                <span className="m-muted m-num">
                  최초 AI: {photo.ai_km != null ? `${formatKm(photo.ai_km)} km` : '인식 실패'}
                </span>
                {typeof photo.ai_confidence === 'number' && (
                  <span className="m-muted m-num">
                    신뢰도 {Math.round(photo.ai_confidence * 100)}%
                  </span>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      <div className="m-btn-row">
        <button
          type="button"
          className={`btn ${photo ? 'btn-secondary' : 'btn-primary'}`}
          onClick={() => cameraInputRef.current?.click()}
          disabled={reading}
        >
          {photo ? '재촬영' : '계기판 촬영'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => albumInputRef.current?.click()}
          disabled={reading}
        >
          앨범에서 선택
        </button>
      </div>

      {uploadError && <div className="m-alert danger">{uploadError}</div>}

      {isDuplicateDepartPhoto && (
        <div className="m-alert danger">
          출발 사진과 같은 사진입니다. 도착 계기판을 다시 촬영해 주세요.
        </div>
      )}

      <div className="m-field">
        <div className="m-field-head">
          <label className="m-label" htmlFor="odo-km-input">누적 주행거리 (ODO)</label>
          {checkContinuity && lastOdoKm !== null && (
            <span className="m-muted m-num">직전 도착 {formatKm(lastOdoKm)} km</span>
          )}
        </div>
        <div className="m-odo-input-wrap">
          <input
            id="odo-km-input"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            className={inputClass}
            placeholder="0"
            value={kmValue}
            onChange={(e) => {
              const digitsOnly = e.target.value.replace(/[^\d]/g, '');
              onKmChange(digitsOnly);
              onConfirmedChange(false);
            }}
          />
          <span className="m-odo-unit">km</span>
        </div>

        {isBelowMin && (
          <div className="m-alert danger">
            도착 주행거리가 출발({formatKm(minKm)} km)보다 작습니다.
          </div>
        )}

        {!isBelowMin && isRecognitionFailed && !reading && (
          <div className="m-alert warning">
            직접 입력하거나 다시 찍어 주세요.
          </div>
        )}

        {!isBelowMin && !isRecognitionFailed && isLowConfidence && !reading && (
          <div className="m-alert warning">
            AI 신뢰도가 낮습니다. 계기판 숫자를 확인해 주세요.
          </div>
        )}

        {!isBelowMin && isContinuityGap && (
          <div className="m-alert warning">
            직전 도착({formatKm(lastOdoKm)} km)과 다릅니다. 기록 누락 가능성이 있습니다.
          </div>
        )}
      </div>

      <button
        type="button"
        className={`btn btn-confirm btn-full ${confirmed ? 'is-confirmed' : ''}`}
        disabled={!photo || reading || !hasValidKm || isBelowMin || isDuplicateDepartPhoto}
        onClick={() => onConfirmedChange(!confirmed)}
      >
        {confirmed ? '주행거리 확인됨' : '주행거리 확인'}
      </button>

      {zoomOpen && activeImageSrc && (
        <div className="m-modal-backdrop" onClick={() => setZoomOpen(false)}>
          <div className="m-modal" onClick={(e) => e.stopPropagation()}>
            <div className="m-modal-head">
              <h3 className="m-subtitle">{title}</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setZoomOpen(false)}
              >
                닫기
              </button>
            </div>
            <img src={activeImageSrc} alt="계기판 원본" className="m-modal-photo" />
          </div>
        </div>
      )}
    </section>
  );
}
