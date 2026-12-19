import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { get, post } from '../../api.js';
import OdoPhotoSection from './OdoPhotoSection.jsx';
import { fromDateTimeLocal, toDateTimeLocal } from './mobileUtils.js';

export default function MobileStart({ user }) {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state || {};

  const [vehicles, setVehicles] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [vehicleId, setVehicleId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [departPlace, setDepartPlace] = useState('사무실');
  const [departAtLocal, setDepartAtLocal] = useState(() => toDateTimeLocal());
  const [presetDestination, setPresetDestination] = useState(
    navState.prefillReservation?.destination || '',
  );

  const [departPhoto, setDepartPhoto] = useState(null);
  const [odoKm, setOdoKm] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');

    Promise.all([
      get(`/api/trips/context?user_id=${user.id}`),
      get(`/api/vehicles?user_id=${user.id}`),
      get('/api/projects'),
    ])
      .then(([ctx, vehicleList, projectList]) => {
        if (!active) return;
        setVehicles(vehicleList);
        setProjects(projectList);

        const resv = navState.prefillReservation || ctx.reservation_now;
        const desiredVehicleId = navState.selectedVehicleId
          ?? resv?.vehicle_id
          ?? ctx.defaults?.vehicle_id
          ?? vehicleList[0]?.id
          ?? '';
        const vehicleExists = vehicleList.some((v) => String(v.id) === String(desiredVehicleId));
        setVehicleId(vehicleExists ? String(desiredVehicleId) : String(vehicleList[0]?.id ?? ''));

        const desiredProjectId = resv?.project_id
          ?? ctx.defaults?.project_id
          ?? projectList[0]?.id
          ?? '';
        const projectExists = projectList.some((p) => String(p.id) === String(desiredProjectId));
        setProjectId(projectExists ? String(desiredProjectId) : String(projectList[0]?.id ?? ''));

        setDepartPlace(ctx.defaults?.depart_place || '사무실');
        if (!navState.prefillReservation && resv?.destination) {
          setPresetDestination(resv.destination);
        }
      })
      .catch((err) => {
        if (active) setLoadError(err.message || '기본 정보를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user.id, navState.selectedVehicleId, navState.prefillReservation]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => String(v.id) === String(vehicleId)) || null,
    [vehicles, vehicleId],
  );

  function handlePhotoResult(result) {
    setDepartPhoto(result);
    setSubmitError('');
    if (result.ai_km != null) {
      setOdoKm(String(result.ai_km));
    } else {
      setOdoKm('');
    }
    const autoTime = result.photo_taken_at || result.uploaded_at;
    if (autoTime) {
      setDepartAtLocal(toDateTimeLocal(autoTime));
    }
    setConfirmed(false);
  }

  const parsedKm = /^\d+$/.test(odoKm.trim()) ? Number(odoKm.trim()) : NaN;
  const hasValidKm = Number.isInteger(parsedKm) && parsedKm > 0;

  const missingItems = [];
  if (!vehicleId) missingItems.push('차량');
  if (!projectId) missingItems.push('프로젝트');
  if (!departPhoto) missingItems.push('계기판 사진');
  if (!hasValidKm) missingItems.push('출발 주행거리');
  if (departPhoto && hasValidKm && !confirmed) missingItems.push('주행거리 확인');

  const canSubmit = missingItems.length === 0 && !submitting;

  async function handleSubmit(event) {
    event.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setSubmitError('');
    try {
      await post('/api/trips', {
        user_id: user.id,
        vehicle_id: Number(vehicleId),
        project_id: Number(projectId),
        depart_place: departPlace.trim() || '사무실',
        depart_at: departAtLocal ? fromDateTimeLocal(departAtLocal) : undefined,
        depart_final_km: parsedKm,
        depart_photo: departPhoto,
        destination: presetDestination || undefined,
      });
      navigate('/m', { replace: true });
    } catch (err) {
      setSubmitError(err.message || '운행 출발 저장에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <section className="panel">
        <div className="m-empty">불러오는 중...</div>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="panel m-stack-md">
        <div className="m-alert danger">{loadError}</div>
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

  return (
    <form className="m-stack" onSubmit={handleSubmit}>
      <section className="panel m-stack-md">
        <div className="m-field">
          <div className="m-field-head">
            <label className="m-label" htmlFor="start-vehicle">차량</label>
            <button
              type="button"
              className="m-link-btn"
              onClick={() => navigate('/m/vehicles/new')}
            >
              개인차량 등록
            </button>
          </div>
          <select
            id="start-vehicle"
            className="m-select"
            value={vehicleId}
            onChange={(e) => setVehicleId(e.target.value)}
          >
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                [{v.kind === 'corporate' ? '법인' : '개인'}] {v.plate}
                {v.model ? ` · ${v.model}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="m-field">
          <label className="m-label" htmlFor="start-project">프로젝트</label>
          <select
            id="start-project"
            className="m-select"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code})
              </option>
            ))}
          </select>
        </div>

        <div className="m-field">
          <label className="m-label" htmlFor="start-place">출발지</label>
          <input
            id="start-place"
            type="text"
            className="m-input"
            value={departPlace}
            onChange={(e) => setDepartPlace(e.target.value)}
            placeholder="사무실"
          />
        </div>

        <div className="m-field">
          <label className="m-label" htmlFor="start-time">출발 일시</label>
          <input
            id="start-time"
            type="datetime-local"
            className="m-input m-num"
            value={departAtLocal}
            onChange={(e) => setDepartAtLocal(e.target.value)}
          />
        </div>
      </section>

      <OdoPhotoSection
        title="출발 계기판"
        photo={departPhoto}
        onPhotoResult={handlePhotoResult}
        kmValue={odoKm}
        onKmChange={setOdoKm}
        confirmed={confirmed}
        onConfirmedChange={setConfirmed}
        lastOdoKm={selectedVehicle?.last_odo_km ?? null}
        checkContinuity={selectedVehicle?.kind === 'corporate'}
      />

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
          {submitting ? '저장 중...' : '출발'}
        </button>
      </div>
    </form>
  );
}
