import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { get } from '../../api.js';
import {
  STORAGE_USER_KEY,
  TIMELINE_HOURS,
  TIMELINE_TICKS,
  computeVehicleTimeline,
  formatKstPeriod,
  formatSuggestionRange,
  fromDateTimeLocalToIso,
  getDefaultSlotForDate,
  getKstDateString,
  getTodayKstDate,
  pad2,
  sendJson,
  shiftDateString,
  toKstDateTimeLocal,
} from './reservationUtils.js';
import './reservations.css';

function statusBadgeMeta(status) {
  if (status === 'cancelled') {
    return { label: '취소됨', variant: 'neutral' };
  }
  return { label: '예약중', variant: 'info' };
}

export default function ReservationsPage({ mode = 'employee', user: propUser = null }) {
  const isMobile = mode === 'mobile';
  const isAdmin = mode === 'admin';

  const formRef = useRef(null);

  const [users, setUsers] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [projects, setProjects] = useState([]);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState('');

  const [storedUserId, setStoredUserId] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_USER_KEY) || '';
    } catch {
      return '';
    }
  });
  const [adminUserId, setAdminUserId] = useState('');
  const [userPickerOpen, setUserPickerOpen] = useState(false);

  const [selectedDate, setSelectedDate] = useState(() => getTodayKstDate());
  const [dayReservations, setDayReservations] = useState([]);
  const [dayLoading, setDayLoading] = useState(false);
  const [selectedBlock, setSelectedBlock] = useState(null);

  // List reservations (my reservations or admin filtered list)
  const [listReservations, setListReservations] = useState([]);
  const [listLoading, setListLoading] = useState(false);
  const [myStatusFilter, setMyStatusFilter] = useState('active');

  // Admin filters
  const [filterVehicleId, setFilterVehicleId] = useState('');
  const [filterUserId, setFilterUserId] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');

  // Reservation form state
  const [showAdminForm, setShowAdminForm] = useState(false);
  const [editingReservation, setEditingReservation] = useState(null);
  const [vehicleId, setVehicleId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [destination, setDestination] = useState('');
  const [startLocal, setStartLocal] = useState(() => getDefaultSlotForDate(getTodayKstDate()).start);
  const [endLocal, setEndLocal] = useState(() => getDefaultSlotForDate(getTodayKstDate()).end);

  const [submitting, setSubmitting] = useState(false);
  const [conflictState, setConflictState] = useState(null);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');

  // Cancel modal state
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');

  useEffect(() => {
    let active = true;
    setBootLoading(true);
    setBootError('');

    Promise.all([get('/api/users'), get('/api/vehicles'), get('/api/projects')])
      .then(([userList, vehicleList, projectList]) => {
        if (!active) return;
        const corpVehicles = vehicleList.filter((v) => v.kind === 'corporate');
        setUsers(userList);
        setVehicles(corpVehicles);
        setProjects(projectList);

        if (corpVehicles.length > 0) {
          setVehicleId((prev) => prev || String(corpVehicles[0].id));
        }
        if (projectList.length > 0) {
          setProjectId((prev) => prev || String(projectList[0].id));
        }

        const firstAdmin = userList.find((u) => u.role === 'admin') || userList[0];
        if (firstAdmin) {
          setAdminUserId((prev) => prev || String(firstAdmin.id));
        }

        setStoredUserId((prev) => {
          if (prev && userList.some((u) => String(u.id) === String(prev))) {
            return prev;
          }
          return '';
        });
      })
      .catch((err) => {
        if (active) setBootError(err.message || '기본 정보를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setBootLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const actorUser = useMemo(() => {
    if (isMobile && propUser) return propUser;
    if (isAdmin) {
      return (
        users.find((u) => String(u.id) === String(adminUserId))
        || users.find((u) => u.role === 'admin')
        || null
      );
    }
    return users.find((u) => String(u.id) === String(storedUserId)) || null;
  }, [isMobile, isAdmin, propUser, users, adminUserId, storedUserId]);

  const adminUsers = useMemo(
    () => users.filter((u) => u.role === 'admin'),
    [users],
  );

  function handleSelectUser(selected) {
    if (isAdmin) {
      setAdminUserId(String(selected.id));
    } else {
      setStoredUserId(String(selected.id));
      try {
        window.localStorage.setItem(STORAGE_USER_KEY, String(selected.id));
      } catch {
        // ignore storage failures
      }
    }
    setUserPickerOpen(false);
  }

  const loadDayReservations = useCallback(async (dateStr) => {
    setDayLoading(true);
    try {
      const qs = new URLSearchParams({
        from: dateStr,
        to: dateStr,
        status: 'active',
      });
      const rows = await get(`/api/reservations?${qs.toString()}`);
      setDayReservations(rows);
    } catch {
      setDayReservations([]);
    } finally {
      setDayLoading(false);
    }
  }, []);

  const loadListReservations = useCallback(async () => {
    if (!actorUser) return;
    setListLoading(true);
    try {
      const qs = new URLSearchParams();
      if (isAdmin) {
        qs.set('status', filterStatus);
        if (filterVehicleId) qs.set('vehicle_id', filterVehicleId);
        if (filterUserId) qs.set('user_id', filterUserId);
        if (filterFrom) qs.set('from', filterFrom);
        if (filterTo) qs.set('to', filterTo);
      } else {
        qs.set('user_id', String(actorUser.id));
        qs.set('status', myStatusFilter);
      }
      const rows = await get(`/api/reservations?${qs.toString()}`);
      setListReservations(rows);
    } catch {
      setListReservations([]);
    } finally {
      setListLoading(false);
    }
  }, [actorUser, isAdmin, filterStatus, filterVehicleId, filterUserId, filterFrom, filterTo, myStatusFilter]);

  useEffect(() => {
    if (bootLoading || bootError) return;
    loadDayReservations(selectedDate);
    setSelectedBlock(null);
  }, [bootLoading, bootError, selectedDate, loadDayReservations]);

  useEffect(() => {
    if (bootLoading || bootError || !actorUser) return;
    loadListReservations();
  }, [bootLoading, bootError, actorUser, loadListReservations]);

  const reservationsByVehicle = useMemo(() => {
    const map = new Map();
    for (const v of vehicles) {
      map.set(v.id, []);
    }
    for (const r of dayReservations) {
      if (!map.has(r.vehicle_id)) {
        map.set(r.vehicle_id, []);
      }
      map.get(r.vehicle_id).push(r);
    }
    return map;
  }, [vehicles, dayReservations]);

  const missingFields = useMemo(() => {
    const list = [];
    if (!vehicleId) list.push('차량');
    if (!startLocal) list.push('시작 시각');
    if (!endLocal) list.push('종료 시각');
    if (!projectId) list.push('프로젝트');
    if (!destination.trim()) list.push('목적지');
    return list;
  }, [vehicleId, startLocal, endLocal, projectId, destination]);

  const timeRangeError = useMemo(() => {
    if (!startLocal || !endLocal) return '';
    const sIso = fromDateTimeLocalToIso(startLocal);
    const eIso = fromDateTimeLocalToIso(endLocal);
    if (!sIso || !eIso) return '시각 형식을 확인해 주세요.';
    if (Date.parse(sIso) >= Date.parse(eIso)) {
      return '종료 시각이 시작 시각보다 빠르거나 같습니다.';
    }
    return '';
  }, [startLocal, endLocal]);

  const canSubmit = !submitting && missingFields.length === 0 && !timeRangeError && Boolean(actorUser);

  function resetForm(dateStr = selectedDate) {
    const slot = getDefaultSlotForDate(dateStr);
    setEditingReservation(null);
    setDestination('');
    setStartLocal(slot.start);
    setEndLocal(slot.end);
    setConflictState(null);
    setFormError('');
  }

  function handleSlotClick(vId, hour) {
    const startStr = `${selectedDate}T${pad2(hour)}:00`;
    const endStr = `${selectedDate}T${pad2(hour + 1)}:00`;
    setEditingReservation(null);
    setVehicleId(String(vId));
    setStartLocal(startStr);
    setEndLocal(endStr);
    setConflictState(null);
    setFormError('');
    setNotice('');
    if (isAdmin) {
      setShowAdminForm(true);
    }
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  }

  function handleStartEdit(reservation) {
    setEditingReservation(reservation);
    setVehicleId(String(reservation.vehicle_id));
    setProjectId(reservation.project_id ? String(reservation.project_id) : (projects[0] ? String(projects[0].id) : ''));
    setDestination(reservation.destination || '');
    setStartLocal(toKstDateTimeLocal(reservation.start_at));
    setEndLocal(toKstDateTimeLocal(reservation.end_at));
    setConflictState(null);
    setFormError('');
    setNotice('');
    if (isAdmin) {
      setShowAdminForm(true);
    }
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  }

  async function submitReservation(overrides = {}) {
    if (!actorUser) return;

    const targetVehicleId = overrides.vehicleId !== undefined ? Number(overrides.vehicleId) : Number(vehicleId);
    const targetProjectId = Number(projectId);
    const targetDestination = destination.trim();
    const targetStartIso = overrides.startIso || fromDateTimeLocalToIso(startLocal);
    const targetEndIso = overrides.endIso || fromDateTimeLocalToIso(endLocal);

    if (!targetVehicleId || !targetProjectId || !targetDestination || !targetStartIso || !targetEndIso) {
      setFormError('필수 항목을 모두 입력해 주세요.');
      return;
    }

    setSubmitting(true);
    setFormError('');
    setNotice('');

    try {
      const payload = {
        actor_id: actorUser.id,
        vehicle_id: targetVehicleId,
        project_id: targetProjectId,
        destination: targetDestination,
        start_at: targetStartIso,
        end_at: targetEndIso,
      };

      const isEdit = Boolean(editingReservation);
      const url = isEdit
        ? `/api/reservations/${editingReservation.id}`
        : '/api/reservations';
      const method = isEdit ? 'PUT' : 'POST';

      const res = await sendJson(url, method, payload);

      if (res.status === 409 && res.data?.suggestions) {
        setConflictState(res.data);
        return;
      }

      if (!res.ok) {
        setConflictState(null);
        setFormError(res.data?.error || '예약 저장에 실패했습니다.');
        return;
      }

      setConflictState(null);
      const saved = res.data;
      const savedDate = getKstDateString(saved.start_at);
      setNotice(isEdit ? '예약이 변경되었습니다.' : '예약이 등록되었습니다.');
      setEditingReservation(null);
      setDestination('');
      if (savedDate && savedDate !== selectedDate) {
        setSelectedDate(savedDate);
      } else {
        await loadDayReservations(selectedDate);
      }
      await loadListReservations();
    } catch (err) {
      setFormError(err?.message || '예약 요청 중 오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    submitReservation();
  }

  function handleApplyNextFree(nextFree) {
    if (!nextFree) return;
    setStartLocal(toKstDateTimeLocal(nextFree.start_at));
    setEndLocal(toKstDateTimeLocal(nextFree.end_at));
    submitReservation({
      startIso: nextFree.start_at,
      endIso: nextFree.end_at,
    });
  }

  function handleApplyFreeVehicle(freeVehicle) {
    if (!freeVehicle) return;
    setVehicleId(String(freeVehicle.id));
    submitReservation({
      vehicleId: freeVehicle.id,
    });
  }

  async function handleConfirmCancel() {
    if (!cancelTarget || !actorUser) return;
    setCancelling(true);
    setCancelError('');
    try {
      const res = await sendJson(
        `/api/reservations/${cancelTarget.id}?actor_id=${actorUser.id}`,
        'DELETE',
      );
      if (!res.ok) {
        setCancelError(res.data?.error || '예약 취소에 실패했습니다.');
        return;
      }
      if (editingReservation && editingReservation.id === cancelTarget.id) {
        resetForm();
      }
      setCancelTarget(null);
      setSelectedBlock(null);
      setNotice('예약이 취소되었습니다.');
      await Promise.all([loadDayReservations(selectedDate), loadListReservations()]);
    } catch (err) {
      setCancelError(err?.message || '예약 취소 중 오류가 발생했습니다.');
    } finally {
      setCancelling(false);
    }
  }

  const rootClass = `resv-root${isMobile ? ' resv-mobile' : ''}`;

  if (bootLoading) {
    return (
      <div className={rootClass}>
        <section className="resv-panel">
          <div className="resv-empty">예약 정보를 불러오는 중...</div>
        </section>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className={rootClass}>
        <section className="resv-panel">
          <div className="resv-alert danger">{bootError}</div>
          <button
            type="button"
            className="resv-btn resv-btn-secondary"
            onClick={() => window.location.reload()}
          >
            다시 시도
          </button>
        </section>
      </div>
    );
  }

  if (!actorUser) {
    return (
      <div className={rootClass}>
        <header className="resv-header">
          <h1 className="resv-page-title">사용자 선택</h1>
        </header>
        <section className="resv-panel">
          <h2 className="resv-section-title">예약할 직원을 선택해 주세요</h2>
          <div className="resv-user-list">
            {users.map((u) => (
              <button
                key={u.id}
                type="button"
                className="resv-user-option"
                onClick={() => handleSelectUser(u)}
              >
                <span>{u.name}</span>
                <span className="resv-item-sub">{u.department}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const hasAdminFilters = Boolean(
    filterVehicleId || filterUserId || filterFrom || filterTo || filterStatus !== 'all',
  );

  const showFormSection = !isAdmin || showAdminForm;

  return (
    <div className={rootClass}>
      {/* Top Header */}
      <header className="resv-header">
        <div className="resv-header-left">
          {isMobile ? (
            <Link to="/m" className="resv-btn resv-btn-secondary resv-btn-compact">
              운행 홈
            </Link>
          ) : (
            <Link to={isAdmin ? '/admin' : '/employee'} className="resv-btn resv-btn-secondary">
              {isAdmin ? '관리자 홈' : '사원 홈'}
            </Link>
          )}
          <h1 className="resv-page-title">
            {isAdmin ? '법인차량 예약 관리' : '법인차량 예약'}
          </h1>
        </div>

        {!isMobile && (
          <div className="resv-header-right">
            {isAdmin && (
              <button
                type="button"
                className="resv-btn resv-btn-secondary"
                onClick={() => setShowAdminForm((prev) => !prev)}
              >
                {showAdminForm ? '예약 폼 닫기' : '새 예약 등록'}
              </button>
            )}
            <button
              type="button"
              className="resv-btn resv-btn-secondary"
              onClick={() => setUserPickerOpen(true)}
            >
              <span>{actorUser.name}</span>
              {actorUser.department && (
                <span className="resv-item-sub">{actorUser.department}</span>
              )}
              {isAdmin && <span className="resv-badge info">관리자</span>}
            </button>
          </div>
        )}
      </header>

      {/* Global Notice */}
      {notice && (
        <div className="resv-alert success" role="status">
          {notice}
        </div>
      )}

      {/* 1. Date Selector + Vehicle Timeline */}
      <section className="resv-panel">
        <div className="resv-section-head">
          <h2 className="resv-section-title">차량별 예약 현황</h2>
          <div className="resv-date-controls">
            <button
              type="button"
              className="resv-btn resv-btn-secondary resv-btn-compact"
              onClick={() => setSelectedDate((d) => shiftDateString(d, -1))}
            >
              이전
            </button>
            <input
              type="date"
              className="resv-input resv-date-input resv-num"
              value={selectedDate}
              aria-label="예약 현황 날짜"
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
            />
            <button
              type="button"
              className="resv-btn resv-btn-secondary resv-btn-compact"
              onClick={() => setSelectedDate(getTodayKstDate())}
            >
              오늘
            </button>
            <button
              type="button"
              className="resv-btn resv-btn-secondary resv-btn-compact"
              onClick={() => setSelectedDate((d) => shiftDateString(d, 1))}
            >
              다음
            </button>
          </div>
        </div>

        <div className="resv-legend">
          <span>빈 시간 구간을 누르면 예약 폼에 바로 입력됩니다 (08:00~20:00)</span>
          <div className="resv-legend-swatches">
            <span className="resv-swatch-item">
              <span className="resv-swatch mine" />내 예약
            </span>
            <span className="resv-swatch-item">
              <span className="resv-swatch other" />예약됨
            </span>
            <span className="resv-swatch-item">
              <span className="resv-swatch free" />예약 가능
            </span>
          </div>
        </div>

        {vehicles.length === 0 ? (
          <div className="resv-empty">등록된 법인차량이 없습니다</div>
        ) : (
          <div className="resv-timeline-list">
            {vehicles.map((v) => {
              const vReservations = reservationsByVehicle.get(v.id) || [];
              const { blocks, outside } = computeVehicleTimeline(vReservations, selectedDate);
              return (
                <div key={v.id} className="resv-vehicle-row">
                  <div className="resv-vehicle-head">
                    <div className="resv-vehicle-name">
                      {v.plate}
                      {v.model && <span className="resv-vehicle-model"> · {v.model}</span>}
                    </div>
                    <span className={`resv-badge ${vReservations.length > 0 ? 'info' : 'success'}`}>
                      {dayLoading ? '조회 중' : (vReservations.length > 0 ? `예약 ${vReservations.length}건` : '예약 가능')}
                    </span>
                  </div>

                  <div className="resv-ticks">
                    {TIMELINE_TICKS.map((hour) => (
                      <span key={hour}>{pad2(hour)}</span>
                    ))}
                  </div>

                  <div className="resv-bar-track" role="group" aria-label={`${v.plate} 예약 시간표`}>
                    {TIMELINE_HOURS.map((hour) => (
                      <button
                        key={hour}
                        type="button"
                        className="resv-hour-slot"
                        title={`${v.plate} ${pad2(hour)}:00~${pad2(hour + 1)}:00 예약`}
                        aria-label={`${v.plate} ${pad2(hour)}시 선택`}
                        onClick={() => handleSlotClick(v.id, hour)}
                      />
                    ))}

                    {blocks.map((block) => {
                      const r = block.reservation;
                      const isMine = r.user_id === actorUser.id;
                      const period = formatKstPeriod(r.start_at, r.end_at);
                      return (
                        <button
                          key={block.id}
                          type="button"
                          className={`resv-bar-block${isMine ? ' is-mine' : ''}`}
                          style={{
                            left: `${block.leftPct}%`,
                            width: `${block.widthPct}%`,
                          }}
                          title={`${period} · ${r.user_name} · ${r.destination || ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedBlock(r);
                          }}
                        >
                          <span className="resv-bar-block-label">
                            {r.user_name}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {outside.length > 0 && (
                    <div className="resv-outside-list">
                      {outside.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          className="resv-outside-chip resv-num"
                          onClick={() => setSelectedBlock(r)}
                        >
                          {formatKstPeriod(r.start_at, r.end_at)} · {r.user_name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {selectedBlock && (
          <div className="resv-block-detail">
            <div className="resv-num">
              <strong>{selectedBlock.vehicle_plate}</strong> · {formatKstPeriod(selectedBlock.start_at, selectedBlock.end_at)} · {selectedBlock.user_name} ({selectedBlock.destination || '-'})
            </div>
            <div className="resv-section-actions">
              {selectedBlock.user_id === actorUser.id && (
                <button
                  type="button"
                  className="resv-btn resv-btn-secondary resv-btn-sm resv-btn-compact"
                  onClick={() => handleStartEdit(selectedBlock)}
                >
                  변경
                </button>
              )}
              {(isAdmin || selectedBlock.user_id === actorUser.id) && (
                <button
                  type="button"
                  className="resv-btn resv-btn-danger resv-btn-sm resv-btn-compact"
                  onClick={() => {
                    setCancelError('');
                    setCancelTarget(selectedBlock);
                  }}
                >
                  취소
                </button>
              )}
              <button
                type="button"
                className="resv-btn resv-btn-secondary resv-btn-sm resv-btn-compact"
                onClick={() => setSelectedBlock(null)}
              >
                닫기
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Reservation Form */}
      {showFormSection && (
        <section className="resv-panel" ref={formRef}>
          <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="resv-section-head">
              <h2 className="resv-section-title">
                {editingReservation ? '예약 변경' : '새 예약 등록'}
              </h2>
              {!isMobile && (
                <div className="resv-section-actions">
                  {editingReservation && (
                    <button
                      type="button"
                      className="resv-btn resv-btn-secondary"
                      onClick={() => resetForm()}
                    >
                      변경 취소
                    </button>
                  )}
                  <button
                    type="submit"
                    className="resv-btn resv-btn-primary"
                    disabled={!canSubmit}
                  >
                    {submitting ? '처리 중...' : (editingReservation ? '변경 저장' : '예약 등록')}
                  </button>
                </div>
              )}
            </div>

            {/* 409 Conflict Banner with 1-tap suggestions */}
            {conflictState && (
              <div className="resv-conflict-box" role="alert">
                <p className="resv-conflict-msg">{conflictState.error}</p>
                <div className="resv-suggestions">
                  {conflictState.suggestions?.next_free && (
                    <div className="resv-suggestion-group">
                      <span className="resv-suggestion-label">이 차량의 가장 가까운 빈 시간</span>
                      <div className="resv-suggestion-btns">
                        <button
                          type="button"
                          className="resv-btn resv-suggestion-btn resv-num"
                          disabled={submitting}
                          onClick={() => handleApplyNextFree(conflictState.suggestions.next_free)}
                        >
                          가장 가까운 빈 시간 {formatSuggestionRange(
                            conflictState.suggestions.next_free.start_at,
                            conflictState.suggestions.next_free.end_at,
                            startLocal,
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {Array.isArray(conflictState.suggestions?.free_vehicles)
                    && conflictState.suggestions.free_vehicles.length > 0 && (
                      <div className="resv-suggestion-group">
                        <span className="resv-suggestion-label">같은 시간 빈 차량</span>
                        <div className="resv-suggestion-btns">
                          {conflictState.suggestions.free_vehicles.map((fv) => (
                            <button
                              key={fv.id}
                              type="button"
                              className="resv-btn resv-suggestion-btn"
                              disabled={submitting}
                              onClick={() => handleApplyFreeVehicle(fv)}
                            >
                              {fv.plate}{fv.model ? ` (${fv.model})` : ''}
                            </button>
                          ))}
                        </div>
                      </div>
                  )}

                  {!conflictState.suggestions?.next_free
                    && (!conflictState.suggestions?.free_vehicles
                      || conflictState.suggestions.free_vehicles.length === 0) && (
                      <span className="resv-item-sub">추천 가능한 대안 시간이나 빈 차량이 없습니다.</span>
                  )}
                </div>
              </div>
            )}

            {formError && (
              <div className="resv-alert danger" role="alert">
                {formError}
              </div>
            )}

            <div className="resv-form-grid">
              <div className="resv-field">
                <label className="resv-label" htmlFor="resv-vehicle">법인차량</label>
                <select
                  id="resv-vehicle"
                  className="resv-select"
                  value={vehicleId}
                  onChange={(e) => {
                    setVehicleId(e.target.value);
                    setConflictState(null);
                  }}
                >
                  <option value="">차량 선택</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plate}{v.model ? ` (${v.model})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="resv-field">
                <label className="resv-label" htmlFor="resv-project">프로젝트</label>
                <select
                  id="resv-project"
                  className="resv-select"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                >
                  <option value="">프로젝트 선택</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="resv-field">
                <label className="resv-label" htmlFor="resv-start">시작 시각</label>
                <input
                  id="resv-start"
                  type="datetime-local"
                  className={`resv-input resv-num${timeRangeError ? ' is-error' : ''}`}
                  value={startLocal}
                  onChange={(e) => {
                    setStartLocal(e.target.value);
                    setConflictState(null);
                  }}
                />
              </div>

              <div className="resv-field">
                <label className="resv-label" htmlFor="resv-end">종료 시각</label>
                <input
                  id="resv-end"
                  type="datetime-local"
                  className={`resv-input resv-num${timeRangeError ? ' is-error' : ''}`}
                  value={endLocal}
                  onChange={(e) => {
                    setEndLocal(e.target.value);
                    setConflictState(null);
                  }}
                />
              </div>

              <div className="resv-field resv-form-span-2">
                <label className="resv-label" htmlFor="resv-dest">목적지</label>
                <input
                  id="resv-dest"
                  type="text"
                  className="resv-input"
                  placeholder="예: 판교 고객사"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                />
              </div>
            </div>

            {missingFields.length > 0 && (
              <div className="resv-missing-hint">
                빠진 항목: {missingFields.join(', ')}
              </div>
            )}

            {timeRangeError && (
              <div className="resv-missing-hint is-warn">
                {timeRangeError}
              </div>
            )}

            {isMobile && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  type="submit"
                  className="resv-btn resv-btn-primary resv-btn-full"
                  disabled={!canSubmit}
                >
                  {submitting ? '처리 중...' : (editingReservation ? '변경 저장' : '예약 등록')}
                </button>
                {editingReservation && (
                  <button
                    type="button"
                    className="resv-btn resv-btn-secondary resv-btn-full"
                    onClick={() => resetForm()}
                  >
                    변경 취소
                  </button>
                )}
              </div>
            )}
          </form>
        </section>
      )}

      {/* 3. Reservations List (My Reservations or Admin All Reservations) */}
      <section className="resv-panel">
        <div className="resv-section-head">
          <h2 className="resv-section-title">
            {isAdmin ? '전체 예약 목록' : '내 예약 목록'}
          </h2>

          {isAdmin ? (
            hasAdminFilters && (
              <button
                type="button"
                className="resv-btn resv-btn-secondary resv-btn-sm"
                onClick={() => {
                  setFilterVehicleId('');
                  setFilterUserId('');
                  setFilterFrom('');
                  setFilterTo('');
                  setFilterStatus('all');
                }}
              >
                필터 초기화
              </button>
            )
          ) : (
            <div className="resv-tabs" role="tablist" aria-label="예약 상태 필터">
              <button
                type="button"
                role="tab"
                aria-selected={myStatusFilter === 'active'}
                className={`resv-tab${myStatusFilter === 'active' ? ' is-active' : ''}`}
                onClick={() => setMyStatusFilter('active')}
              >
                예약중
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={myStatusFilter === 'all'}
                className={`resv-tab${myStatusFilter === 'all' ? ' is-active' : ''}`}
                onClick={() => setMyStatusFilter('all')}
              >
                전체
              </button>
            </div>
          )}
        </div>

        {/* Admin Filter Controls */}
        {isAdmin && (
          <div className="resv-filters">
            <div className="resv-field">
              <label className="resv-label" htmlFor="filter-vehicle">차량</label>
              <select
                id="filter-vehicle"
                className="resv-select"
                value={filterVehicleId}
                onChange={(e) => setFilterVehicleId(e.target.value)}
              >
                <option value="">전체 차량</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plate} {v.model}
                  </option>
                ))}
              </select>
            </div>

            <div className="resv-field">
              <label className="resv-label" htmlFor="filter-user">예약자</label>
              <select
                id="filter-user"
                className="resv-select"
                value={filterUserId}
                onChange={(e) => setFilterUserId(e.target.value)}
              >
                <option value="">전체 직원</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.department})
                  </option>
                ))}
              </select>
            </div>

            <div className="resv-field">
              <label className="resv-label" htmlFor="filter-from">기간 시작</label>
              <input
                id="filter-from"
                type="date"
                className="resv-input resv-num"
                value={filterFrom}
                onChange={(e) => setFilterFrom(e.target.value)}
              />
            </div>

            <div className="resv-field">
              <label className="resv-label" htmlFor="filter-to">기간 종료</label>
              <input
                id="filter-to"
                type="date"
                className="resv-input resv-num"
                value={filterTo}
                onChange={(e) => setFilterTo(e.target.value)}
              />
            </div>

            <div className="resv-field">
              <label className="resv-label" htmlFor="filter-status">상태</label>
              <select
                id="filter-status"
                className="resv-select"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
              >
                <option value="all">전체</option>
                <option value="active">예약중</option>
                <option value="cancelled">취소됨</option>
              </select>
            </div>
          </div>
        )}

        {listLoading ? (
          <div className="resv-empty">목록을 불러오는 중...</div>
        ) : listReservations.length === 0 ? (
          <div className="resv-empty">등록된 예약이 없습니다</div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="resv-table-wrap resv-desktop-only">
              <table className="resv-table">
                <thead>
                  <tr>
                    <th>상태</th>
                    <th>차량</th>
                    {isAdmin && <th>예약자</th>}
                    <th>예약 시간</th>
                    <th>프로젝트</th>
                    <th>목적지</th>
                    <th>관리</th>
                  </tr>
                </thead>
                <tbody>
                  {listReservations.map((r) => {
                    const badge = statusBadgeMeta(r.status);
                    const isActive = r.status === 'active';
                    const isOwner = r.user_id === actorUser.id;
                    return (
                      <tr key={r.id}>
                        <td>
                          <span className={`resv-badge ${badge.variant}`}>{badge.label}</span>
                        </td>
                        <td>
                          <strong>{r.vehicle_plate}</strong>
                          {r.vehicle_model ? ` · ${r.vehicle_model}` : ''}
                        </td>
                        {isAdmin && (
                          <td>
                            {r.user_name}
                            {r.user_department && (
                              <span className="resv-item-sub"> · {r.user_department}</span>
                            )}
                          </td>
                        )}
                        <td className="resv-num">{formatKstPeriod(r.start_at, r.end_at)}</td>
                        <td>{r.project_name || '-'}</td>
                        <td>{r.destination || '-'}</td>
                        <td>
                          {isActive ? (
                            <div className="resv-table-actions">
                              {!isAdmin && isOwner && (
                                <button
                                  type="button"
                                  className="resv-btn resv-btn-secondary resv-btn-sm"
                                  onClick={() => handleStartEdit(r)}
                                >
                                  변경
                                </button>
                              )}
                              {(isAdmin || isOwner) && (
                                <button
                                  type="button"
                                  className="resv-btn resv-btn-danger resv-btn-sm"
                                  onClick={() => {
                                    setCancelError('');
                                    setCancelTarget(r);
                                  }}
                                >
                                  취소
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="resv-item-sub">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile / Narrow Card List */}
            <div className="resv-card-list resv-compact-only">
              {listReservations.map((r) => {
                const badge = statusBadgeMeta(r.status);
                const isActive = r.status === 'active';
                const isOwner = r.user_id === actorUser.id;
                return (
                  <article key={r.id} className="resv-item">
                    <div className="resv-item-head">
                      <span className="resv-item-title">
                        {r.vehicle_plate}
                        {r.vehicle_model ? ` · ${r.vehicle_model}` : ''}
                      </span>
                      <span className={`resv-badge ${badge.variant}`}>{badge.label}</span>
                    </div>

                    <div className="resv-item-meta">
                      <span className="resv-num">{formatKstPeriod(r.start_at, r.end_at)}</span>
                      {isAdmin && (
                        <span>
                          예약자: {r.user_name}
                          {r.user_department ? ` (${r.user_department})` : ''}
                        </span>
                      )}
                      <span>목적지: {r.destination || '-'}</span>
                      <span className="resv-item-sub">프로젝트: {r.project_name || '-'}</span>
                    </div>

                    {isActive && (
                      <div className={`resv-item-actions${isAdmin ? ' single' : ''}`}>
                        {!isAdmin && isOwner && (
                          <button
                            type="button"
                            className="resv-btn resv-btn-secondary"
                            onClick={() => handleStartEdit(r)}
                          >
                            변경
                          </button>
                        )}
                        {(isAdmin || isOwner) && (
                          <button
                            type="button"
                            className="resv-btn resv-btn-danger"
                            onClick={() => {
                              setCancelError('');
                              setCancelTarget(r);
                            }}
                          >
                            취소
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Cancel Confirm Modal */}
      {cancelTarget && (
        <div
          className="resv-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="resv-cancel-title"
          onClick={() => !cancelling && setCancelTarget(null)}
        >
          <div className="resv-modal" onClick={(e) => e.stopPropagation()}>
            <div className="resv-modal-head">
              <h3 id="resv-cancel-title" className="resv-modal-title">예약 취소</h3>
              <button
                type="button"
                className="resv-btn resv-btn-secondary resv-btn-sm resv-btn-compact"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
              >
                닫기
              </button>
            </div>

            <div className="resv-modal-kv">
              <strong>
                {cancelTarget.vehicle_plate}
                {cancelTarget.vehicle_model ? ` · ${cancelTarget.vehicle_model}` : ''}
              </strong>
              <span className="resv-num">
                {formatKstPeriod(cancelTarget.start_at, cancelTarget.end_at)}
              </span>
              <span>예약자: {cancelTarget.user_name}</span>
              <span>목적지: {cancelTarget.destination || '-'}</span>
            </div>

            {cancelError && (
              <div className="resv-alert danger">{cancelError}</div>
            )}

            <div className="resv-modal-actions">
              <button
                type="button"
                className="resv-btn resv-btn-secondary"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
              >
                유지
              </button>
              <button
                type="button"
                className="resv-btn resv-btn-danger"
                disabled={cancelling}
                onClick={handleConfirmCancel}
              >
                {cancelling ? '취소 중...' : '예약 취소'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Web User Picker Modal */}
      {userPickerOpen && !isMobile && (
        <div
          className="resv-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setUserPickerOpen(false)}
        >
          <div className="resv-modal" onClick={(e) => e.stopPropagation()}>
            <div className="resv-modal-head">
              <h3 className="resv-modal-title">
                {isAdmin ? '관리자 선택' : '사용자 변경'}
              </h3>
              <button
                type="button"
                className="resv-btn resv-btn-secondary resv-btn-sm"
                onClick={() => setUserPickerOpen(false)}
              >
                닫기
              </button>
            </div>
            <div className="resv-user-list">
              {(isAdmin && adminUsers.length > 0 ? adminUsers : users).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className={`resv-user-option${u.id === actorUser.id ? ' is-selected' : ''}`}
                  onClick={() => handleSelectUser(u)}
                >
                  <span>{u.name}</span>
                  <span className="resv-item-sub">{u.department}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
