import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createMockApi } from '../mock/mockAdapter.js';
import {
  computeAllowance,
  computePersonalExpense,
  findSlotConflict,
  formatTimeHHMM,
  getDurationHours,
  normalizeAlternativeSlot,
  parseNonNegativeInt,
  parsePositiveDecimal,
  splitKstIso,
  suggestAlternativeSlot,
  suggestAlternativeVehicles,
  toKstIso,
  validateFinishReading,
} from '../utils/format.js';

export const SCREEN_IDS = [
  'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10',
  'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20',
  'S21', 'S22', 'S23', 'S24', 'S42', 'S43', 'S44', 'S45', 'S46', 'S47',
  'S52', 'S53', 'S54', 'S55', 'S56', 'S57',
];

const DEFAULT_DATE = '2026-12-19';
const SESSION_KEY = 'enscape_drive_mobile_v1';

function readInitialScreenFromLocation() {
  if (typeof window === 'undefined') return null;
  const hash = (window.location.hash || '').replace(/^#/, '').toUpperCase();
  if (SCREEN_IDS.includes(hash)) return hash;
  const qs = new URLSearchParams(window.location.search).get('screen')?.toUpperCase();
  if (qs && SCREEN_IDS.includes(qs)) return qs;
  return null;
}

function loadSession() {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(patch) {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const prev = loadSession() || {};
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // ignore storage restrictions
  }
}

function activeCorpVehicleId(corporateVehicles, preferredId) {
  if (!Array.isArray(corporateVehicles) || corporateVehicles.length === 0) return null;
  const matched = corporateVehicles.find((v) => Number(v.id) === Number(preferredId));
  return matched ? matched.id : corporateVehicles[0].id;
}

function createEmptyTripDraft() {
  return {
    id: null,
    reservationId: null,
    vehicleId: 1,
    origin: '본사',
    destination: '판교',
    projectId: 1,
    startAt: '2026-12-19T09:00:00+09:00',
    stopAt: '2026-12-19T11:30:00+09:00',
    odo1: 25086,
    odo2: 25214,
    startPhoto: null,
    endPhoto: null,
    receiptPhoto: null,
    fuel: null, // { liters, amount, card }
    issueReport: '',
    acknowledged: false,
    expenseSubmitted: false,
    state: 'draft',
  };
}

export function useMobileController({ api: externalApi, actor: externalActor, navigate: externalNavigate }) {
  const fallbackApiRef = useRef(null);
  if (!externalApi && !fallbackApiRef.current) {
    fallbackApiRef.current = createMockApi({ initialUserId: 1 });
  }
  const api = externalApi || fallbackApiRef.current;

  const initialDeepLink = useMemo(() => readInitialScreenFromLocation(), []);
  const savedSession = useMemo(() => loadSession(), []);

  const [screen, setScreenRaw] = useState(() => {
    if (initialDeepLink) return initialDeepLink;
    if (externalActor) return 'S02';
    if (savedSession?.actorId) return 'S02';
    return 'S01';
  });
  const [returnScreen, setReturnScreen] = useState('S02');
  const [toast, setToast] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [zoomModal, setZoomModal] = useState(null);

  // Core domain collections
  const [users, setUsers] = useState([]);
  const [userQuery, setUserQuery] = useState('');
  const [actor, setActor] = useState(() => {
    if (externalActor && typeof externalActor === 'object') return externalActor;
    return null;
  });
  const [pendingActorId, setPendingActorId] = useState(() => {
    if (externalActor && typeof externalActor === 'object') return externalActor.id;
    if (typeof externalActor === 'number') return externalActor;
    return savedSession?.actorId || 1;
  });

  const [vehicles, setVehicles] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [projects, setProjects] = useState([]);
  const [recentProjectIds, setRecentProjectIds] = useState([1, 4]);
  const [trips, setTrips] = useState([]);
  const [maintenanceAlerts, setMaintenanceAlerts] = useState([]);
  const [expenseCategories, setExpenseCategories] = useState([]);
  const [ratePerKm, setRatePerKm] = useState(190);

  // Vehicle & Personal registration state (S03, S04)
  const [selectedVehicleId, setSelectedVehicleId] = useState(1);
  const [vehicleBusyNotice, setVehicleBusyNotice] = useState(null);
  const [personalForm, setPersonalForm] = useState({ plate: '', model: '' });
  const [personalError, setPersonalError] = useState('');

  // Reservation flow state (S05 ~ S09, S54)
  const [reserveForm, setReserveForm] = useState({
    date: DEFAULT_DATE,
    startTime: '09:00',
    stopTime: '12:00',
    vehicleId: 1,
    destination: '판교',
    projectId: 1,
  });
  const [reserveConflict, setReserveConflict] = useState(null);
  const [myReserveTab, setMyReserveTab] = useState('upcoming');
  const [activeReservationId, setActiveReservationId] = useState(1);
  const [editReserveForm, setEditReserveForm] = useState({
    id: 1,
    date: DEFAULT_DATE,
    startTime: '10:00',
    stopTime: '13:00',
  });
  const [editReserveConflict, setEditReserveConflict] = useState(null);
  const [cancelledReservation, setCancelledReservation] = useState(null);

  // Project picker state (S11, S23, S24)
  const [projectReturnTo, setProjectReturnTo] = useState('S10');
  const [projectQuery, setProjectQuery] = useState('');
  const [projectTab, setProjectTab] = useState('results');
  const [projectResults, setProjectResults] = useState([]);
  const [projectPickerSelectedId, setProjectPickerSelectedId] = useState(1);
  const [projectLoadError, setProjectLoadError] = useState(null);

  // Active Trip Lifecycle (S10, S12~S18, S42~S44, S52, S53, S55, S56)
  const [tripDraft, setTripDraft] = useState(() => createEmptyTripDraft());
  const [ocrPhase, setOcrPhase] = useState('start'); // 'start' | 'end'
  const [ocrFailInfo, setOcrFailInfo] = useState({
    phase: 'start',
    fileName: '출발 사진.jpg',
    reason: '반사 때문에 마지막 숫자를 읽지 못했습니다.',
    manualInput: '',
  });
  const [odoInput, setOdoInput] = useState('25086');
  const [finishOdoInput, setFinishOdoInput] = useState('25214');
  const [finishIssues, setFinishIssues] = useState([]);
  const [duplicateConflict, setDuplicateConflict] = useState(null);
  const [showConflictModal, setShowConflictModal] = useState(false);

  // Fuel & Receipt O-01 (S16, S42, S43, S44)
  const [fuelForm, setFuelForm] = useState({
    liters: '20.0',
    amount: '32000',
    card: 'corporate',
    fileName: '',
    previewUrl: null,
    partialReason: '',
  });

  // Personal Evidence & Expense (S19~S22, S45, S46, S57)
  const [evidenceForm, setEvidenceForm] = useState({
    document: 'EN-2026-1219',
    origin: '본사',
    waypoint: '오창',
    destination: '본사',
  });
  const [bizTripForm, setBizTripForm] = useState({
    account: '여비교통비',
    purpose: '국내출장',
    company: '예시 고객사',
    projectId: 1,
    memo: '현장 설비 점검',
  });
  const [expenseForm, setExpenseForm] = useState({
    toll: '3000',
    parking: '2000',
    daily: '10000',
    holiday: '0',
    other: '0',
  });
  const [allowanceForm, setAllowanceForm] = useState({
    dailyRate: '10000',
    holidayRate: '50000',
    isHolidayWork: false,
  });
  const [historyMonth, setHistoryMonth] = useState('2026-12');
  const [selectedHistoryTripId, setSelectedHistoryTripId] = useState(null);
  const [completedTrip, setCompletedTrip] = useState(null);

  // Guards against stale async uploads and duplicate submissions
  const uploadSeqRef = useRef(0);
  const submitLockRef = useRef(false);
  const toastTimerRef = useRef(null);
  const reserveFormRef = useRef(reserveForm);
  reserveFormRef.current = reserveForm;

  const showToast = useCallback((message) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const go = useCallback(
    (nextScreen, opts = {}) => {
      if (opts.returnTo) setReturnScreen(opts.returnTo);
      setScreenRaw(nextScreen);
      if (typeof window !== 'undefined' && window.location && !opts.silentHash) {
        try {
          if (window.location.hash !== `#${nextScreen}`) {
            window.history.replaceState(null, '', `#${nextScreen}`);
          }
        } catch {
          // ignore in sandboxed iframes
        }
      }
      if (externalNavigate && opts.notifyExternal) {
        externalNavigate(`/m/${nextScreen}`);
      }
    },
    [externalNavigate],
  );

  // Keyboard detection via visualViewport for 360x640 safe layout
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return undefined;
    const vv = window.visualViewport;
    const onResize = () => {
      const shrink = window.innerHeight - vv.height;
      setKeyboardOpen(shrink > 140);
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  // Listen to hash changes for direct screen navigation in tests/review
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onHash = () => {
      const h = (window.location.hash || '').replace(/^#/, '').toUpperCase();
      if (SCREEN_IDS.includes(h)) setScreenRaw(h);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const loadAllData = useCallback(
    async (targetActor = actor) => {
      setLoading(true);
      try {
        if (targetActor?.id && typeof api.setUser === 'function') {
          api.setUser(targetActor.id);
        }
        const [usersData, vehiclesData, reservationsData, tripsData] = await Promise.all([
          api.get('/users').catch(() => []),
          api.get('/vehicles').catch(() => []),
          api.get('/reservations').catch(() => []),
          api.get('/trips').catch(() => []),
        ]);
        const [projectsData, maintData, rateData, categoriesData] = await Promise.all([
          api.get('/projects').catch(() => null),
          api.get('/maintenance').catch(() => []),
          api.get(`/rates/${historyMonth}`).catch(() => ({ rate: 190 })),
          api.get('/expense-categories').catch(() => []),
        ]);

        const safeUsers = Array.isArray(usersData) ? usersData : [];
        const safeVehicles = Array.isArray(vehiclesData) ? vehiclesData : [];
        const safeProjects = Array.isArray(projectsData) ? projectsData : null;
        const safeCategories = Array.isArray(categoriesData) ? categoriesData : [];

        setUsers(safeUsers);
        setVehicles(safeVehicles);
        setReservations(Array.isArray(reservationsData) ? reservationsData : []);
        setTrips(Array.isArray(tripsData) ? tripsData : []);
        setMaintenanceAlerts(Array.isArray(maintData) ? maintData : []);
        setExpenseCategories(safeCategories);
        if (rateData?.rate) setRatePerKm(Number(rateData.rate));

        if (safeCategories.length > 0) {
          const accountNames = safeCategories.map((cat) => cat.account).filter(Boolean);
          const preferred = accountNames.find((a) => a.includes('여비교통비')) || accountNames[0];
          if (preferred) {
            setBizTripForm((prev) =>
              accountNames.includes(prev.account) ? prev : { ...prev, account: preferred }
            );
          }
        }

        const activeCorp = safeVehicles.filter((v) => v.owner == null && v.active !== 0);
        if (activeCorp.length > 0) {
          const firstVehId = activeCorp[0].id;
          setSelectedVehicleId((prev) => (safeVehicles.some((v) => v.id === prev) ? prev : firstVehId));
          setTripDraft((prev) =>
            safeVehicles.some((v) => v.id === prev.vehicleId) ? prev : { ...prev, vehicleId: firstVehId }
          );
          setReserveForm((prev) =>
            activeCorp.some((v) => Number(v.id) === Number(prev.vehicleId))
              ? prev
              : { ...prev, vehicleId: firstVehId }
          );
        }

        if (safeProjects) {
          setProjects(safeProjects);
          setProjectResults(safeProjects);
          setProjectLoadError(null);
          if (safeProjects.length > 0) {
            const firstProjId = safeProjects[0].id;
            setTripDraft((prev) =>
              safeProjects.some((p) => p.id === prev.projectId) ? prev : { ...prev, projectId: firstProjId }
            );
            setReserveForm((prev) =>
              safeProjects.some((p) => p.id === prev.projectId) ? prev : { ...prev, projectId: firstProjId }
            );
            setBizTripForm((prev) =>
              safeProjects.some((p) => p.id === prev.projectId) ? prev : { ...prev, projectId: firstProjId }
            );
            setRecentProjectIds((prev) => {
              const valid = prev.filter((id) => safeProjects.some((p) => p.id === id));
              return valid.length > 0 ? valid : safeProjects.slice(0, 3).map((p) => p.id);
            });
          }
        }

        // Resolve actor object if only ID was provided
        if (!targetActor && Array.isArray(usersData) && usersData.length) {
          const wantedId =
            (typeof externalActor === 'number' && externalActor) ||
            savedSession?.actorId ||
            (initialDeepLink && initialDeepLink !== 'S01' ? 1 : null);
          if (wantedId) {
            const matched = usersData.find((u) => u.id === wantedId) || usersData[0];
            setActor(matched);
            setPendingActorId(matched.id);
          }
        }

        // Recover active running trip if exists!
        if (Array.isArray(tripsData)) {
          const running = tripsData.find((t) => t.state === 'running');
          if (running) {
            const detail = await api.get(`/trips/${running.id}`).catch(() => running);
            const startPhoto = (detail.photos || []).filter((p) => p.kind === 'start').slice(-1)[0] || null;
            const endPhoto = (detail.photos || []).filter((p) => p.kind === 'end').slice(-1)[0] || null;
            const receiptPhoto = (detail.photos || []).filter((p) => p.kind === 'receipt').slice(-1)[0] || null;
            const detailsObj =
              typeof detail.details === 'string'
                ? JSON.parse(detail.details || '{}')
                : detail.details || {};
            setTripDraft((prev) => ({
              ...prev,
              id: detail.id,
              reservationId: detail.reservation ?? null,
              vehicleId: detail.vehicle,
              origin: detail.origin || '본사',
              destination: detail.destination || '판교',
              projectId: detail.project || 1,
              startAt: detail.start || prev.startAt,
              odo1: detail.odo1 ?? prev.odo1,
              startPhoto,
              endPhoto,
              receiptPhoto,
              fuel: detailsObj.liters ? { liters: detailsObj.liters, amount: detailsObj.amount, card: detailsObj.card } : null,
              state: 'running',
            }));
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [actor, api, externalActor, historyMonth, initialDeepLink, savedSession?.actorId],
  );

  useEffect(() => {
    loadAllData(actor);
  }, [actor?.id]);

  // If user jumps directly to a non-S01 screen via hash while users are loaded, auto-select default actor
  useEffect(() => {
    if (screen !== 'S01' && !actor && users.length > 0) {
      const def = users.find((u) => u.id === pendingActorId) || users[0];
      if (def) setActor(def);
    }
  }, [screen, actor, users, pendingActorId]);

  // Derived helpers
  const userById = useCallback((id) => users.find((u) => Number(u.id) === Number(id)) || null, [users]);
  const vehicleById = useCallback((id) => vehicles.find((v) => Number(v.id) === Number(id)) || null, [vehicles]);
  const projectById = useCallback((id) => projects.find((p) => Number(p.id) === Number(id)) || null, [projects]);

  const corporateVehicles = useMemo(() => vehicles.filter((v) => v.owner == null && v.active !== 0), [vehicles]);
  const personalVehicles = useMemo(
    () => vehicles.filter((v) => v.owner != null && (!actor || Number(v.owner) === Number(actor.id)) && v.active !== 0),
    [vehicles, actor],
  );

  const myActiveReservations = useMemo(() => {
    if (!actor) return reservations.filter((r) => !r.cancelled);
    return reservations.filter((r) => !r.cancelled && Number(r.driver) === Number(actor.id));
  }, [reservations, actor]);

  const myTodayReservation = useMemo(() => {
    return myActiveReservations.find((r) => String(r.start || '').startsWith(DEFAULT_DATE)) || myActiveReservations[0] || null;
  }, [myActiveReservations]);

  const runningTrip = useMemo(() => {
    if (tripDraft.id && tripDraft.state === 'running') return tripDraft;
    return trips.find((t) => t.state === 'running') || null;
  }, [tripDraft, trips]);

  const activeVehicle = useMemo(
    () => vehicleById(tripDraft.vehicleId) || corporateVehicles[0] || vehicles[0] || null,
    [tripDraft.vehicleId, vehicleById, corporateVehicles, vehicles],
  );

  const isPersonalTrip = Boolean(activeVehicle?.owner != null);

  const primaryMaintenanceAlert = useMemo(() => {
    if (!maintenanceAlerts.length) {
      return {
        vehicle: 1,
        item: '엔진오일',
        currentOdo: 25214,
        nextThresholdOdo: 26123,
        remainingKm: 909,
        cycleKm: 10000,
        lastServiceDate: '2026. 11. 02.',
        manager: 'P&C 차량관리',
      };
    }
    return maintenanceAlerts[0];
  }, [maintenanceAlerts]);

  // --- Actions ---

  // S01: Select Employee
  const searchUsers = useCallback(
    async (q) => {
      setUserQuery(q);
      try {
        const list = await api.get(`/users?q=${encodeURIComponent(q)}`);
        setUsers(Array.isArray(list) ? list : []);
      } catch {
        // keep existing
      }
    },
    [api],
  );

  const confirmActor = useCallback(async () => {
    const chosen = users.find((u) => Number(u.id) === Number(pendingActorId)) || users[0];
    if (!chosen) {
      showToast('직원을 선택해 주세요.');
      return;
    }
    if (typeof api.setUser === 'function') api.setUser(chosen.id);
    setActor(chosen);
    saveSession({ actorId: chosen.id });
    setTripDraft(createEmptyTripDraft());
    await loadAllData(chosen);
    go('S02');
  }, [api, go, loadAllData, pendingActorId, showToast, users]);

  // Start trip prefilled from today's reservation (S02 / S07 -> S10)
  const startFromReservation = useCallback(
    (reservation) => {
      if (!reservation) {
        go('S03');
        return;
      }
      const lastDone = trips.find((t) => t.state === 'done');
      const v = vehicleById(reservation.vehicle);
      setSelectedVehicleId(reservation.vehicle);
      setTripDraft({
        ...createEmptyTripDraft(),
        reservationId: reservation.id,
        vehicleId: reservation.vehicle,
        origin: lastDone?.destination || '본사',
        destination: reservation.destination || '판교',
        projectId: reservation.project || recentProjectIds[0] || 1,
        startAt: reservation.start || '2026-12-19T09:00:00+09:00',
        odo1: v?.lastOdo ?? 25086,
        state: 'draft',
      });
      go('S10');
    },
    [go, recentProjectIds, trips, vehicleById],
  );

  // S03 -> S10 with selected vehicle
  const proceedWithVehicle = useCallback(
    (vehicleId) => {
      const targetId = vehicleId ?? selectedVehicleId;
      const v = vehicleById(targetId);
      if (!v) {
        showToast('차량을 선택해 주세요.');
        return;
      }
      const matchingRes = myActiveReservations.find((r) => Number(r.vehicle) === Number(v.id)) || null;
      const lastDone = trips.find((t) => t.state === 'done');
      setSelectedVehicleId(v.id);
      setTripDraft({
        ...createEmptyTripDraft(),
        reservationId: matchingRes?.id ?? null,
        vehicleId: v.id,
        origin: lastDone?.destination || '본사',
        destination: matchingRes?.destination || '판교',
        projectId: matchingRes?.project || recentProjectIds[0] || 1,
        startAt: matchingRes?.start || '2026-12-19T09:00:00+09:00',
        odo1: v.lastOdo ?? 25086,
        state: 'draft',
      });
      go('S10');
    },
    [go, myActiveReservations, recentProjectIds, selectedVehicleId, showToast, trips, vehicleById],
  );

  // S04: Register personal vehicle
  const registerPersonalVehicle = useCallback(async () => {
    const plate = personalForm.plate.trim();
    const model = personalForm.model.trim();
    if (!plate || !model) {
      setPersonalError('차량번호와 차종을 모두 입력해 주세요.');
      return;
    }
    setPersonalError('');
    setBusy(true);
    try {
      const res = await api.post('/vehicles', { plate, model, personal: true });
      const updated = await api.get('/vehicles');
      setVehicles(Array.isArray(updated) ? updated : []);
      const newId = res?.id ?? updated?.find((v) => v.plate === plate)?.id;
      setPersonalForm({ plate: '', model: '' });
      if (newId) {
        const lastDone = trips.find((t) => t.state === 'done');
        setSelectedVehicleId(newId);
        setTripDraft({
          ...createEmptyTripDraft(),
          reservationId: null,
          vehicleId: newId,
          origin: lastDone?.destination || '본사',
          destination: '판교',
          projectId: recentProjectIds[0] || 1,
          startAt: '2026-12-19T09:00:00+09:00',
          odo1: 25086,
          state: 'draft',
        });
        showToast('개인차량이 등록되었습니다.');
        go('S10');
      }
    } catch (err) {
      if (err?.status === 409) {
        setPersonalError('이미 등록된 차량번호입니다.');
      } else {
        setPersonalError('차량 등록에 실패했습니다. 입력값을 확인해 주세요.');
      }
    } finally {
      setBusy(false);
    }
  }, [api, go, personalForm, recentProjectIds, showToast, trips]);

  // Auto-refresh reservations whenever entering vehicle/reservation screens so concurrent bookings are always visible
  useEffect(() => {
    if (!['S03', 'S05', 'S06', 'S07', 'S08'].includes(screen)) return;
    let alive = true;
    api
      .get('/reservations')
      .then((latest) => {
        if (alive && Array.isArray(latest)) {
          setReservations(latest);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [api, screen]);

  const evaluateReserveConflict = useCallback(
    (nextForm, list = reservations) => {
      const targetVehicleId = activeCorpVehicleId(corporateVehicles, nextForm.vehicleId);
      const start = toKstIso(nextForm.date, nextForm.startTime);
      const stop = toKstIso(nextForm.date, nextForm.stopTime);
      if (!Date.parse(start) || !Date.parse(stop) || Date.parse(start) >= Date.parse(stop)) {
        return {
          kind: 'invalid_time',
          message: '종료 시간은 시작 시간보다 뒤여야 합니다.',
          alternativeSlot: null,
          alternativeVehicles: [],
        };
      }
      const duration = Math.max(1, Math.round(getDurationHours(start, stop)));
      const preferFromHour = Number(String(nextForm.startTime || '09:00').slice(0, 2)) || 9;

      const driverConflict = findSlotConflict(list, {
        driver: actor?.id,
        start,
        stop,
      });
      if (driverConflict) {
        const bookedCar = vehicleById(driverConflict.vehicle);
        const carText = bookedCar ? ` (${bookedCar.shortModel || bookedCar.model})` : '';
        return {
          kind: 'driver',
          message: `이미 ${formatTimeHHMM(driverConflict.start)}–${formatTimeHHMM(driverConflict.stop)}${carText} 예약이 있습니다. 다른 시간대를 선택해 주세요.`,
          alternativeSlot: suggestAlternativeSlot(list, {
            vehicle: targetVehicleId,
            driver: actor?.id,
            date: nextForm.date,
            durationHours: duration,
            preferFromHour,
          }),
          alternativeVehicles: [],
        };
      }

      const conflict = findSlotConflict(list, {
        vehicle: targetVehicleId,
        start,
        stop,
      });
      if (conflict) {
        const conflictUser = userById(conflict.driver);
        return {
          kind: 'vehicle',
          message: `${formatTimeHHMM(conflict.start)}부터 ${conflictUser?.name || '다른 직원'} 님의 예약과 겹칩니다.`,
          alternativeSlot: suggestAlternativeSlot(list, {
            vehicle: targetVehicleId,
            driver: actor?.id,
            date: nextForm.date,
            durationHours: duration,
            preferFromHour,
          }),
          alternativeVehicles: suggestAlternativeVehicles(corporateVehicles, list, {
            start,
            stop,
            excludeVehicleId: targetVehicleId,
          }),
        };
      }
      return null;
    },
    [actor?.id, corporateVehicles, reservations, userById, vehicleById],
  );

  const updateReserveForm = useCallback(
    (patch) => {
      const prev = reserveFormRef.current;
      const effectiveVehId = activeCorpVehicleId(corporateVehicles, prev.vehicleId);
      const next = { ...prev, vehicleId: effectiveVehId, ...patch };
      if (patch.startTime && !patch.stopTime) {
        const sH = Number(String(patch.startTime).slice(0, 2));
        const eH = Number(String(next.stopTime).slice(0, 2));
        if (Number.isFinite(sH) && Number.isFinite(eH) && sH >= eH) {
          next.stopTime = `${String(Math.min(21, sH + 2)).padStart(2, '0')}:00`;
        }
      }
      reserveFormRef.current = next;
      setReserveForm(next);
      setReserveConflict(evaluateReserveConflict(next, reservations));
      return next;
    },
    [corporateVehicles, evaluateReserveConflict, reservations],
  );

  // S05 -> S06: Check slot and continue reservation
  const continueToReserveConfirm = useCallback(() => {
    const targetVehicleId = activeCorpVehicleId(corporateVehicles, reserveForm.vehicleId);
    if (!targetVehicleId) {
      showToast('예약 가능한 법인차량이 없습니다.');
      return;
    }
    const nextForm =
      Number(reserveForm.vehicleId) === Number(targetVehicleId)
        ? reserveForm
        : { ...reserveForm, vehicleId: targetVehicleId };
    if (nextForm !== reserveForm) {
      setReserveForm(nextForm);
    }
    const conflict = evaluateReserveConflict(nextForm, reservations);
    if (conflict) {
      setReserveConflict(conflict);
      if (conflict.kind === 'invalid_time') {
        showToast(conflict.message);
      } else if (conflict.kind === 'driver') {
        showToast('이미 예약한 시간입니다. 아래 빈 시간을 선택해 주세요.');
      }
      return;
    }
    setReserveConflict(null);
    go('S06');
  }, [corporateVehicles, evaluateReserveConflict, go, reservations, reserveForm, showToast]);

  // S06: Confirm Reservation (POST /reservations)
  const submitReservation = useCallback(async () => {
    if (submitLockRef.current) return;
    const targetVehicleId = activeCorpVehicleId(corporateVehicles, reserveForm.vehicleId);
    if (!targetVehicleId) {
      showToast('예약 가능한 법인차량이 없습니다.');
      return;
    }
    const destination = reserveForm.destination.trim();
    if (!destination) {
      showToast('목적지를 입력해 주세요.');
      return;
    }
    if (!reserveForm.projectId) {
      showToast('프로젝트를 선택해 주세요.');
      return;
    }
    const start = toKstIso(reserveForm.date, reserveForm.startTime);
    const stop = toKstIso(reserveForm.date, reserveForm.stopTime);
    if (Date.parse(start) >= Date.parse(stop)) {
      showToast('예약 시간을 다시 확인해 주세요.');
      return;
    }
    submitLockRef.current = true;
    setBusy(true);
    try {
      const res = await api.post('/reservations', {
        vehicle: Number(targetVehicleId),
        start,
        stop,
        project: Number(reserveForm.projectId),
        destination,
      });
      const latest = await api.get('/reservations');
      setReservations(Array.isArray(latest) ? latest : []);
      setReserveConflict(null);
      if (res?.id) setActiveReservationId(res.id);
      setMyReserveTab('upcoming');
      showToast('예약이 확정되었습니다.');
      go('S07');
    } catch (err) {
      if (err?.status === 409) {
        const latest = await api.get('/reservations').catch(() => reservations);
        const freshList = Array.isArray(latest) ? latest : reservations;
        setReservations(freshList);

        const payload = err?.data || err || {};
        const errCode = err?.code || payload.code || err?.detail;
        const duration = Math.max(1, Math.round(getDurationHours(start, stop)));
        const preferFromHour = Number(String(reserveForm.startTime || '09:00').slice(0, 2)) || 9;
        const serverAltSlot = normalizeAlternativeSlot(
          payload.alternativeSlot || payload.alternatives?.nearestSlot || err?.alternativeSlot,
          reserveForm.date,
        );
        const fallbackAltSlot =
          serverAltSlot ||
          suggestAlternativeSlot(freshList, {
            vehicle: targetVehicleId,
            driver: actor?.id,
            date: reserveForm.date,
            durationHours: duration,
            preferFromHour,
          });

        if (errCode === 'DRIVER_BUSY') {
          const conflictInfo = payload.conflict || err?.conflict || null;
          const timeHint = conflictInfo?.start
            ? `${formatTimeHHMM(conflictInfo.start)}–${formatTimeHHMM(conflictInfo.stop)} `
            : '';
          setReserveConflict({
            kind: 'driver',
            message: `이미 ${timeHint}예약이 있습니다. 입력한 목적지·프로젝트는 유지되니 다른 시간대를 선택해 주세요.`,
            alternativeSlot: fallbackAltSlot,
            alternativeVehicles: [],
          });
          showToast('이미 예약한 시간입니다. 아래 대안 시간을 선택해 주세요.');
        } else {
          const conflictInfo = payload.conflict || err?.conflict || null;
          const conflictName =
            conflictInfo?.driverName ||
            conflictInfo?.driver_name ||
            userById(conflictInfo?.driver)?.name ||
            '다른 직원';
          const conflictStart = conflictInfo?.start
            ? formatTimeHHMM(conflictInfo.start)
            : reserveForm.startTime;
          const serverAltVehicles =
            payload.alternativeVehicles ||
            payload.alternatives?.otherVehicles ||
            err?.alternativeVehicles;
          const fallbackAltVehicles =
            Array.isArray(serverAltVehicles) && serverAltVehicles.length > 0
              ? serverAltVehicles
              : suggestAlternativeVehicles(corporateVehicles, freshList, {
                  start,
                  stop,
                  excludeVehicleId: targetVehicleId,
                });
          setReserveConflict({
            kind: 'vehicle',
            message: `${conflictStart}부터 ${conflictName} 님의 예약과 겹칩니다. 입력한 목적지·프로젝트는 유지됩니다.`,
            alternativeSlot: fallbackAltSlot,
            alternativeVehicles: fallbackAltVehicles,
          });
          showToast('선택한 시간대에 다른 예약이 있습니다. 대안을 선택해 주세요.');
        }
      } else {
        showToast(err?.userMessage || '예약 등록 중 오류가 발생했습니다.');
      }
    } finally {
      setBusy(false);
      submitLockRef.current = false;
    }
  }, [actor?.id, api, corporateVehicles, go, reservations, reserveForm, showToast, userById]);

  // S07 -> S08: Open Reservation Edit
  const openEditReservation = useCallback(
    (reservation) => {
      if (!reservation) return;
      const { date, time: startTime } = splitKstIso(reservation.start);
      const { time: stopTime } = splitKstIso(reservation.stop);
      setActiveReservationId(reservation.id);
      setEditReserveForm({
        id: reservation.id,
        date,
        startTime,
        stopTime,
      });
      setEditReserveConflict(null);
      go('S08');
    },
    [go],
  );

  // S08: Check conflict live or submit change (PUT /reservations/{id})
  const checkEditConflict = useCallback(
    (formVal, list = reservations) => {
      const target = list.find((r) => Number(r.id) === Number(formVal.id));
      if (!target) return null;
      const start = toKstIso(formVal.date, formVal.startTime);
      const stop = toKstIso(formVal.date, formVal.stopTime);
      const dur = Math.max(1, Math.round(getDurationHours(start, stop)));
      const preferFromHour = Number(String(formVal.startTime || '09:00').slice(0, 2)) || 9;

      const driverConflict = findSlotConflict(list, {
        driver: target.driver,
        start,
        stop,
        excludeId: target.id,
      });
      if (driverConflict) {
        return {
          kind: 'driver',
          message: `이미 ${formatTimeHHMM(driverConflict.start)}–${formatTimeHHMM(driverConflict.stop)} 예약이 있습니다. 기존 예약은 유지됩니다.`,
          alternativeSlot: suggestAlternativeSlot(list, {
            vehicle: target.vehicle,
            driver: target.driver,
            date: formVal.date,
            durationHours: dur,
            excludeId: target.id,
            preferFromHour,
            skipStart: target.start,
          }),
        };
      }
      const conflict = findSlotConflict(list, {
        vehicle: target.vehicle,
        start,
        stop,
        excludeId: target.id,
      });
      if (!conflict) return null;
      const conflictUser = userById(conflict.driver);
      return {
        kind: 'vehicle',
        message: `${Number(formatTimeHHMM(conflict.start).slice(0, 2))}시부터 ${conflictUser?.name || '다른 직원'} 님이 예약했습니다. 기존 예약은 유지됩니다.`,
        alternativeSlot: suggestAlternativeSlot(list, {
          vehicle: target.vehicle,
          driver: target.driver,
          date: formVal.date,
          durationHours: dur,
          excludeId: target.id,
          preferFromHour,
          skipStart: target.start,
        }),
      };
    },
    [reservations, userById],
  );

  const updateEditReserveForm = useCallback(
    (patch) => {
      setEditReserveForm((prev) => {
        const next = { ...prev, ...patch };
        setEditReserveConflict(checkEditConflict(next));
        return next;
      });
    },
    [checkEditConflict],
  );

  const submitEditReservation = useCallback(
    async (overrideSlot = null) => {
      const target = reservations.find((r) => Number(r.id) === Number(editReserveForm.id));
      if (!target) return;
      const targetDate = overrideSlot?.date || editReserveForm.date;
      const startTime = overrideSlot ? overrideSlot.startHour : editReserveForm.startTime;
      const stopTime = overrideSlot ? overrideSlot.stopHour : editReserveForm.stopTime;
      const start = toKstIso(targetDate, startTime);
      const stop = toKstIso(targetDate, stopTime);
      if (Date.parse(start) >= Date.parse(stop)) {
        showToast('종료 시간이 시작 시간보다 빨라 변경할 수 없습니다.');
        return;
      }
      setBusy(true);
      try {
        await api.put(`/reservations/${target.id}`, {
          vehicle: target.vehicle,
          start,
          stop,
          project: target.project,
          destination: target.destination || '판교',
        });
        const latest = await api.get('/reservations');
        setReservations(Array.isArray(latest) ? latest : []);
        setEditReserveConflict(null);
        showToast('예약 시간이 변경되었습니다.');
        go('S07');
      } catch (err) {
        if (err?.status === 409) {
          const latest = await api.get('/reservations').catch(() => reservations);
          const freshList = Array.isArray(latest) ? latest : reservations;
          setReservations(freshList);

          const payload = err?.data || err || {};
          const errCode = err?.code || payload.code || err?.detail;
          if (errCode === 'IN_USE') {
            showToast('이미 운행이 시작된 예약은 변경할 수 없습니다.');
            go('S07');
            return;
          }
          const serverAlt = normalizeAlternativeSlot(
            payload.alternativeSlot || payload.alternatives?.nearestSlot || err?.alternativeSlot,
            targetDate,
          );
          const fallbackAlt =
            serverAlt || checkEditConflict({ ...editReserveForm, date: targetDate }, freshList)?.alternativeSlot || null;

          if (errCode === 'DRIVER_BUSY') {
            setEditReserveConflict({
              kind: 'driver',
              message: '이미 예약한 시간과 겹칩니다. 기존 예약은 유지됩니다.',
              alternativeSlot: fallbackAlt,
            });
          } else {
            const conflictInfo = payload.conflict || err?.conflict || null;
            const conflictName =
              conflictInfo?.driverName ||
              conflictInfo?.driver_name ||
              userById(conflictInfo?.driver)?.name ||
              '다른 직원';
            const hr = conflictInfo?.start
              ? Number(formatTimeHHMM(conflictInfo.start).slice(0, 2))
              : Number(String(startTime).slice(0, 2));
            setEditReserveConflict({
              kind: 'vehicle',
              message: `${hr}시부터 ${conflictName} 님이 예약했습니다. 기존 예약은 유지됩니다.`,
              alternativeSlot: fallbackAlt,
            });
          }
        } else {
          showToast(err?.userMessage || '예약 변경에 실패했습니다.');
        }
      } finally {
        setBusy(false);
      }
    },
    [api, checkEditConflict, editReserveForm, go, reservations, showToast, userById],
  );

  // S09 -> S54: Cancel Reservation
  const confirmCancelReservation = useCallback(async () => {
    const target = reservations.find((r) => Number(r.id) === Number(activeReservationId));
    if (!target) {
      go('S07');
      return;
    }
    setBusy(true);
    try {
      await api.remove(`/reservations/${target.id}`);
      const latest = await api.get('/reservations');
      setReservations(Array.isArray(latest) ? latest : []);
      setCancelledReservation(target);
      go('S54');
    } catch (err) {
      if (err?.status === 409) {
        showToast('이미 운행에 연결된 예약은 취소할 수 없습니다.');
      } else {
        showToast('예약 취소에 실패했습니다.');
      }
    } finally {
      setBusy(false);
    }
  }, [activeReservationId, api, go, reservations, showToast]);

  // S11 / S23 / S24: Project Picker
  const openProjectPicker = useCallback(
    async (callerScreen, currentId) => {
      setProjectReturnTo(callerScreen);
      setProjectPickerSelectedId(currentId || 1);
      setProjectTab('results');
      setProjectQuery('');
      setBusy(true);
      try {
        const list = await api.get('/projects');
        setProjects(Array.isArray(list) ? list : []);
        setProjectResults(Array.isArray(list) ? list : []);
        setProjectLoadError(null);
        go('S11');
      } catch {
        setProjectLoadError('프로젝트 목록을 불러오지 못했습니다.');
        go('S24');
      } finally {
        setBusy(false);
      }
    },
    [api, go],
  );

  const searchProjects = useCallback(
    async (q) => {
      setProjectQuery(q);
      try {
        const list = await api.get(`/projects?q=${encodeURIComponent(q)}`);
        const arr = Array.isArray(list) ? list : [];
        setProjectResults(arr);
        setProjectLoadError(null);
        if (q.trim() && arr.length === 0) {
          go('S23');
        } else if (screen === 'S23' || screen === 'S24') {
          go('S11');
        }
      } catch {
        setProjectLoadError('프로젝트 목록을 불러오지 못했습니다.');
        go('S24');
      }
    },
    [api, go, screen],
  );

  const retryLoadProjects = useCallback(async () => {
    setBusy(true);
    try {
      const list = await api.get(`/projects?q=${encodeURIComponent(projectQuery)}`);
      const arr = Array.isArray(list) ? list : [];
      setProjects(arr);
      setProjectResults(arr);
      setProjectLoadError(null);
      go(arr.length === 0 && projectQuery.trim() ? 'S23' : 'S11');
    } catch {
      setProjectLoadError('프로젝트 목록을 불러오지 못했습니다.');
      showToast('프로젝트 조회에 실패했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }, [api, go, projectQuery, showToast]);

  const applySelectedProject = useCallback(
    (explicitId = null) => {
      const id = explicitId ?? projectPickerSelectedId;
      if (id) {
        setRecentProjectIds((prev) => [id, ...prev.filter((x) => x !== id)].slice(0, 5));
        if (projectReturnTo === 'S06') {
          setReserveForm((prev) => ({ ...prev, projectId: id }));
        } else if (projectReturnTo === 'S20') {
          setBizTripForm((prev) => ({ ...prev, projectId: id }));
        } else {
          setTripDraft((prev) => ({ ...prev, projectId: id }));
        }
      }
      go(projectReturnTo || 'S10');
    },
    [go, projectPickerSelectedId, projectReturnTo],
  );

  // S10 -> S12: Create/Preserve Trip Draft (POST /trips)
  const submitTripDraft = useCallback(async () => {
    const origin = tripDraft.origin.trim();
    const destination = tripDraft.destination.trim();
    if (!origin || !destination || !tripDraft.projectId) {
      showToast('출발지, 목적지, 프로젝트를 모두 입력해 주세요.');
      return;
    }
    setBusy(true);
    try {
      let draftId = tripDraft.id;
      if (!draftId || tripDraft.state !== 'draft') {
        const created = await api.post('/trips', {
          vehicle: Number(tripDraft.vehicleId),
          project: Number(tripDraft.projectId),
          origin,
          destination,
          reservation: tripDraft.reservationId ?? null,
        });
        draftId = created?.id;
      }
      setTripDraft((prev) => ({ ...prev, id: draftId, origin, destination, state: 'draft' }));
      go('S12');
    } catch {
      showToast('운행 기본 정보 저장에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }, [api, go, showToast, tripDraft]);

  // S12 / S56: Upload dashboard photo -> S53 immediately -> S13 / S14 / S17
  const uploadOdometerPhoto = useCallback(
    async (kind, file) => {
      if (!file) return;
      if (file.size && file.size > 8388608) {
        showToast('사진 용량은 8MB 이하만 업로드할 수 있습니다.');
        return;
      }
      let tripId = tripDraft.id;
      if (!tripId) {
        try {
          const created = await api.post('/trips', {
            vehicle: Number(tripDraft.vehicleId || 1),
            project: Number(tripDraft.projectId || 1),
            origin: tripDraft.origin || '본사',
            destination: tripDraft.destination || '판교',
            reservation: tripDraft.reservationId ?? null,
          });
          tripId = created?.id;
          setTripDraft((prev) => ({ ...prev, id: tripId }));
        } catch {
          showToast('운행 초안을 생성하지 못했습니다.');
          return;
        }
      }

      const seq = ++uploadSeqRef.current;
      const localPreview =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && file instanceof Blob
          ? URL.createObjectURL(file)
          : null;

      setOcrPhase(kind);
      if (kind === 'start') {
        setTripDraft((prev) => ({
          ...prev,
          startPhoto: { fileName: file.name || '출발 사진.jpg', previewUrl: localPreview, analyzing: true },
        }));
      } else {
        setTripDraft((prev) => ({
          ...prev,
          endPhoto: { fileName: file.name || '도착 사진.jpg', previewUrl: localPreview, analyzing: true },
        }));
      }
      go('S53');

      try {
        const res = await api.upload(tripId, kind, file);
        // Ignore stale response if user retaked or switched to manual entry!
        if (uploadSeqRef.current !== seq) return;

        const LOW_CONF_THRESHOLD = 0.8;
        const isLowConfidence =
          Boolean(res?.low_confidence) ||
          (res?.first_odo != null && typeof res?.confidence === 'number' && res.confidence < LOW_CONF_THRESHOLD);
        const needsReview = res?.first_odo == null || isLowConfidence || Boolean(res?.needs_manual_or_retake);
        const confPct = typeof res?.confidence === 'number' ? Math.round(res.confidence * 100) : null;

        const photoMeta = {
          ...res,
          low_confidence: isLowConfidence,
          manualConfirmed: false,
          fileName: res?.fileName || file.name || (kind === 'start' ? '출발 사진.jpg' : '도착 사진.jpg'),
          previewUrl: res?.previewUrl || localPreview,
        };

        if (kind === 'start') {
          setTripDraft((prev) => ({
            ...prev,
            startPhoto: photoMeta,
          }));
          if (needsReview) {
            setOcrFailInfo({
              phase: 'start',
              fileName: photoMeta.fileName,
              firstOdo: res?.first_odo ?? null,
              confidence: res?.confidence ?? null,
              lowConfidence: isLowConfidence,
              reason: isLowConfidence
                ? `AI 인식 신뢰도가 낮습니다${confPct != null ? ` (${confPct}%)` : ''}. 재촬영하거나 누적거리를 직접 입력해 주세요.`
                : res?.reason && res.reason !== 'MANUAL_REQUIRED'
                  ? res.reason
                  : '반사 때문에 마지막 숫자를 읽지 못했습니다.',
              manualInput: '',
            });
            go('S14');
          } else {
            setOdoInput(String(res.first_odo));
            setTripDraft((prev) => ({ ...prev, odo1: res.first_odo }));
            go('S13');
          }
        } else {
          setTripDraft((prev) => ({
            ...prev,
            endPhoto: photoMeta,
            acknowledged: false,
          }));
          if (needsReview) {
            setOcrFailInfo({
              phase: 'end',
              fileName: photoMeta.fileName,
              firstOdo: res?.first_odo ?? null,
              confidence: res?.confidence ?? null,
              lowConfidence: isLowConfidence,
              reason: isLowConfidence
                ? `AI 인식 신뢰도가 낮습니다${confPct != null ? ` (${confPct}%)` : ''}. 재촬영하거나 누적거리를 직접 입력해 주세요.`
                : res?.reason && res.reason !== 'MANUAL_REQUIRED'
                  ? res.reason
                  : '반사 때문에 마지막 숫자를 읽지 못했습니다.',
              manualInput: '',
            });
            go('S14');
          } else {
            setFinishOdoInput(String(res.first_odo));
            setTripDraft((prev) => ({ ...prev, odo2: res.first_odo }));
            go('S17');
          }
        }
      } catch (err) {
        if (uploadSeqRef.current !== seq) return;
        const msg =
          err?.status === 413
            ? '파일 크기가 8MB를 초과했습니다.'
            : '계기판 분석에 실패했습니다. 직접 입력하거나 다시 촬영해 주세요.';
        setOcrFailInfo({
          phase: kind,
          fileName: file.name || (kind === 'start' ? '출발 사진.jpg' : '도착 사진.jpg'),
          reason: msg,
          manualInput: '',
        });
        go('S14');
      }
    },
    [api, go, showToast, tripDraft],
  );

  // S53 -> S14: Switch to manual entry while OCR is running (invalidates pending OCR response!)
  const switchToManualFromAnalyzing = useCallback(() => {
    uploadSeqRef.current += 1;
    const photo = ocrPhase === 'start' ? tripDraft.startPhoto : tripDraft.endPhoto;
    setOcrFailInfo({
      phase: ocrPhase,
      fileName: photo?.fileName || (ocrPhase === 'start' ? '출발 사진.jpg' : '도착 사진.jpg'),
      reason: '직접 입력으로 전환했습니다. 계기판 누적거리를 입력해 주세요.',
      manualInput: '',
    });
    go('S14');
  }, [go, ocrPhase, tripDraft.endPhoto, tripDraft.startPhoto]);

  // S14: Confirm manually entered ODO (never saves null as 0 km!)
  const confirmManualOdo = useCallback(() => {
    const parsed = parseNonNegativeInt(ocrFailInfo.manualInput);
    if (parsed === null) {
      showToast('누적 주행거리(숫자)를 입력해 주세요.');
      return;
    }
    if (ocrFailInfo.phase === 'start') {
      setOdoInput(String(parsed));
      setTripDraft((prev) => ({
        ...prev,
        odo1: parsed,
        startPhoto: {
          ...(prev.startPhoto || {}),
          fileName: ocrFailInfo.fileName,
          first_odo: prev.startPhoto?.first_odo ?? ocrFailInfo.firstOdo ?? null,
          manualConfirmed: true,
        },
      }));
      go('S13');
    } else {
      setFinishOdoInput(String(parsed));
      setTripDraft((prev) => ({
        ...prev,
        odo2: parsed,
        endPhoto: {
          ...(prev.endPhoto || {}),
          fileName: ocrFailInfo.fileName,
          first_odo: prev.endPhoto?.first_odo ?? ocrFailInfo.firstOdo ?? null,
          manualConfirmed: true,
        },
      }));
      go('S17');
    }
  }, [go, ocrFailInfo, showToast]);

  // S13 -> S15: Confirm departure & start trip (POST /trips/{id}/start)
  const confirmStartTrip = useCallback(async () => {
    if (submitLockRef.current) return;
    if (tripDraft.startPhoto?.low_confidence && !tripDraft.startPhoto?.manualConfirmed) {
      showToast('신뢰도가 낮습니다. 재촬영하거나 누적거리를 직접 입력해 주세요.');
      go('S14');
      return;
    }
    const odo = parseNonNegativeInt(odoInput);
    if (odo === null) {
      showToast('유효한 출발 누적거리를 입력해 주세요.');
      return;
    }
    submitLockRef.current = true;
    setBusy(true);
    try {
      let tripId = tripDraft.id;
      if (!tripId) {
        const created = await api.post('/trips', {
          vehicle: Number(tripDraft.vehicleId || 1),
          project: Number(tripDraft.projectId || 1),
          origin: tripDraft.origin || '본사',
          destination: tripDraft.destination || '판교',
          reservation: tripDraft.reservationId ?? null,
        });
        tripId = created?.id;
      }
      // Ensure a start photo record exists on mock/real backend if user navigated directly
      if (!tripDraft.startPhoto?.id) {
        const demoBlob = new Blob(['demo-start-dashboard'], { type: 'image/jpeg' });
        const photo = await api.upload(tripId, 'start', demoBlob).catch(() => null);
        if (photo) {
          setTripDraft((prev) => ({ ...prev, startPhoto: { ...photo, ...(prev.startPhoto || {}), id: photo.id } }));
        }
      }
      const started = await api.post(`/trips/${tripId}/start`, {
        at: tripDraft.startAt,
        odo,
        acknowledge: false,
        manualConfirmed: Boolean(tripDraft.startPhoto?.manualConfirmed),
      });
      setTripDraft((prev) => ({
        ...prev,
        id: started?.id ?? tripId,
        odo1: odo,
        state: 'running',
      }));
      saveSession({ activeTripId: started?.id ?? tripId });
      const latestTrips = await api.get('/trips').catch(() => null);
      if (Array.isArray(latestTrips)) setTrips(latestTrips);
      showToast('운행이 시작되었습니다.');
      go('S15');
    } catch (err) {
      if (err?.status === 422 && err?.detail === 'LOW_CONFIDENCE_ACK_REQUIRED') {
        showToast('AI 신뢰도가 낮습니다. 재촬영하거나 누적거리를 직접 입력해 주세요.');
        go('S14');
      } else {
        showToast('운행 시작 처리에 실패했습니다.');
      }
    } finally {
      setBusy(false);
      submitLockRef.current = false;
    }
  }, [api, go, odoInput, showToast, tripDraft]);

  // S15: Update destination in-flight (PATCH /trips/{id}/details with graceful fallback)
  const updateRunningDestination = useCallback(
    async (newDest) => {
      setTripDraft((prev) => ({ ...prev, destination: newDest }));
      if (tripDraft.id && newDest.trim()) {
        await api.patch(`/trips/${tripDraft.id}/details`, { destination: newDest.trim() }).catch(() => null);
      }
    },
    [api, tripDraft.id],
  );

  // S16 / S42: Attach or OCR fuel receipt
  const uploadFuelReceipt = useCallback(
    async (file, autoExtract = false) => {
      if (!file) return;
      if (file.size && file.size > 8388608) {
        showToast('영수증 사진은 8MB 이하만 업로드할 수 있습니다.');
        return;
      }
      const localUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && file instanceof Blob
          ? URL.createObjectURL(file)
          : null;

      setBusy(true);
      try {
        let res = null;
        if (tripDraft.id) {
          res = await api.upload(tripDraft.id, 'receipt', file).catch(() => null);
        }
        const fileName = res?.fileName || file.name || '주유영수증.jpg';
        const previewUrl = res?.previewUrl || localUrl;
        setTripDraft((prev) => ({ ...prev, receiptPhoto: { ...(res || {}), fileName, previewUrl } }));

        if (autoExtract) {
          const parsed = res?.receipt || {
            liters: fileName.toLowerCase().includes('partial') || fileName.toLowerCase().includes('fail') ? null : 20.0,
            amount: 32000,
            card: 'corporate',
            partial: fileName.toLowerCase().includes('partial') || fileName.toLowerCase().includes('fail'),
          };
          setFuelForm({
            liters: parsed.liters != null ? Number(parsed.liters).toFixed(2) : '',
            amount: parsed.amount != null ? String(parsed.amount) : '',
            card: parsed.card || 'corporate',
            fileName,
            previewUrl,
            partialReason: parsed.partial
              ? res?.reason || '주유량을 읽지 못했습니다. 금액은 유지됩니다.'
              : '',
          });
          go(parsed.partial || parsed.liters == null || parsed.amount == null ? 'S44' : 'S43');
        } else {
          setFuelForm((prev) => ({ ...prev, fileName, previewUrl }));
          showToast('영수증이 첨부되었습니다.');
        }
      } finally {
        setBusy(false);
      }
    },
    [api, go, showToast, tripDraft.id],
  );

  // S16 / S43 / S44: Save Fuel (PUT /trips/{id}/fuel)
  const saveFuelInfo = useCallback(async () => {
    if (submitLockRef.current) return;
    const liters = parsePositiveDecimal(fuelForm.liters);
    const amount = parseNonNegativeInt(fuelForm.amount);
    if (liters === null) {
      showToast('주유량(L)을 0보다 큰 숫자로 입력해 주세요.');
      return;
    }
    if (amount === null) {
      showToast('주유 금액(원)을 입력해 주세요.');
      return;
    }
    submitLockRef.current = true;
    setBusy(true);
    try {
      if (tripDraft.id) {
        await api.put(`/trips/${tripDraft.id}/fuel`, {
          liters,
          amount,
          card: fuelForm.card,
        });
      }
      setTripDraft((prev) => ({
        ...prev,
        fuel: { liters, amount, card: fuelForm.card },
      }));
      showToast('주유 내역이 저장되었습니다.');
      go('S15');
    } catch {
      showToast('주유 내역 저장에 실패했습니다.');
    } finally {
      setBusy(false);
      submitLockRef.current = false;
    }
  }, [api, fuelForm, go, showToast, tripDraft.id]);

  // S17: Finish Trip (POST /trips/{id}/finish) -> S18 / S55 / S52 / S19
  const submitFinishTrip = useCallback(async () => {
    if (submitLockRef.current) return;
    const odo2 = parseNonNegativeInt(finishOdoInput);
    const samePhoto =
      Boolean(tripDraft.startPhoto?.sha && tripDraft.endPhoto?.sha && tripDraft.startPhoto.sha === tripDraft.endPhoto.sha);
    const validation = validateFinishReading({
      startAt: tripDraft.startAt,
      stopAt: tripDraft.stopAt,
      odo1: tripDraft.odo1,
      odo2,
      samePhoto,
      acknowledged: tripDraft.acknowledged,
    });

    if (validation.blocking) {
      setFinishIssues(validation.issues);
      setTripDraft((prev) => ({ ...prev, odo2: odo2 ?? prev.odo2 }));
      go('S18');
      return;
    }
    if (tripDraft.endPhoto?.low_confidence && !tripDraft.endPhoto?.manualConfirmed) {
      showToast('신뢰도가 낮습니다. 재촬영하거나 누적거리를 직접 입력해 주세요.');
      go('S14');
      return;
    }
    if (validation.needsAck) {
      showToast('0 km 운행 또는 동일 사진 여부를 확인 체크해 주세요.');
      return;
    }

    submitLockRef.current = true;
    setBusy(true);
    try {
      let tripId = tripDraft.id;
      if (tripId && tripDraft.state !== 'done') {
        if (!tripDraft.endPhoto?.id) {
          const demoBlob = new Blob(['demo-end-dashboard'], { type: 'image/jpeg' });
          await api.upload(tripId, 'end', demoBlob).catch(() => null);
        }
        const finished = await api.post(`/trips/${tripId}/finish`, {
          at: tripDraft.stopAt,
          odo: odo2,
          acknowledge: Boolean(tripDraft.acknowledged),
          manualConfirmed: Boolean(tripDraft.endPhoto?.manualConfirmed),
          issueReport: String(tripDraft.issueReport || '').trim(),
        });
        setCompletedTrip(finished);
      }
      const km = odo2 - tripDraft.odo1;
      setTripDraft((prev) => ({ ...prev, odo2, km, state: 'done' }));
      saveSession({ activeTripId: null });
      const latestTrips = await api.get('/trips').catch(() => null);
      if (Array.isArray(latestTrips)) setTrips(latestTrips);

      if (isPersonalTrip) {
        setEvidenceForm({
          document: `EN-${splitKstIso(tripDraft.startAt).date.replaceAll('-', '')}`,
          origin: tripDraft.origin || '본사',
          waypoint: '',
          destination: tripDraft.destination || '판교',
        });
        setBizTripForm((prev) => ({
          ...prev,
          projectId: tripDraft.projectId || prev.projectId,
        }));
        const monthKey = splitKstIso(tripDraft.startAt).month;
        const rateRes = await api.get(`/rates/${monthKey}`).catch(() => ({ rate: 190 }));
        if (rateRes?.rate) setRatePerKm(Number(rateRes.rate));
        go('S19');
      } else {
        go('S52');
      }
    } catch (err) {
      if (err?.status === 422 && err?.detail === 'LOW_CONFIDENCE_ACK_REQUIRED') {
        showToast('AI 신뢰도가 낮습니다. 재촬영하거나 누적거리를 직접 입력해 주세요.');
        go('S14');
      } else if (err?.status === 422 && err?.detail === 'REVERSED') {
        setFinishIssues(validation.issues.length ? validation.issues : [{ code: 'ODO_REVERSED', message: '출발·도착 시간 또는 누적거리를 다시 확인해 주세요.' }]);
        go('S18');
      } else if (err?.status === 422 && err?.detail === 'ACK_REQUIRED') {
        showToast('0 km 또는 동일 사진 확인 체크 후 다시 완료해 주세요.');
      } else if (err?.status === 409 && err?.detail === 'DUPLICATE_TRIP') {
        setDuplicateConflict(
          err.conflictTrip || {
            vehicle: tripDraft.vehicleId,
            driver: actor?.id || 1,
            start: tripDraft.startAt,
            stop: tripDraft.stopAt,
            km: odo2 - tripDraft.odo1,
            origin: tripDraft.origin,
            destination: tripDraft.destination,
          },
        );
        go('S55');
      } else {
        showToast('운행 완료 처리에 실패했습니다.');
      }
    } finally {
      setBusy(false);
      submitLockRef.current = false;
    }
  }, [actor?.id, api, finishOdoInput, go, isPersonalTrip, showToast, tripDraft]);

  // S18 -> S17: Validate fixed arrival time / ODO
  const recheckFixedFinish = useCallback(() => {
    const odo2 = parseNonNegativeInt(finishOdoInput);
    const check = validateFinishReading({
      startAt: tripDraft.startAt,
      stopAt: tripDraft.stopAt,
      odo1: tripDraft.odo1,
      odo2,
      acknowledged: true,
    });
    if (check.blocking) {
      setFinishIssues(check.issues);
      showToast('아직 시간 또는 누적거리 오류가 남아 있습니다.');
      return;
    }
    setFinishIssues([]);
    setTripDraft((prev) => ({ ...prev, odo2 }));
    go('S17');
  }, [finishOdoInput, go, showToast, tripDraft.odo1, tripDraft.startAt, tripDraft.stopAt]);

  // S19: Replace arrival evidence photo (candidate POST /trips/{id}/evidence-replacement)
  const replaceArrivalEvidencePhoto = useCallback(
    async (file) => {
      if (!file) return;
      const localUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && file instanceof Blob
          ? URL.createObjectURL(file)
          : null;
      setBusy(true);
      try {
        let res = null;
        if (tripDraft.id) {
          const data = new FormData();
          data.append('file', file);
          res = await api
            .call('POST', `/trips/${tripDraft.id}/evidence-replacement`, data)
            .catch(() => api.upload(tripDraft.id, 'end', file).catch(() => null));
        }
        setTripDraft((prev) => ({
          ...prev,
          endPhoto: {
            ...(prev.endPhoto || {}),
            ...(res || {}),
            fileName: res?.fileName || file.name,
            previewUrl: res?.previewUrl || localUrl,
          },
        }));
        showToast('도착 증빙 사진이 교체되었습니다.');
      } finally {
        setBusy(false);
      }
    },
    [api, showToast, tripDraft.id],
  );

  // S21 / S46: Submit Personal Vehicle Expense (POST /trips/{id}/expenses) -> S22
  const submitPersonalExpense = useCallback(
    async (overrideAllowance = null) => {
      if (submitLockRef.current || tripDraft.expenseSubmitted) {
        go('S22');
        return;
      }
      if (!evidenceForm.document.trim()) {
        showToast('업무 문서번호를 입력해 주세요.');
        go('S19');
        return;
      }
      if (!bizTripForm.company.trim() || !bizTripForm.memo.trim()) {
        showToast('업체명과 적요를 입력해 주세요.');
        go('S20');
        return;
      }
      const toll = parseNonNegativeInt(expenseForm.toll) ?? 0;
      const parking = parseNonNegativeInt(expenseForm.parking) ?? 0;
      const daily =
        overrideAllowance != null ? overrideAllowance.daily : parseNonNegativeInt(expenseForm.daily) ?? 0;
      const holiday =
        overrideAllowance != null ? overrideAllowance.holiday : parseNonNegativeInt(expenseForm.holiday) ?? 0;
      const other = parseNonNegativeInt(expenseForm.other) ?? 0;

      submitLockRef.current = true;
      setBusy(true);
      try {
        if (tripDraft.id) {
          await api.post(`/trips/${tripDraft.id}/expenses`, {
            document: evidenceForm.document.trim(),
            waypoint: evidenceForm.waypoint.trim() || null,
            account: bizTripForm.account.trim() || '여비교통비',
            purpose: bizTripForm.purpose.trim() || '국내출장',
            company: bizTripForm.company.trim(),
            memo: bizTripForm.memo.trim(),
            toll,
            parking,
            daily,
            holiday,
            other,
          });
        }
        setExpenseForm((prev) => ({
          ...prev,
          daily: String(daily),
          holiday: String(holiday),
        }));
        setTripDraft((prev) => ({ ...prev, expenseSubmitted: true }));
        const latestTrips = await api.get('/trips').catch(() => null);
        if (Array.isArray(latestTrips)) {
          setTrips(latestTrips);
          if (tripDraft.id) setSelectedHistoryTripId(tripDraft.id);
        }
        setHistoryMonth(splitKstIso(tripDraft.startAt).month);
        showToast('개인차량 경비가 저장되었습니다.');
        go('S22');
      } catch (err) {
        if (err?.status === 409) {
          setTripDraft((prev) => ({ ...prev, expenseSubmitted: true }));
          showToast('이미 제출된 경비 정산입니다.');
          go('S22');
        } else {
          showToast('경비 저장 중 오류가 발생했습니다.');
        }
      } finally {
        setBusy(false);
        submitLockRef.current = false;
      }
    },
    [api, bizTripForm, evidenceForm, expenseForm, go, showToast, tripDraft],
  );

  // Open History (S22 or S57 if empty for month)
  const openHistory = useCallback(
    async (month = historyMonth) => {
      setHistoryMonth(month);
      setBusy(true);
      try {
        const list = await api.get(`/trips?month=${encodeURIComponent(month)}`).catch(() => []);
        const arr = Array.isArray(list) ? list : [];
        const doneTrips = arr.filter((t) => t.state === 'done');
        if (doneTrips.length === 0) {
          go('S57');
        } else {
          setSelectedHistoryTripId(doneTrips[0].id);
          go('S22');
        }
      } finally {
        setBusy(false);
      }
    },
    [api, go, historyMonth],
  );

  // Active Bottom Tab mapping
  const activeTab = useMemo(() => {
    if (['S01', 'S02', 'S47'].includes(screen)) return 'home';
    if (['S05', 'S06', 'S07', 'S08', 'S09', 'S54'].includes(screen)) return 'reserve';
    if (['S19', 'S20', 'S21', 'S22', 'S45', 'S46', 'S57'].includes(screen)) return 'history';
    return 'trip';
  }, [screen]);

  const handleTabChange = useCallback(
    (tab) => {
      if (!actor && tab !== 'home') {
        showToast('먼저 직원을 선택해 주세요.');
        go('S01');
        return;
      }
      if (tab === 'home') go(actor ? 'S02' : 'S01');
      else if (tab === 'reserve') go('S05');
      else if (tab === 'trip') {
        if (runningTrip) go('S15');
        else go('S03');
      } else if (tab === 'history') {
        openHistory(historyMonth);
      }
    },
    [actor, go, historyMonth, openHistory, runningTrip, showToast],
  );

  const personalExpenseSummary = useMemo(() => {
    const km = Math.max(0, (tripDraft.odo2 ?? 25214) - (tripDraft.odo1 ?? 25086));
    return computePersonalExpense({
      km,
      rate: ratePerKm,
      toll: parseNonNegativeInt(expenseForm.toll) ?? 0,
      parking: parseNonNegativeInt(expenseForm.parking) ?? 0,
      daily: parseNonNegativeInt(expenseForm.daily) ?? 0,
      holiday: parseNonNegativeInt(expenseForm.holiday) ?? 0,
      other: parseNonNegativeInt(expenseForm.other) ?? 0,
    });
  }, [expenseForm, ratePerKm, tripDraft.odo1, tripDraft.odo2]);

  const allowancePreview = useMemo(() => {
    return computeAllowance({
      dailyRate: parseNonNegativeInt(allowanceForm.dailyRate) ?? 10000,
      holidayRate: parseNonNegativeInt(allowanceForm.holidayRate) ?? 50000,
      isHolidayWork: allowanceForm.isHolidayWork,
    });
  }, [allowanceForm]);

  const allowanceReplacedSummary = useMemo(() => {
    const km = Math.max(0, (tripDraft.odo2 ?? 25214) - (tripDraft.odo1 ?? 25086));
    return computePersonalExpense({
      km,
      rate: ratePerKm,
      toll: parseNonNegativeInt(expenseForm.toll) ?? 0,
      parking: parseNonNegativeInt(expenseForm.parking) ?? 0,
      daily: allowancePreview.daily,
      holiday: allowancePreview.holiday,
      other: parseNonNegativeInt(expenseForm.other) ?? 0,
    });
  }, [allowancePreview, expenseForm, ratePerKm, tripDraft.odo1, tripDraft.odo2]);

  return {
    api,
    screen,
    go,
    returnScreen,
    activeTab,
    handleTabChange,
    toast,
    showToast,
    loading,
    busy,
    keyboardOpen,
    zoomModal,
    setZoomModal,

    // Domain state
    users,
    userQuery,
    searchUsers,
    actor,
    pendingActorId,
    setPendingActorId,
    confirmActor,

    vehicles,
    corporateVehicles,
    personalVehicles,
    selectedVehicleId,
    setSelectedVehicleId,
    personalForm,
    setPersonalForm,
    personalError,
    registerPersonalVehicle,
    proceedWithVehicle,

    reservations,
    myActiveReservations,
    myTodayReservation,
    reserveForm,
    setReserveForm,
    reserveConflict,
    setReserveConflict,
    continueToReserveConfirm,
    submitReservation,
    myReserveTab,
    setMyReserveTab,
    activeReservationId,
    setActiveReservationId,
    openEditReservation,
    editReserveForm,
    updateEditReserveForm,
    editReserveConflict,
    submitEditReservation,
    confirmCancelReservation,
    cancelledReservation,
    startFromReservation,
    evaluateReserveConflict,
    updateReserveForm,
    vehicleBusyNotice,
    setVehicleBusyNotice,

    projects,
    recentProjectIds,
    projectQuery,
    projectTab,
    setProjectTab,
    projectResults,
    projectPickerSelectedId,
    setProjectPickerSelectedId,
    projectLoadError,
    projectReturnTo,
    openProjectPicker,
    searchProjects,
    retryLoadProjects,
    applySelectedProject,

    trips,
    runningTrip,
    tripDraft,
    setTripDraft,
    activeVehicle,
    isPersonalTrip,
    submitTripDraft,
    uploadOdometerPhoto,
    ocrPhase,
    switchToManualFromAnalyzing,
    ocrFailInfo,
    setOcrFailInfo,
    confirmManualOdo,
    odoInput,
    setOdoInput,
    confirmStartTrip,
    updateRunningDestination,

    fuelForm,
    setFuelForm,
    uploadFuelReceipt,
    saveFuelInfo,

    finishOdoInput,
    setFinishOdoInput,
    finishIssues,
    submitFinishTrip,
    recheckFixedFinish,
    duplicateConflict,
    showConflictModal,
    setShowConflictModal,
    completedTrip,

    evidenceForm,
    setEvidenceForm,
    replaceArrivalEvidencePhoto,
    expenseCategories,
    bizTripForm,
    setBizTripForm,
    expenseForm,
    setExpenseForm,
    ratePerKm,
    personalExpenseSummary,
    allowanceForm,
    setAllowanceForm,
    allowancePreview,
    allowanceReplacedSummary,
    submitPersonalExpense,

    historyMonth,
    setHistoryMonth,
    selectedHistoryTripId,
    setSelectedHistoryTripId,
    openHistory,

    maintenanceAlerts,
    primaryMaintenanceAlert,

    userById,
    vehicleById,
    projectById,
  };
}
