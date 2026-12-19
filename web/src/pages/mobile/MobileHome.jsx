import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../../api.js';
import {
  formatFullDateTime,
  formatKm,
  formatShortDateTime,
  tripStatusBadge,
} from './mobileUtils.js';

export default function MobileHome({ user }) {
  const navigate = useNavigate();
  const [context, setContext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedTrip, setSelectedTrip] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    get(`/api/trips/context?user_id=${user.id}`)
      .then((data) => {
        if (active) setContext(data);
      })
      .catch((err) => {
        if (active) setError(err.message || '운행 정보를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  if (loading) {
    return (
      <section className="panel">
        <div className="m-empty">불러오는 중...</div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="panel m-stack-md">
        <div className="m-alert danger">{error}</div>
        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={() => window.location.reload()}
        >
          다시 시도
        </button>
      </section>
    );
  }

  const activeTrip = context?.active_trip || null;
  const reservationNow = context?.reservation_now || null;
  const recentTrips = context?.recent_trips || [];

  return (
    <div className="m-stack">
      {activeTrip ? (
        <section className="panel m-stack-md">
          <div className="m-section-head" style={{ marginBottom: 0 }}>
            <h2 className="m-section-title">진행 중인 운행</h2>
            <span className="badge info">운행 중</span>
          </div>

          <div className="m-kv-list">
            <div className="m-kv-row">
              <span className="m-kv-key">차량</span>
              <span className="m-kv-val">
                {activeTrip.vehicle_plate}
                {activeTrip.vehicle_model ? ` · ${activeTrip.vehicle_model}` : ''}
              </span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">프로젝트</span>
              <span className="m-kv-val">{activeTrip.project_name || '-'}</span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">출발 ODO</span>
              <span className="m-kv-val m-num">{formatKm(activeTrip.depart_final_km)} km</span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">출발 시각</span>
              <span className="m-kv-val m-num">{formatShortDateTime(activeTrip.depart_at)}</span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => navigate(`/m/arrive/${activeTrip.id}`)}
          >
            운행 종료
          </button>
        </section>
      ) : reservationNow ? (
        <section className="panel m-stack-md">
          <div className="m-section-head" style={{ marginBottom: 0 }}>
            <h2 className="m-section-title">예약된 운행</h2>
            <span className="badge info">예약 진행</span>
          </div>

          <div className="m-kv-list">
            <div className="m-kv-row">
              <span className="m-kv-key">차량</span>
              <span className="m-kv-val">
                {reservationNow.vehicle_plate}
                {reservationNow.vehicle_model ? ` · ${reservationNow.vehicle_model}` : ''}
              </span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">프로젝트</span>
              <span className="m-kv-val">{reservationNow.project_name || '-'}</span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">목적지</span>
              <span className="m-kv-val">{reservationNow.destination || '-'}</span>
            </div>
            <div className="m-kv-row">
              <span className="m-kv-key">예약 시간</span>
              <span className="m-kv-val m-num">
                {formatShortDateTime(reservationNow.start_at)} ~ {formatShortDateTime(reservationNow.end_at)}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => navigate('/m/start', {
              state: {
                prefillReservation: reservationNow,
              },
            })}
          >
            운행 시작
          </button>
        </section>
      ) : (
        <section className="panel m-stack-md">
          <div className="m-section-head" style={{ marginBottom: 0 }}>
            <h2 className="m-section-title">운행 기록</h2>
            <span className="badge neutral">대기</span>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => navigate('/m/start')}
          >
            새 운행
          </button>
        </section>
      )}

      <section className="panel">
        <div className="m-section-head">
          <h2 className="m-section-title">최근 운행</h2>
          <span className="m-muted m-num">{recentTrips.length}건</span>
        </div>

        {recentTrips.length === 0 ? (
          <div className="m-empty">최근 운행 기록이 없습니다</div>
        ) : (
          <div className="m-trip-list">
            {recentTrips.map((trip) => {
              const badge = tripStatusBadge(trip);
              const isActive = trip.arrive_at == null && trip.arrive_final_km == null;
              return (
                <button
                  key={trip.id}
                  type="button"
                  className="m-trip-item"
                  onClick={() => {
                    if (isActive) {
                      navigate(`/m/arrive/${trip.id}`);
                    } else {
                      setSelectedTrip(trip);
                    }
                  }}
                >
                  <div className="m-trip-main">
                    <span className="m-trip-title">
                      {trip.destination || `${trip.depart_place || '사무실'} 출발`}
                    </span>
                    <span className="m-trip-sub m-num">
                      {trip.vehicle_plate} · {formatShortDateTime(trip.depart_at)}
                    </span>
                  </div>
                  <div className="m-trip-right">
                    <span className="m-trip-dist">
                      {trip.distance_km != null ? `${formatKm(trip.distance_km)} km` : '-'}
                    </span>
                    <span className={`badge ${badge.variant}`}>{badge.label}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedTrip && (
        <div className="m-modal-backdrop" onClick={() => setSelectedTrip(null)}>
          <div className="m-modal m-stack-md" onClick={(e) => e.stopPropagation()}>
            <div className="m-modal-head" style={{ marginBottom: 0 }}>
              <h3 className="m-subtitle">운행 상세</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedTrip(null)}
              >
                닫기
              </button>
            </div>

            <div className="m-kv-list">
              <div className="m-kv-row">
                <span className="m-kv-key">차량</span>
                <span className="m-kv-val">
                  {selectedTrip.vehicle_plate}
                  {selectedTrip.vehicle_model ? ` · ${selectedTrip.vehicle_model}` : ''}
                </span>
              </div>
              <div className="m-kv-row">
                <span className="m-kv-key">경로</span>
                <span className="m-kv-val">
                  {selectedTrip.depart_place || '사무실'} → {selectedTrip.destination || '-'}
                </span>
              </div>
              <div className="m-kv-row">
                <span className="m-kv-key">출발</span>
                <span className="m-kv-val m-num">
                  {formatKm(selectedTrip.depart_final_km)} km ({formatFullDateTime(selectedTrip.depart_at)})
                </span>
              </div>
              <div className="m-kv-row">
                <span className="m-kv-key">도착</span>
                <span className="m-kv-val m-num">
                  {formatKm(selectedTrip.arrive_final_km)} km ({formatFullDateTime(selectedTrip.arrive_at)})
                </span>
              </div>
              <div className="m-kv-row">
                <span className="m-kv-key">운행거리</span>
                <span className="m-kv-val m-num">{formatKm(selectedTrip.distance_km)} km</span>
              </div>
            </div>

            {Array.isArray(selectedTrip.flags) && selectedTrip.flags.length > 0 && (
              <div className="m-flag-list">
                {selectedTrip.flags.map((flag) => (
                  <div key={flag.code} className="m-flag-item">
                    {flag.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
