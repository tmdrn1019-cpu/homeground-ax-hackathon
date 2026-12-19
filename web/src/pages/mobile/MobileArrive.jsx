import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { get, put, upload } from '../../api.js';
import OdoPhotoSection from './OdoPhotoSection.jsx';
import {
  formatFullDateTime,
  formatHHMM,
  formatKm,
  formatShortDateTime,
  formatWon,
  fromDateTimeLocal,
  toDateTimeLocal,
} from './mobileUtils.js';

export default function MobileArrive({ user }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const receiptInputRef = useRef(null);

  const [trip, setTrip] = useState(null);
  const [fuelRate, setFuelRate] = useState(190);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [destination, setDestination] = useState('');
  const [arriveAtLocal, setArriveAtLocal] = useState(() => toDateTimeLocal());
  const [arrivePhoto, setArrivePhoto] = useState(null);
  const [odoKm, setOdoKm] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  // Personal vehicle settlement fields
  const [waypoint, setWaypoint] = useState('');
  const [workDocNo, setWorkDocNo] = useState('');
  const [tripType, setTripType] = useState('외근');
  const [company, setCompany] = useState('');
  const [toll, setToll] = useState('');
  const [parking, setParking] = useState('');

  // Refuel expandable section
  const [refuelOpen, setRefuelOpen] = useState(false);
  const [fuelLiters, setFuelLiters] = useState('');
  const [fuelAmount, setFuelAmount] = useState('');
  const [fuelCard, setFuelCard] = useState('법인');
  const [receiptFile, setReceiptFile] = useState(null);
  const [receiptPreview, setReceiptPreview] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [resultTrip, setResultTrip] = useState(null);
  const [savedFuel, setSavedFuel] = useState(null);

  useEffect(() => {
    return () => {
      if (receiptPreview) URL.revokeObjectURL(receiptPreview);
    };
  }, [receiptPreview]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');

    Promise.all([
      get(`/api/trips/${id}`),
      get(`/api/trips/context?user_id=${user.id}`),
    ])
      .then(([tripData, ctx]) => {
        if (!active) return;
        setTrip(tripData);
        setFuelRate(ctx.fuel_rate_per_km || 190);
        if (tripData.destination) {
          setDestination(tripData.destination);
        }
        if (tripData.arrive_at != null || tripData.arrive_final_km != null) {
          setResultTrip(tripData);
        }
      })
      .catch((err) => {
        if (active) setLoadError(err.message || '운행 정보를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, user.id]);

  function handlePhotoResult(result) {
    setArrivePhoto(result);
    setSubmitError('');
    if (result.ai_km != null) {
      setOdoKm(String(result.ai_km));
    } else {
      setOdoKm('');
    }
    const autoTime = result.photo_taken_at || result.uploaded_at;
    if (autoTime) {
      setArriveAtLocal(toDateTimeLocal(autoTime));
    }
    setConfirmed(false);
  }

  function handleReceiptPicked(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setReceiptFile(file);
    const url = URL.createObjectURL(file);
    setReceiptPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
  }

  if (loading) {
    return (
      <section className="panel">
        <div className="m-empty">불러오는 중...</div>
      </section>
    );
  }

  if (loadError || !trip) {
    return (
      <section className="panel m-stack-md">
        <div className="m-alert danger">{loadError || '운행 기록을 찾을 수 없습니다.'}</div>
        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={() => navigate('/m')}
        >
          홈으로
        </button>
      </section>
    );
  }

  if (resultTrip) {
    const isPersonalResult = resultTrip.vehicle_kind === 'personal';
    const fuelCostResult = isPersonalResult && resultTrip.distance_km != null
      ? resultTrip.distance_km * fuelRate
      : 0;
    const flags = Array.isArray(resultTrip.flags) ? resultTrip.flags : [];

    return (
      <div className="m-stack">
        <section className="panel m-stack-md">
          <div className="m-section-head" style={{ marginBottom: 0 }}>
            <h2 className="m-section-title">운행 완료</h2>
            <span className={`badge ${flags.length > 0 ? 'warning' : 'success'}`}>
              {flags.length > 0 ? '확인 필요' : '저장 완료'}
            </span>
          </div>

          <div className="m-distance-box">
            <span className="m-label">운행거리</span>
            <span className="m-metric">{formatKm(resultTrip.distance_km)} km</span>
          </div>

          <div className="m-kv-list">
            <div className="m-kv-row">
              <span className="m-kv-key">차량</span>
              <span className="m-kv-val">
                {resultTrip.vehicle_plate}
                {resultTrip.vehicle_model ? ` · ${resultTrip.vehicle_model}` : ''}
              </span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">경로</span>
              <span className="m-kv-val">
                {resultTrip.depart_place || '사무실'} → {resultTrip.destination}
              </span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">주행거리</span>
              <span className="m-kv-val m-num">
                {formatKm(resultTrip.depart_final_km)} → {formatKm(resultTrip.arrive_final_km)} km
              </span>
            </div>
            {isPersonalResult && (
              <div className="m-kv-row">
                <span className="m-kv-key">유류비 ({formatWon(fuelRate)}원/km)</span>
                <span className="m-kv-val m-num">{formatWon(fuelCostResult)}원</span>
              </div>
            )}
            {savedFuel && (
              <div className="m-kv-row">
                <span className="m-kv-key">주유 기록</span>
                <span className="m-kv-val m-num">
                  {savedFuel.liters}L · {formatWon(savedFuel.amount)}원 · {savedFuel.card}카드
                </span>
              </div>
            )}
          </div>

          {flags.length > 0 && (
            <div className="m-flag-list">
              {flags.map((flag) => (
                <div key={flag.code} className="m-flag-item">
                  {flag.message}
                </div>
              ))}
            </div>
          )}
        </section>

        <button
          type="button"
          className="btn btn-primary btn-full"
          onClick={() => navigate('/m', { replace: true })}
        >
          홈으로
        </button>
      </div>
    );
  }

  const isPersonal = trip.vehicle_kind === 'personal';
  const parsedKm = /^\d+$/.test(odoKm.trim()) ? Number(odoKm.trim()) : NaN;
  const hasValidKm = Number.isInteger(parsedKm) && parsedKm > 0;
  const distanceKm = hasValidKm ? parsedKm - trip.depart_final_km : null;
  const isNegativeDistance = distanceKm !== null && distanceKm < 0;
  const isDuplicateDepartPhoto = Boolean(
    arrivePhoto && trip.depart_photo_hash && arrivePhoto.photo_hash === trip.depart_photo_hash,
  );

  const arriveIso = arriveAtLocal ? fromDateTimeLocal(arriveAtLocal) : '';
  const isTimeInverted = Boolean(
    arriveIso
    && trip.depart_at
    && !Number.isNaN(Date.parse(arriveIso))
    && !Number.isNaN(Date.parse(trip.depart_at))
    && Date.parse(arriveIso) < Date.parse(trip.depart_at),
  );

  const parsedLiters = Number(fuelLiters);
  const parsedFuelAmount = /^\d+$/.test(fuelAmount.trim()) ? Number(fuelAmount.trim()) : NaN;
  const hasFuelError = refuelOpen && (
    !Number.isFinite(parsedLiters)
    || parsedLiters <= 0
    || !Number.isInteger(parsedFuelAmount)
    || parsedFuelAmount <= 0
    || !fuelCard
  );

  const missingItems = [];
  if (!destination.trim()) missingItems.push('목적지');
  if (!arrivePhoto) missingItems.push('계기판 사진');
  if (!hasValidKm) missingItems.push('도착 주행거리');
  if (isNegativeDistance) missingItems.push('도착 주행거리 확인');
  if (isDuplicateDepartPhoto) missingItems.push('도착 사진 재촬영');
  if (isTimeInverted) missingItems.push('도착 일시 확인');
  if (arrivePhoto && hasValidKm && !isNegativeDistance && !isDuplicateDepartPhoto && !confirmed) {
    missingItems.push('주행거리 확인');
  }
  if (hasFuelError) missingItems.push('주유 정보(주유량·금액)');

  const canSubmit = missingItems.length === 0 && !submitting;

  async function handleSubmit(event) {
    event.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setSubmitError('');

    try {
      const payload = {
        destination: destination.trim(),
        arrive_at: arriveIso || undefined,
        arrive_final_km: parsedKm,
        arrive_photo: arrivePhoto,
      };

      if (isPersonal) {
        payload.waypoint = waypoint.trim() || undefined;
        payload.work_doc_no = workDocNo.trim() || undefined;
        payload.trip_type = tripType;
        payload.company = company.trim() || undefined;
        payload.toll = toll.trim() ? Number(toll.trim()) : 0;
        payload.parking = parking.trim() ? Number(parking.trim()) : 0;
      }

      const updated = await put(`/api/trips/${trip.id}/arrive`, payload);

      let createdFuel = null;
      if (refuelOpen) {
        const fuelForm = new FormData();
        fuelForm.append('liters', String(parsedLiters));
        fuelForm.append('amount', String(parsedFuelAmount));
        fuelForm.append('card', fuelCard);
        if (receiptFile) {
          fuelForm.append('receipt', receiptFile, receiptFile.name || 'receipt.jpg');
        }
        createdFuel = await upload(`/api/trips/${trip.id}/fuel`, fuelForm);
      }

      setSavedFuel(createdFuel);
      setResultTrip(updated);
    } catch (err) {
      setSubmitError(err.message || '도착 저장에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="m-stack" onSubmit={handleSubmit}>
      <section className="panel m-stack-sm">
        <div className="m-section-head" style={{ marginBottom: 0 }}>
          <h2 className="m-section-title">
            {trip.vehicle_plate}
            {trip.vehicle_model ? ` · ${trip.vehicle_model}` : ''}
          </h2>
          <span className={`badge ${isPersonal ? 'warning' : 'info'}`}>
            {isPersonal ? '개인' : '법인'}
          </span>
        </div>
        <div className="m-kv-list">
          <div className="m-kv-row">
            <span className="m-kv-key">출발 ODO</span>
            <span className="m-kv-val m-num">{formatKm(trip.depart_final_km)} km</span>
          </div>
          <div className="m-kv-row">
            <span className="m-kv-key">출발 시각</span>
            <span className="m-kv-val m-num">{formatShortDateTime(trip.depart_at)}</span>
          </div>
        </div>
      </section>

      <section className="panel m-stack-md">
        <div className="m-field">
          <label className="m-label" htmlFor="arrive-dest">목적지</label>
          <input
            id="arrive-dest"
            type="text"
            className="m-input"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="방문지 또는 주소 입력"
          />
        </div>

        <div className="m-field">
          <label className="m-label" htmlFor="arrive-time">도착 일시</label>
          <input
            id="arrive-time"
            type="datetime-local"
            className={`m-input m-num ${isTimeInverted ? 'is-danger' : ''}`}
            value={arriveAtLocal}
            onChange={(e) => setArriveAtLocal(e.target.value)}
          />
          {isTimeInverted && (
            <div className="m-alert danger">도착 시각이 출발 시각보다 이릅니다.</div>
          )}
        </div>
      </section>

      <OdoPhotoSection
        title="도착 계기판"
        photo={arrivePhoto}
        onPhotoResult={handlePhotoResult}
        kmValue={odoKm}
        onKmChange={setOdoKm}
        confirmed={confirmed}
        onConfirmedChange={setConfirmed}
        minKm={trip.depart_final_km}
        departPhotoHash={trip.depart_photo_hash}
      />

      {distanceKm !== null && (
        <section className="panel">
          <div className={`m-distance-box ${isNegativeDistance ? 'is-danger' : ''}`}>
            <span className="m-label">계산된 운행거리</span>
            <span className="m-metric">
              {isNegativeDistance ? `${formatKm(distanceKm)} km` : `${formatKm(distanceKm)} km`}
            </span>
          </div>
        </section>
      )}

      {isPersonal && (
        <section className="panel m-stack-md">
          <h2 className="m-section-title">정산 정보</h2>

          {arrivePhoto && (
            <div className="m-alert info m-num">
              {arrivePhoto.photo_taken_at
                ? `촬영 시각: ${formatFullDateTime(arrivePhoto.photo_taken_at)}`
                : `촬영 시각: 미확인 (업로드 시각 ${formatHHMM(arrivePhoto.uploaded_at)})`}
            </div>
          )}

          <div className="m-kv-list">
            <div className="m-kv-row">
              <span className="m-kv-key">유류비 ({formatWon(fuelRate)}원/km)</span>
              <span className="m-kv-val m-num">
                {distanceKm !== null && distanceKm >= 0
                  ? `${formatWon(distanceKm * fuelRate)}원`
                  : '-'}
              </span>
            </div>
          </div>

          <div className="m-field">
            <span className="m-label">구분</span>
            <div className="m-segment">
              {['외근', '출장'].map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={`m-segment-btn ${tripType === opt ? 'is-active' : ''}`}
                  onClick={() => setTripType(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div className="m-field">
            <label className="m-label" htmlFor="arrive-waypoint">경유지 (선택)</label>
            <input
              id="arrive-waypoint"
              type="text"
              className="m-input"
              value={waypoint}
              onChange={(e) => setWaypoint(e.target.value)}
              placeholder="경유지 없음"
            />
          </div>

          <div className="m-field">
            <label className="m-label" htmlFor="arrive-doc">업무 문서번호</label>
            <input
              id="arrive-doc"
              type="text"
              className="m-input"
              value={workDocNo}
              onChange={(e) => setWorkDocNo(e.target.value)}
              placeholder="예: DOC-2026-001"
            />
          </div>

          <div className="m-field">
            <label className="m-label" htmlFor="arrive-company">업체명</label>
            <input
              id="arrive-company"
              type="text"
              className="m-input"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="방문 업체명"
            />
          </div>

          <div className="m-grid-2">
            <div className="m-field">
              <label className="m-label" htmlFor="arrive-toll">통행료 (원)</label>
              <input
                id="arrive-toll"
                type="text"
                inputMode="numeric"
                className="m-input m-num"
                value={toll}
                onChange={(e) => setToll(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="0"
              />
            </div>
            <div className="m-field">
              <label className="m-label" htmlFor="arrive-parking">주차료 (원)</label>
              <input
                id="arrive-parking"
                type="text"
                inputMode="numeric"
                className="m-input m-num"
                value={parking}
                onChange={(e) => setParking(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="0"
              />
            </div>
          </div>
        </section>
      )}

      <section className="panel m-stack-md">
        <button
          type="button"
          className={`m-toggle-bar ${refuelOpen ? 'is-open' : ''}`}
          onClick={() => setRefuelOpen((prev) => !prev)}
          aria-expanded={refuelOpen}
        >
          <span>주유했어요</span>
          <span>{refuelOpen ? '접기' : '펼치기'}</span>
        </button>

        {refuelOpen && (
          <div className="m-stack-md">
            <div className="m-grid-2">
              <div className="m-field">
                <label className="m-label" htmlFor="fuel-liters">주유량 (L)</label>
                <input
                  id="fuel-liters"
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  className="m-input m-num"
                  value={fuelLiters}
                  onChange={(e) => setFuelLiters(e.target.value)}
                  placeholder="예: 40.5"
                />
              </div>
              <div className="m-field">
                <label className="m-label" htmlFor="fuel-amount">금액 (원)</label>
                <input
                  id="fuel-amount"
                  type="text"
                  inputMode="numeric"
                  className="m-input m-num"
                  value={fuelAmount}
                  onChange={(e) => setFuelAmount(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 68000"
                />
              </div>
            </div>

            <div className="m-field">
              <span className="m-label">결제 카드</span>
              <div className="m-segment">
                {['법인', '개인'].map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={`m-segment-btn ${fuelCard === opt ? 'is-active' : ''}`}
                    onClick={() => setFuelCard(opt)}
                  >
                    {opt}카드
                  </button>
                ))}
              </div>
            </div>

            <div className="m-field">
              <span className="m-label">영수증 사진 (선택)</span>
              <input
                ref={receiptInputRef}
                type="file"
                accept="image/*"
                className="m-sr-file"
                onChange={handleReceiptPicked}
              />
              {receiptPreview && (
                <div className="m-photo-row">
                  <div className="m-thumb-btn" style={{ cursor: 'default' }}>
                    <img src={receiptPreview} alt="영수증 미리보기" className="m-thumb-img" />
                  </div>
                  <div className="m-photo-meta">
                    <span className="m-muted">{receiptFile?.name || '영수증 첨부됨'}</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setReceiptFile(null);
                        setReceiptPreview('');
                      }}
                    >
                      삭제
                    </button>
                  </div>
                </div>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-full"
                onClick={() => receiptInputRef.current?.click()}
              >
                {receiptFile ? '영수증 변경' : '영수증 첨부'}
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="m-bottom-actions">
        {submitError && <div className="m-alert danger">{submitError}</div>}
        {missingItems.length > 0 && (
          <div className="m-missing-hint">
            필수 항목: {missingItems.join(', ')}
          </div>
        )}
        <button
          type="submit"
          className="btn btn-primary btn-full"
          disabled={!canSubmit}
        >
          {submitting ? '저장 중...' : '도착'}
        </button>
      </div>
    </form>
  );
}
