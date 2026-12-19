import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createMockApi } from '../mock/mockAdapter.js';
import {
  buildVehicleAvailabilityList,
  classifyHomeState,
  computeAllowance,
  computePersonalExpense,
  currentMonthKst,
  defaultReserveWindowKst,
  extractExifCapturedTime,
  findSlotConflict,
  formatTimeHHMM,
  getDurationHours,
  normalizeAlternativeSlot,
  nowKstIso,
  parseNonNegativeInt,
  parsePositiveDecimal,
  resizeImageForAi,
  resolveDefaultOrigin,
  splitKstIso,
  suggestAlternativeSlot,
  suggestAlternativeVehicles,
  todayKst,
  toKstIso,
  validateFinishReading,
} from '../utils/format.js';

export const SCREEN_IDS = [
  'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10',
  'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20',
  'S21', 'S22', 'S23', 'S24', 'S42', 'S43', 'S44', 'S45', 'S46', 'S47',
  'S52', 'S53', 'S54', 'S55', 'S56', 'S57',
];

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

function createEmptyTripDraft(overrides = {}) {
  const now = nowKstIso();
  return {
    id: null,
    reservationId: null,
    vehicleId: null,
    origin: '사무실',
    destination: '',
    routeStart: null,
    routeEnd: null,
    projectId: null,
    startAt: now,
    stopAt: now,
    odo1: null,
    odo2: null,
    startPhoto: null,
    endPhoto: null,
    receiptPhoto: null,
    fuel: null, // { liters, amount, card }
    issueReport: '',
    acknowledged: false,
    expenseSubmitted: false,
    state: 'draft',
    ...overrides,
  };
}

function createEmptyFuelForm() {
  return {
    liters: '',
    amount: '',
    card: 'corporate',
    fileName: '',
    previewUrl: null,
    partialReason: '',
  };
}

function normalizeMaintenanceAlerts(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.alerts) ? raw.alerts : [];
  return list
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const currentOdo = item.currentOdo ?? item.current_odo;
      const nextThresholdOdo = item.nextThresholdOdo ?? item.next_due_odo;
      const remainingKm = item.remainingKm ?? item.remaining_km;
      if (remainingKm == null && nextThresholdOdo == null && currentOdo == null) return null;
      return {
        vehicle: Number(item.vehicle ?? item.vehicle_id),
        item: item.item || item.item_label || item.item_type || '소모품',
        currentOdo: Number(currentOdo ?? 0),
        nextThresholdOdo: Number(nextThresholdOdo ?? 0),
        remainingKm: Number(remainingKm ?? 0),
        cycleKm: Number(item.cycleKm ?? item.interval_km ?? 10000),
        lastServiceDate: item.lastServiceDate || item.last_service_date || null,
        manager: item.manager || 'P&C 차량관리',
        status: item.status || null,
      };
    })
    .filter(Boolean);
}

export function useMobileController({ api: externalApi, actor: externalActor, navigate: externalNavigate, setActor: externalSetActor }) {
  const fallbackApiRef = useRef(null);
  if (!externalApi && !fallbackApiRef.current) {
    fallbackApiRef.current = createMockApi({ initialUserId: 1 });
  }
  const api = externalApi || fallbackApiRef.current;

  const initialDeepLink = useMemo(() => readInitialScreenFromLocation(), []);
  const savedSession = useMemo(() => loadSession(), []);

  // Open without login directly onto Mobile Home (S02); S01 remains accessible via header chip / #S01
  const [screen, setScreenRaw] = useState(() => {
    if (initialDeepLink) return initialDeepLink;
    return 'S02';
  });
  const [returnScreen, setReturnScreen] = useState('S02');
  const [nowIso, setNowIso] = useState(() => nowKstIso());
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
  const [recentProjectIds, setRecentProjectIds] = useState([]);
  const [trips, setTrips] = useState([]);
  const [maintenanceAlerts, setMaintenanceAlerts] = useState([]);
  const [expenseCategories, setExpenseCategories] = useState([]);
  const [ratePerKm, setRatePerKm] = useState(190);

  // Vehicle & Personal registration state (S03, S04)
  const [selectedVehicleId, setSelectedVehicleId] = useState(null);
  const [vehicleBusyNotice, setVehicleBusyNotice] = useState(null);
  const [personalForm, setPersonalForm] = useState({ plate: '', model: '' });
  const [personalError, setPersonalError] = useState('');

  // Reservation flow state (S05 ~ S09, S54)
  const [reserveForm, setReserveForm] = useState(() => {
    const win = defaultReserveWindowKst();
    return {
      date: win.date,
      startTime: win.startTime,
      stopTime: win.stopTime,
      vehicleId: null,
      destination: '',
      projectId: null,
    };
  });
  const [serverAvailability, setServerAvailability] = useState(null);
  const [reserveConflict, setReserveConflict] = useState(null);
  const [myReserveTab, setMyReserveTab] = useState('upcoming');
  const [activeReservationId, setActiveReservationId] = useState(null);
  const [editReserveForm, setEditReserveForm] = useState(() => {
    const win = defaultReserveWindowKst();
    return {
      id: null,
      vehicleId: null,
      date: win.date,
      startTime: win.startTime,
      stopTime: win.stopTime,
    };
  });
  const [editReserveConflict, setEditReserveConflict] = useState(null);
  const [cancelledReservation, setCancelledReservation] = useState(null);

  // Project picker state (S11, S23, S24)
  const [projectReturnTo, setProjectReturnTo] = useState('S10');
  const [projectQuery, setProjectQuery] = useState('');
  const [projectTab, setProjectTab] = useState('results');
  const [projectResults, setProjectResults] = useState([]);
  const [projectPickerSelectedId, setProjectPickerSelectedId] = useState(null);
  const [projectLoadError, setProjectLoadError] = useState(null);

  // Active Trip Lifecycle (S10, S12~S18, S42~S44, S52, S53, S55, S56)
  const [tripDraft, setTripDraft] = useState(() => createEmptyTripDraft());
  const [ocrPhase, setOcrPhase] = useState('start'); // 'start' | 'end'
  const [ocrFailInfo, setOcrFailInfo] = useState({
    phase: 'start',
    fileName: '출발 사진.jpg',
    reason: '계기판 숫자를 읽지 못했습니다. 다시 촬영하거나 직접 입력해 주세요.',
    manualInput: '',
  });
  const [odoInput, setOdoInput] = useState('');
  const [finishOdoInput, setFinishOdoInput] = useState('');
  const [finishIssues, setFinishIssues] = useState([]);
  const [duplicateConflict, setDuplicateConflict] = useState(null);
  const [showConflictModal, setShowConflictModal] = useState(false);

  // Fuel & Receipt O-01 (S16, S17 collapsible fuel, S42, S43, S44)
  const [refueled, setRefueled] = useState(false);
  const [fuelForm, setFuelForm] = useState(() => createEmptyFuelForm());

  // Personal Evidence & Expense (S19~S22, S45, S46, S57)
  const [evidenceForm, setEvidenceForm] = useState({
    document: '',
    origin: '사무실',
    waypoint: '',
    destination: '',
  });
  const [bizTripForm, setBizTripForm] = useState({
    account: '여비교통비',
    purpose: '국내출장',
    company: '',
    projectId: null,
    memo: '',
  });
  const [expenseForm, setExpenseForm] = useState({
    toll: '0',
    parking: '0',
    daily: '0',
    holiday: '0',
    other: '0',
  });
  const [allowanceForm, setAllowanceForm] = useState({
    dailyRate: '10000',
    holidayRate: '50000',
    isHolidayWork: false,
  });
  const [historyMonth, setHistoryMonth] = useState(() => currentMonthKst());
  const [selectedHistoryTripId, setSelectedHistoryTripId] = useState(null);
  const [selectedTripDetail, setSelectedTripDetail] = useState(null);
  const [completedTrip, setCompletedTrip] = useState(null);

  // Guards against stale async uploads, duplicate submissions, and blob URL leaks
  const uploadSeqRef = useRef(0);
  const availSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const submitLockRef = useRef(false);
  const toastTimerRef = useRef(null);
  const reserveFormRef = useRef(reserveForm);
  reserveFormRef.current = reserveForm;
  const destSyncTimerRef = useRef(null);
  const photoBlobCacheRef = useRef(new Map());
  const extraBlobUrlsRef = useRef([]);

  const trackBlobUrl = useCallback((url) => {
    if (url) extraBlobUrlsRef.current.push(url);
    return url;
  }, []);

  // Cleanup blob URLs and timers on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (destSyncTimerRef.current) clearTimeout(destSyncTimerRef.current);
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const url of photoBlobCacheRef.current.values()) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // ignore
          }
        }
        photoBlobCacheRef.current.clear();
        for (const url of extraBlobUrlsRef.current) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // ignore
          }
        }
        extraBlobUrlsRef.current = [];
      }
    };
  }, []);

  // Live KST clock ticker (refreshes home reservation window transitions every 30s)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const timer = window.setInterval(() => setNowIso(nowKstIso()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  // Hydrate server photo preview via GET /photos/:id -> ObjectURL (cached + cleaned up)
  const hydratePhotoPreview = useCallback(
    async (photo) => {
      if (!photo) return null;
      if (photo.previewUrl) return photo;
      if (!photo.id || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return photo;
      const key = Number(photo.id);
      if (photoBlobCacheRef.current.has(key)) {
        return { ...photo, previewUrl: photoBlobCacheRef.current.get(key) };
      }
      try {
        const blob = await api.get(`/photos/${key}`);
        if (typeof Blob !== 'undefined' && blob instanceof Blob) {
          const objectUrl = URL.createObjectURL(blob);
          photoBlobCacheRef.current.set(key, objectUrl);
          return { ...photo, previewUrl: objectUrl };
        }
      } catch {
        // Fallback silently (e.g., mock adapter or unavailable image)
      }
      return photo;
    },
    [api],
  );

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
      setNowIso(nowKstIso());
      try {
        const effectiveActorId =
          targetActor?.id ??
          (typeof externalActor === 'number' ? externalActor : null) ??
          savedSession?.actorId ??
          null;
        if (effectiveActorId && typeof api.setUser === 'function') {
          api.setUser(effectiveActorId);
        }

        const [usersData, vehiclesData, reservationsData, tripsData] = await Promise.all([
          api.get('/users').catch(() => []),
          api.get('/vehicles').catch(() => []),
          api.get('/reservations').catch(() => []),
          api.get('/trips').catch(() => []),
        ]);
        const [projectsData, maintData, rateData, categoriesData] = await Promise.all([
          api.get('/projects').catch(() => null),
          api.get('/maintenance/alerts').catch(() => api.get('/maintenance').catch(() => [])),
          api.get(`/rates/${historyMonth}`).catch(() => ({ rate: 190 })),
          api.get('/expense-categories').catch(() => []),
        ]);

        const safeUsers = Array.isArray(usersData) ? usersData : [];
        const safeVehicles = Array.isArray(vehiclesData) ? vehiclesData : [];
        const safeReservations = Array.isArray(reservationsData) ? reservationsData : [];
        const safeTrips = Array.isArray(tripsData) ? tripsData : [];
        const safeCategories = Array.isArray(categoriesData) ? categoriesData : [];

        setUsers(safeUsers);
        setVehicles(safeVehicles);
        setReservations(safeReservations);
        setTrips(safeTrips);
        setMaintenanceAlerts(normalizeMaintenanceAlerts(maintData));
        setExpenseCategories(safeCategories);
        if (rateData?.rate) setRatePerKm(Number(rateData.rate));

        if (safeCategories.length > 0) {
          const accountNames = safeCategories.map((cat) => cat.account).filter(Boolean);
          const preferred = accountNames.find((a) => a.includes('여비교통비')) || accountNames[0];
          if (preferred) {
            setBizTripForm((prev) =>
              accountNames.includes(prev.account) ? prev : { ...prev, account: preferred },
            );
          }
        }

        const corpList = safeVehicles.filter((v) => v.owner == null && v.active !== 0);
        if (corpList.length) {
          const firstVehId = corpList[0].id;
          setSelectedVehicleId((prev) => (safeVehicles.some((v) => v.id === prev) ? prev : firstVehId));
          setTripDraft((prev) =>
            prev.vehicleId && safeVehicles.some((v) => v.id === prev.vehicleId) ? prev : { ...prev, vehicleId: firstVehId },
          );
          setReserveForm((prev) => ({
            ...prev,
            vehicleId: prev.vehicleId && corpList.some((v) => Number(v.id) === Number(prev.vehicleId)) ? prev.vehicleId : firstVehId,
          }));
        }

        if (Array.isArray(projectsData)) {
          setProjects(projectsData);
          setProjectResults(projectsData);
          setProjectLoadError(null);
          if (projectsData.length) {
            const firstProjId = projectsData[0].id;
            setRecentProjectIds((prev) => {
              const valid = prev.filter((id) => projectsData.some((p) => p.id === id));
              return valid.length ? valid : projectsData.slice(0, 3).map((p) => p.id);
            });
            setTripDraft((prev) =>
              prev.projectId && projectsData.some((p) => p.id === prev.projectId) ? prev : { ...prev, projectId: firstProjId },
            );
            setReserveForm((prev) => ({
              ...prev,
              projectId: prev.projectId && projectsData.some((p) => p.id === prev.projectId) ? prev.projectId : firstProjId,
            }));
            setBizTripForm((prev) => ({
              ...prev,
              projectId: prev.projectId && projectsData.some((p) => p.id === prev.projectId) ? prev.projectId : firstProjId,
            }));
          }
        }

        // Auto-select or sync actor with fresh server/ERP user list (open without login wall!)
        if (safeUsers.length) {
          const wantedId =
            targetActor?.id ||
            (typeof externalActor === 'number' && externalActor) ||
            savedSession?.actorId ||
            safeUsers[0].id;
          const matched = safeUsers.find((u) => Number(u.id) === Number(wantedId)) || safeUsers[0];
          if (matched) {
            if (typeof api.setUser === 'function') api.setUser(matched.id);
            else if (typeof api.setUserId === 'function') api.setUserId(matched.id);
            if (!targetActor || Number(targetActor.id) !== Number(matched.id) || targetActor.name !== matched.name || targetActor.dept !== matched.dept) {
              setActor(matched);
              setPendingActorId(matched.id);
              if (typeof externalSetActor === 'function' && Number(targetActor?.id) !== Number(matched.id)) {
                externalSetActor(matched.id);
              }
            }
          }
        }

        // Recover active running trip if exists & hydrate server photos cleanly
        const running = safeTrips.find((t) => t.state === 'running');
        if (running) {
          const detail = await api.get(`/trips/${running.id}`).catch(() => running);
          const rawStartPhoto = (detail.photos || []).filter((p) => p.kind === 'start').slice(-1)[0] || null;
          const rawEndPhoto = (detail.photos || []).filter((p) => p.kind === 'end').slice(-1)[0] || null;
          const rawReceiptPhoto = (detail.photos || []).filter((p) => p.kind === 'receipt').slice(-1)[0] || null;
          const enrichPhoto = (p) => {
            if (!p) return null;
            const lowConf =
              Boolean(p.low_confidence) ||
              (p.first_odo != null && typeof p.confidence === 'number' && p.confidence < 0.8);
            return { ...p, low_confidence: lowConf };
          };
          const [startPhoto, endPhoto, receiptPhoto] = await Promise.all([
            hydratePhotoPreview(enrichPhoto(rawStartPhoto)),
            hydratePhotoPreview(enrichPhoto(rawEndPhoto)),
            hydratePhotoPreview(rawReceiptPhoto),
          ]);
          if (endPhoto?.first_odo != null) {
            setFinishOdoInput((prev) => (prev ? prev : String(endPhoto.first_odo)));
          }
          const detailsObj =
            typeof detail.details === 'string'
              ? (() => {
                  try {
                    return JSON.parse(detail.details || '{}');
                  } catch {
                    return {};
                  }
                })()
              : detail.details || {};
          const existingFuel = detailsObj.liters
            ? { liters: detailsObj.liters, amount: detailsObj.amount, card: detailsObj.card || 'corporate' }
            : null;
          setTripDraft((prev) => ({
            ...prev,
            id: detail.id,
            reservationId: detail.reservation ?? null,
            vehicleId: detail.vehicle,
            origin: detail.origin || '사무실',
            destination: detail.destination || '',
            projectId: detail.project || projectsData?.[0]?.id || 1,
            startAt: detail.start || prev.startAt,
            stopAt: prev.endPhoto ? prev.stopAt : nowKstIso(),
            odo1: detail.odo1 ?? prev.odo1,
            startPhoto,
            endPhoto,
            receiptPhoto,
            fuel: existingFuel,
            state: 'running',
          }));
          if (existingFuel) {
            setRefueled(true);
            setFuelForm((prev) => ({
              ...prev,
              liters: String(existingFuel.liters),
              amount: String(existingFuel.amount ?? ''),
              card: existingFuel.card || 'corporate',
              previewUrl: receiptPhoto?.previewUrl || prev.previewUrl,
              fileName: receiptPhoto?.fileName || prev.fileName,
            }));
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [actor, api, externalActor, historyMonth, hydratePhotoPreview, savedSession?.actorId],
  );

  useEffect(() => {
    loadAllData(actor);
  }, [actor?.id]);

  // If user jumps directly to any screen while users are loaded, auto-select actor
  useEffect(() => {
    if (!actor && users.length > 0) {
      const def = users.find((u) => Number(u.id) === Number(pendingActorId)) || users[0];
      if (def) setActor(def);
    }
  }, [actor, users, pendingActorId]);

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

  const runningTrip = useMemo(() => {
    if (tripDraft.id && tripDraft.state === 'running') return tripDraft;
    return trips.find((t) => t.state === 'running') || null;
  }, [tripDraft, trips]);

  const homeState = useMemo(
    () =>
      classifyHomeState({
        runningTrip,
        reservations,
        trips,
        actorId: actor?.id ?? null,
        nowIso,
      }),
    [runningTrip, reservations, trips, actor?.id, nowIso],
  );

  const myTodayReservation = useMemo(() => {
    if (homeState.reservation) return homeState.reservation;
    const today = todayKst();
    const doneIds = new Set(trips.filter((t) => t.state === 'done' && t.reservation != null).map((t) => Number(t.reservation)));
    const active = myActiveReservations.filter((r) => !doneIds.has(Number(r.id)));
    return active.find((r) => String(r.start || '').startsWith(today)) || active[0] || null;
  }, [homeState.reservation, myActiveReservations, trips]);

  const recentCompletedTrips = useMemo(() => {
    return trips
      .filter((t) => t.state === 'done')
      .sort((a, b) => {
        const tb = Date.parse(b.stop || b.start || '') || 0;
        const ta = Date.parse(a.stop || a.start || '') || 0;
        return tb - ta || (Number(b.id) || 0) - (Number(a.id) || 0);
      })
      .slice(0, 3);
  }, [trips]);

  const recentSuggestion = useMemo(() => {
    const latest = recentCompletedTrips[0] || null;
    const suggestedVehicle =
      (latest && vehicleById(latest.vehicle)) || corporateVehicles[0] || vehicles[0] || null;
    const suggestedProject =
      (latest && projectById(latest.project)) ||
      (recentProjectIds[0] && projectById(recentProjectIds[0])) ||
      projects[0] ||
      null;
    const origin = resolveDefaultOrigin(trips, actor?.id ?? null);
    return {
      vehicle: suggestedVehicle,
      project: suggestedProject,
      origin,
    };
  }, [recentCompletedTrips, vehicleById, corporateVehicles, vehicles, projectById, recentProjectIds, projects, trips, actor?.id]);

  // Query live GET /reservations/availability?start=...&stop=... on S05 (graceful fallback to client computation)
  useEffect(() => {
    if (screen !== 'S05') return undefined;
    const start = toKstIso(reserveForm.date, reserveForm.startTime);
    const stop = toKstIso(reserveForm.date, reserveForm.stopTime);
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(stop)) || Date.parse(start) >= Date.parse(stop)) {
      setServerAvailability(null);
      return undefined;
    }
    const seq = ++availSeqRef.current;
    api
      .get(
        `/reservations/availability?date=${encodeURIComponent(reserveForm.date)}&start=${encodeURIComponent(start)}&stop=${encodeURIComponent(stop)}`,
      )
      .then((list) => {
        if (availSeqRef.current !== seq) return;
        const vehiclesList = Array.isArray(list) ? list : Array.isArray(list?.vehicles) ? list.vehicles : null;
        setServerAvailability(vehiclesList);
      })
      .catch(() => {
        if (availSeqRef.current !== seq) return;
        setServerAvailability(null);
      });
    return undefined;
  }, [api, screen, reserveForm.date, reserveForm.startTime, reserveForm.stopTime, reservations.length]);

  const vehicleAvailability = useMemo(() => {
    const start = toKstIso(reserveForm.date, reserveForm.startTime);
    const stop = toKstIso(reserveForm.date, reserveForm.stopTime);
    return buildVehicleAvailabilityList({
      corporateVehicles,
      reservations,
      users,
      start,
      stop,
      serverAvailability,
    });
  }, [corporateVehicles, reservations, users, reserveForm.date, reserveForm.startTime, reserveForm.stopTime, serverAvailability]);

  const activeVehicle = useMemo(
    () => vehicleById(tripDraft.vehicleId) || corporateVehicles[0] || vehicles[0] || null,
    [tripDraft.vehicleId, vehicleById, corporateVehicles, vehicles],
  );

  const isPersonalTrip = Boolean(activeVehicle?.owner != null);

  const primaryMaintenanceAlert = useMemo(() => {
    return maintenanceAlerts[0] || null;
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
    else if (typeof api.setUserId === 'function') api.setUserId(chosen.id);
    if (typeof externalSetActor === 'function') externalSetActor(chosen.id);
    setActor(chosen);
    saveSession({ actorId: chosen.id });
    setTripDraft(createEmptyTripDraft());
    setRefueled(false);
    setFuelForm(createEmptyFuelForm());
    await loadAllData(chosen);
    go('S02');
  }, [api, externalSetActor, go, loadAllData, pendingActorId, showToast, users]);

  // Home P1 -> Direct Arrival Photo (S56)
  const openArrivalFromHome = useCallback(() => {
    const running = runningTrip;
    if (!running) {
      go('S02');
      return;
    }
    const now = nowKstIso();
    setTripDraft((prev) => ({
      ...prev,
      id: running.id,
      reservationId: running.reservationId ?? running.reservation ?? prev.reservationId,
      vehicleId: running.vehicleId ?? running.vehicle ?? prev.vehicleId,
      origin: running.origin || prev.origin || '사무실',
      destination: running.destination ?? prev.destination ?? '',
      projectId: running.projectId ?? running.project ?? prev.projectId,
      startAt: running.startAt || running.start || prev.startAt,
      stopAt: prev.endPhoto ? prev.stopAt : now,
      odo1: running.odo1 ?? prev.odo1,
      state: 'running',
    }));
    go('S56');
  }, [go, runningTrip]);

  // Home P2b -> Open Reservation Detail (S07)
  const openReservationDetail = useCallback(
    (reservation) => {
      if (!reservation) {
        go('S07');
        return;
      }
      setActiveReservationId(reservation.id);
      setMyReserveTab('upcoming');
      go('S07');
    },
    [go],
  );

  // Start trip prefilled from reservation (S02 / S07 -> S10)
  const startFromReservation = useCallback(
    (reservation) => {
      if (!reservation) {
        go('S03');
        return;
      }
      const v = vehicleById(reservation.vehicle);
      const origin = resolveDefaultOrigin(trips, actor?.id ?? null);
      const now = nowKstIso();
      setSelectedVehicleId(reservation.vehicle);
      setRefueled(false);
      setFuelForm(createEmptyFuelForm());
      setOdoInput('');
      setFinishOdoInput('');
      setTripDraft(
        createEmptyTripDraft({
          reservationId: reservation.id,
          vehicleId: reservation.vehicle,
          origin,
          destination: reservation.destination || '',
          projectId: reservation.project || recentProjectIds[0] || projects[0]?.id || 1,
          startAt: now,
          stopAt: now,
          odo1: v?.lastOdo ?? v?.last_odo ?? null,
          state: 'draft',
        }),
      );
      go('S10');
    },
    [actor?.id, go, projects, recentProjectIds, trips, vehicleById],
  );

  // Home P3 -> Quick direct trip registration (S10 prefilled, or S03 if no vehicles)
  const startQuickTrip = useCallback(
    (explicitVehicleId = null, explicitProjectId = null) => {
      const targetVehicle =
        (explicitVehicleId != null ? vehicleById(explicitVehicleId) : null) ||
        recentSuggestion.vehicle ||
        corporateVehicles[0] ||
        vehicles[0] ||
        null;
      if (!targetVehicle) {
        go('S03');
        return;
      }
      const targetProjectId =
        explicitProjectId ??
        recentSuggestion.project?.id ??
        recentProjectIds[0] ??
        projects[0]?.id ??
        1;
      const origin = resolveDefaultOrigin(trips, actor?.id ?? null);
      const now = nowKstIso();
      setSelectedVehicleId(targetVehicle.id);
      setRefueled(false);
      setFuelForm(createEmptyFuelForm());
      setOdoInput('');
      setFinishOdoInput('');
      setTripDraft(
        createEmptyTripDraft({
          reservationId: null,
          vehicleId: targetVehicle.id,
          origin,
          destination: '',
          projectId: targetProjectId,
          startAt: now,
          stopAt: now,
          odo1: targetVehicle.lastOdo ?? targetVehicle.last_odo ?? null,
          state: 'draft',
        }),
      );
      go('S10');
    },
    [actor?.id, corporateVehicles, go, projects, recentProjectIds, recentSuggestion, trips, vehicleById, vehicles],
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
      const doneIds = new Set(trips.filter((t) => t.state === 'done' && t.reservation != null).map((t) => Number(t.reservation)));
      const matchingRes =
        myActiveReservations.find((r) => Number(r.vehicle) === Number(v.id) && !doneIds.has(Number(r.id))) || null;
      const origin = resolveDefaultOrigin(trips, actor?.id ?? null);
      const now = nowKstIso();
      setSelectedVehicleId(v.id);
      setRefueled(false);
      setFuelForm(createEmptyFuelForm());
      setOdoInput('');
      setFinishOdoInput('');
      setTripDraft(
        createEmptyTripDraft({
          reservationId: matchingRes?.id ?? null,
          vehicleId: v.id,
          origin,
          destination: matchingRes?.destination || '',
          projectId: matchingRes?.project || recentProjectIds[0] || projects[0]?.id || 1,
          startAt: now,
          stopAt: now,
          odo1: v.lastOdo ?? v.last_odo ?? null,
          state: 'draft',
        }),
      );
      go('S10');
    },
    [actor?.id, go, myActiveReservations, projects, recentProjectIds, selectedVehicleId, showToast, trips, vehicleById],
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
        const origin = resolveDefaultOrigin(trips, actor?.id ?? null);
        const now = nowKstIso();
        setSelectedVehicleId(newId);
        setRefueled(false);
        setFuelForm(createEmptyFuelForm());
        setOdoInput('');
        setFinishOdoInput('');
        setTripDraft(
          createEmptyTripDraft({
            reservationId: null,
            vehicleId: newId,
            origin,
            destination: '',
            projectId: recentProjectIds[0] || projects[0]?.id || 1,
            startAt: now,
            stopAt: now,
            odo1: null,
            state: 'draft',
          }),
        );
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
  }, [actor?.id, api, go, personalForm, projects, recentProjectIds, showToast, trips]);

  // S05: Select a vehicle card (triggers immediate conflict banner + both suggestions if unavailable)
  const selectReserveVehicle = useCallback(
    (vehicleItem) => {
      if (!vehicleItem) return;
      const start = toKstIso(reserveForm.date, reserveForm.startTime);
      const stop = toKstIso(reserveForm.date, reserveForm.stopTime);
      setReserveForm((prev) => ({ ...prev, vehicleId: vehicleItem.id }));
      if (findSlotConflict(reservations, { driver: actor?.id, start, stop })) {
        setReserveConflict({ message: '이미 예약한 시간입니다. 다른 시간대를 선택해 주세요.' });
        return;
      }
      if (!vehicleItem.available) {
        const duration = Math.max(1, Math.round(getDurationHours(start, stop)));
        const preferFromHour = Number(reserveForm.startTime.slice(0, 2)) || 9;
        const altSlot = suggestAlternativeSlot(reservations, {
          vehicle: vehicleItem.id,
          date: reserveForm.date,
          durationHours: duration,
          preferFromHour,
        });
        const altVehicles = vehicleAvailability.filter((v) => v.available && Number(v.id) !== Number(vehicleItem.id));
        setReserveConflict({
          message: vehicleItem.reason || '선택한 시간에 이미 예약이 있습니다.',
          alternativeSlot: altSlot,
          alternativeVehicles: altVehicles,
        });
      } else {
        setReserveConflict(null);
      }
    },
    [actor?.id, reservations, reserveForm.date, reserveForm.startTime, reserveForm.stopTime, vehicleAvailability],
  );

  // S05 / S06: One-tap apply alternative slot (keeps destination & project intact!)
  const applyReserveAlternativeSlot = useCallback((altSlot) => {
    const slot = normalizeAlternativeSlot(altSlot, reserveFormRef.current?.date);
    if (!slot) return;
    setReserveForm((prev) => {
      const next = {
        ...prev,
        date: slot.date || prev.date,
        startTime: slot.startHour,
        stopTime: slot.stopHour,
      };
      reserveFormRef.current = next;
      return next;
    });
    setReserveConflict(null);
  }, []);

  // S05 / S06: One-tap apply alternative vehicle (keeps destination & project intact!)
  const applyReserveAlternativeVehicle = useCallback((vehicleId) => {
    if (!vehicleId) return;
    setReserveForm((prev) => {
      const next = { ...prev, vehicleId: Number(vehicleId) };
      reserveFormRef.current = next;
      return next;
    });
    setReserveConflict(null);
  }, []);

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
    const targetVehicleId =
      activeCorpVehicleId(corporateVehicles, reserveForm.vehicleId) ??
      vehicleAvailability.find((v) => v.available)?.id ??
      corporateVehicles[0]?.id;
    if (!targetVehicleId) {
      showToast('예약 가능한 법인차량이 없습니다.');
      return;
    }
    const nextForm =
      Number(reserveForm.vehicleId) === Number(targetVehicleId)
        ? reserveForm
        : { ...reserveForm, vehicleId: targetVehicleId };
    if (nextForm !== reserveForm) {
      reserveFormRef.current = nextForm;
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
    const availItem = vehicleAvailability.find((v) => Number(v.id) === Number(targetVehicleId));
    if (availItem && !availItem.available) {
      const start = toKstIso(nextForm.date, nextForm.startTime);
      const stop = toKstIso(nextForm.date, nextForm.stopTime);
      const duration = Math.max(1, Math.round(getDurationHours(start, stop)));
      const preferFromHour = Number(String(nextForm.startTime || '09:00').slice(0, 2)) || 9;
      setReserveConflict({
        kind: 'vehicle',
        message: availItem.reason || '선택한 시간에 이미 예약이 있습니다.',
        alternativeSlot: suggestAlternativeSlot(reservations, {
          vehicle: targetVehicleId,
          driver: actor?.id,
          date: nextForm.date,
          durationHours: duration,
          preferFromHour,
        }),
        alternativeVehicles: vehicleAvailability.filter(
          (v) => v.available && Number(v.id) !== Number(targetVehicleId),
        ),
      });
      return;
    }
    setReserveForm((prev) => ({
      ...prev,
      vehicleId: targetVehicleId,
      projectId: prev.projectId ?? recentProjectIds[0] ?? projects[0]?.id ?? 1,
    }));
    setReserveConflict(null);
    go('S06');
  }, [actor?.id, corporateVehicles, evaluateReserveConflict, go, projects, recentProjectIds, reservations, reserveForm, showToast, vehicleAvailability]);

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
        vehicleId: reservation.vehicle,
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
      const vehicleId = formVal.vehicleId ?? target.vehicle;
      const start = toKstIso(formVal.date, formVal.startTime);
      const stop = toKstIso(formVal.date, formVal.stopTime);
      if (Date.parse(start) >= Date.parse(stop)) return null;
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
            vehicle: vehicleId,
            driver: target.driver,
            date: formVal.date,
            durationHours: dur,
            excludeId: target.id,
            preferFromHour,
            skipStart: target.start,
          }),
          alternativeVehicles: [],
        };
      }
      const conflict = findSlotConflict(list, {
        vehicle: vehicleId,
        start,
        stop,
        excludeId: target.id,
      });
      if (!conflict) return null;
      const conflictUser = userById(conflict.driver);
      return {
        kind: 'vehicle',
        message: `${formatTimeHHMM(conflict.start)}부터 ${conflictUser?.name || '다른 직원'} 님이 예약했습니다. 기존 예약은 유지됩니다.`,
        alternativeSlot: suggestAlternativeSlot(list, {
          vehicle: vehicleId,
          driver: target.driver,
          date: formVal.date,
          durationHours: dur,
          excludeId: target.id,
          preferFromHour,
          skipStart: target.start,
        }),
        alternativeVehicles: suggestAlternativeVehicles(corporateVehicles, list, {
          start,
          stop,
          excludeVehicleId: vehicleId,
        }),
      };
    },
    [corporateVehicles, reservations, userById],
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

  const applyEditAlternativeSlot = useCallback(
    (altSlot) => {
      if (!altSlot) return;
      updateEditReserveForm({
        date: altSlot.start ? splitKstIso(altSlot.start).date : editReserveForm.date,
        startTime: altSlot.startHour || formatTimeHHMM(altSlot.start),
        stopTime: altSlot.stopHour || formatTimeHHMM(altSlot.stop),
      });
    },
    [editReserveForm.date, updateEditReserveForm],
  );

  const applyEditAlternativeVehicle = useCallback(
    (vehicleId) => {
      if (!vehicleId) return;
      updateEditReserveForm({ vehicleId: Number(vehicleId) });
    },
    [updateEditReserveForm],
  );

  const submitEditReservation = useCallback(
    async (overrideSlot = null, overrideVehicleId = null) => {
      const target = reservations.find((r) => Number(r.id) === Number(editReserveForm.id));
      if (!target) return;
      const vehicle = Number(overrideVehicleId ?? editReserveForm.vehicleId ?? target.vehicle);
      const normalizedOverride = overrideSlot
        ? normalizeAlternativeSlot(overrideSlot, editReserveForm.date)
        : null;
      const targetDate = normalizedOverride?.date || editReserveForm.date;
      const startTime = normalizedOverride ? normalizedOverride.startHour : editReserveForm.startTime;
      const stopTime = normalizedOverride ? normalizedOverride.stopHour : editReserveForm.stopTime;
      const start = toKstIso(targetDate, startTime);
      const stop = toKstIso(targetDate, stopTime);
      if (Date.parse(start) >= Date.parse(stop)) {
        showToast('종료 시간이 시작 시간보다 빨라 변경할 수 없습니다.');
        return;
      }
      setBusy(true);
      try {
        await api.put(`/reservations/${target.id}`, {
          vehicle,
          start,
          stop,
          project: target.project,
          destination: target.destination || '사무실',
        });
        const latest = await api.get('/reservations');
        setReservations(Array.isArray(latest) ? latest : []);
        setEditReserveConflict(null);
        showToast('예약이 변경되었습니다.');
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
          const fallback = checkEditConflict(
            { ...editReserveForm, vehicleId: vehicle, date: targetDate, startTime, stopTime },
            freshList,
          );
          const fallbackAlt = serverAlt || fallback?.alternativeSlot || null;

          if (errCode === 'DRIVER_BUSY') {
            setEditReserveConflict({
              kind: 'driver',
              message: '이미 예약한 시간과 겹칩니다. 기존 예약은 유지됩니다.',
              alternativeSlot: fallbackAlt,
              alternativeVehicles: [],
            });
            showToast('이미 예약한 시간입니다.');
          } else {
            const conflictInfo = payload.conflict || err?.conflict || null;
            const conflictName =
              conflictInfo?.driverName ||
              conflictInfo?.driver_name ||
              userById(conflictInfo?.driver)?.name ||
              '다른 직원';
            const startStr = conflictInfo?.start ? formatTimeHHMM(conflictInfo.start) : startTime;
            const srvAltVehicles =
              payload.alternativeVehicles ||
              payload.alternatives?.otherVehicles ||
              err?.alternativeVehicles;
            setEditReserveConflict({
              kind: 'vehicle',
              message: `${startStr}부터 ${conflictName} 님이 예약했습니다. 기존 예약은 유지됩니다.`,
              alternativeSlot: fallbackAlt,
              alternativeVehicles:
                Array.isArray(srvAltVehicles) && srvAltVehicles.length > 0
                  ? srvAltVehicles
                  : fallback?.alternativeVehicles || [],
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

  // S10 / S12 / S56: Upload dashboard photo -> S53 immediately -> S13 / S14 / S17
  const uploadOdometerPhoto = useCallback(
    async (kind, file) => {
      if (!file) return;
      if (file.size && file.size > 8388608) {
        showToast('사진 용량은 8MB 이하만 업로드할 수 있습니다.');
        return;
      }

      const origin = String(tripDraft.origin || '').trim() || '사무실';
      const destination = String(tripDraft.destination || '').trim();
      const projectId = tripDraft.projectId || projects[0]?.id || 1;
      const vehicleId = tripDraft.vehicleId || corporateVehicles[0]?.id || vehicles[0]?.id || 1;

      if (kind === 'start' && !destination) {
        showToast('목적지를 입력한 뒤 계기판을 촬영해 주세요.');
        return;
      }

      let tripId = tripDraft.id;
      if (kind === 'start') {
        if (!tripId || tripDraft.state !== 'draft') {
          try {
            const created = await api.post('/trips', {
              vehicle: Number(vehicleId),
              project: Number(projectId),
              origin,
              destination,
              reservation: tripDraft.reservationId ?? null,
            });
            tripId = created?.id;
            setTripDraft((prev) => ({
              ...prev,
              id: tripId,
              vehicleId: Number(vehicleId),
              projectId: Number(projectId),
              origin,
              destination,
              state: 'draft',
            }));
          } catch {
            showToast('운행 초안을 생성하지 못했습니다.');
            return;
          }
        } else {
          await api
            .patch(`/trips/${tripId}/details`, {
              origin,
              destination,
              project: Number(projectId),
            })
            .catch(() => null);
        }
      } else if (tripId && destination) {
        await api.patch(`/trips/${tripId}/details`, { destination }).catch(() => null);
      }

      if (!tripId) {
        showToast('운행 정보를 찾을 수 없습니다.');
        return;
      }

      const seq = ++uploadSeqRef.current;
      const localPreview =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && file instanceof Blob
          ? trackBlobUrl(URL.createObjectURL(file))
          : null;

      // Optional client EXIF read ONLY for auto-filling editable startAt/stopAt when server returns captured: null (corporate)
      let clientExifTime = null;
      if (typeof file.arrayBuffer === 'function') {
        try {
          clientExifTime = extractExifCapturedTime(await file.arrayBuffer());
        } catch {
          clientExifTime = null;
        }
      }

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
        const aiImage = await resizeImageForAi(file, 1600).catch(() => null);
        const res = aiImage
          ? await api.upload(tripId, kind, file, { ai_image: aiImage })
          : await api.upload(tripId, kind, file);
        // Ignore stale response if user retaked or switched to manual entry!
        if (uploadSeqRef.current !== seq) return;

        const LOW_CONF_THRESHOLD = 0.8;
        const isLowConfidence =
          Boolean(res?.low_confidence) ||
          (res?.first_odo != null && typeof res?.confidence === 'number' && res.confidence < LOW_CONF_THRESHOLD);
        const needsReview = res?.first_odo == null || isLowConfidence || Boolean(res?.needs_manual_or_retake);
        const confPct = typeof res?.confidence === 'number' ? Math.round(res.confidence * 100) : null;

        // Keep server's exact `captured` untouched so personal vehicle missing EXIF stays null (`미확인`)!
        const photoMeta = {
          ...res,
          low_confidence: isLowConfidence,
          manualConfirmed: false,
          fileName: res?.fileName || file.name || (kind === 'start' ? '출발 사진.jpg' : '도착 사진.jpg'),
          previewUrl: res?.previewUrl || localPreview,
        };
        const detectedTime = res?.captured || clientExifTime || null;

        if (kind === 'start') {
          setTripDraft((prev) => ({
            ...prev,
            startPhoto: photoMeta,
            startAt: detectedTime || prev.startAt || nowKstIso(),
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
                : res?.reason && res.reason !== 'MANUAL_REQUIRED' && res.reason !== '확인 필요'
                  ? res.reason
                  : '계기판 숫자를 명확하게 읽지 못했습니다. 다시 촬영하거나 직접 입력해 주세요.',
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
            stopAt: detectedTime || prev.stopAt || nowKstIso(),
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
                : res?.reason && res.reason !== 'MANUAL_REQUIRED' && res.reason !== '확인 필요'
                  ? res.reason
                  : '계기판 숫자를 명확하게 읽지 못했습니다. 다시 촬영하거나 직접 입력해 주세요.',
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
    [api, corporateVehicles, go, projects, showToast, trackBlobUrl, tripDraft, vehicles],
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
        const conf = err?.data?.confidence ?? tripDraft.startPhoto?.confidence ?? null;
        const confPct = typeof conf === 'number' ? Math.round(conf * 100) : null;
        setOcrFailInfo({
          phase: 'start',
          fileName: tripDraft.startPhoto?.fileName || '출발 사진.jpg',
          firstOdo: err?.data?.first_odo ?? tripDraft.startPhoto?.first_odo ?? null,
          confidence: conf,
          lowConfidence: true,
          reason: `AI 인식 신뢰도가 낮습니다${confPct != null ? ` (${confPct}%)` : ''}. 재촬영하거나 누적거리를 직접 입력해 주세요.`,
          manualInput: '',
        });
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

  // S15 / S56 / S17: Update destination in-flight (debounced PATCH /trips/{id}/details with graceful fallback)
  const updateRunningDestination = useCallback(
    (newDest) => {
      setTripDraft((prev) => ({ ...prev, destination: newDest }));
      if (destSyncTimerRef.current) clearTimeout(destSyncTimerRef.current);
      if (tripDraft.id && String(newDest || '').trim()) {
        const targetId = tripDraft.id;
        const trimmed = newDest.trim();
        destSyncTimerRef.current = setTimeout(() => {
          api.patch(`/trips/${targetId}/details`, { destination: trimmed }).catch(() => null);
        }, 400);
      }
    },
    [api, tripDraft.id],
  );

  // S16 / S17 inline / S42: Attach or OCR fuel receipt
  const uploadFuelReceipt = useCallback(
    async (file, autoExtract = false, opts = {}) => {
      if (!file) return;
      if (file.size && file.size > 8388608) {
        showToast('영수증 사진은 8MB 이하만 업로드할 수 있습니다.');
        return;
      }
      const localUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && file instanceof Blob
          ? trackBlobUrl(URL.createObjectURL(file))
          : null;

      setBusy(true);
      try {
        let res = null;
        if (tripDraft.id) {
          const aiImage = await resizeImageForAi(file, 1600).catch(() => null);
          res = await (
            aiImage
              ? api.upload(tripDraft.id, 'receipt', file, { ai_image: aiImage })
              : api.upload(tripDraft.id, 'receipt', file)
          ).catch(() => null);
        }
        const fileName = res?.fileName || file.name || '주유영수증.jpg';
        const previewUrl = res?.previewUrl || localUrl;
        setTripDraft((prev) => ({ ...prev, receiptPhoto: { ...(res || {}), fileName, previewUrl } }));

        if (autoExtract) {
          const parsed = res?.receipt || {
            liters: null,
            amount: null,
            card: null,
            partial: true,
          };
          const isPartial = Boolean(parsed.partial || parsed.liters == null || parsed.amount == null);
          const partialMsg = isPartial
            ? res?.reason && res.reason !== 'ATTACHED'
              ? res.reason
              : '영수증 일부 항목을 읽지 못했습니다. 값을 확인하고 입력해 주세요.'
            : '';
          setRefueled(true);
          setFuelForm((prev) => ({
            liters: parsed.liters != null ? String(Number(parsed.liters)) : prev.liters,
            amount: parsed.amount != null ? String(Math.trunc(Number(parsed.amount))) : prev.amount,
            card: parsed.card === 'personal' || parsed.card === 'corporate' ? parsed.card : prev.card || 'corporate',
            fileName,
            previewUrl,
            partialReason: partialMsg,
          }));
          if (opts.stayOnScreen) {
            showToast(isPartial ? '일부 항목을 읽지 못했습니다. 직접 확인해 주세요.' : '영수증 정보를 자동으로 입력했습니다.');
          } else {
            go(isPartial ? 'S44' : 'S43');
          }
        } else {
          setFuelForm((prev) => ({ ...prev, fileName, previewUrl }));
          showToast('영수증이 첨부되었습니다.');
        }
      } finally {
        setBusy(false);
      }
    },
    [api, go, showToast, trackBlobUrl, tripDraft.id],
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
          card: fuelForm.card || 'corporate',
        });
      }
      setRefueled(true);
      setTripDraft((prev) => ({
        ...prev,
        fuel: { liters, amount, card: fuelForm.card || 'corporate' },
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

  // S17: Finish Trip (PATCH details -> PUT fuel if refueled -> POST /trips/{id}/finish) -> S18 / S55 / S52 / S19
  const submitFinishTrip = useCallback(async () => {
    if (submitLockRef.current) return;
    const trimmedDest = String(tripDraft.destination || '').trim();
    if (!trimmedDest) {
      showToast('목적지를 입력해 주세요.');
      return;
    }

    const odo2 = parseNonNegativeInt(finishOdoInput);
    const samePhoto = Boolean(
      (tripDraft.startPhoto?.sha && tripDraft.endPhoto?.sha && tripDraft.startPhoto.sha === tripDraft.endPhoto.sha) ||
        tripDraft.endPhoto?.duplicatePhoto,
    );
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

    let fuelPayload = null;
    if (!isPersonalTrip && refueled) {
      const liters = parsePositiveDecimal(fuelForm.liters);
      const amount = parseNonNegativeInt(fuelForm.amount);
      if (liters === null || amount === null) {
        showToast('주유량(L)과 주유 비용(원)을 올바르게 입력해 주세요.');
        return;
      }
      fuelPayload = { liters, amount, card: fuelForm.card || 'corporate' };
    }

    if (destSyncTimerRef.current) {
      clearTimeout(destSyncTimerRef.current);
      destSyncTimerRef.current = null;
    }

    submitLockRef.current = true;
    setBusy(true);
    try {
      const tripId = tripDraft.id;
      let finishedTrip = null;
      if (tripId && tripDraft.state !== 'done') {
        // 1) Sync editable destination before finishing
        await api.patch(`/trips/${tripId}/details`, { destination: trimmedDest }).catch(() => null);

        // 2) Save fuel while trip is still running (PUT /trips/:id/fuel)
        if (fuelPayload) {
          await api.put(`/trips/${tripId}/fuel`, fuelPayload);
        }

        // 3) Ensure an end photo exists if user navigated directly
        if (!tripDraft.endPhoto?.id) {
          const demoBlob = new Blob(['demo-end-dashboard'], { type: 'image/jpeg' });
          await api.upload(tripId, 'end', demoBlob).catch(() => null);
        }

        // 4) Finish trip (POST /trips/:id/finish)
        finishedTrip = await api.post(`/trips/${tripId}/finish`, {
          at: tripDraft.stopAt,
          odo: odo2,
          acknowledge: Boolean(tripDraft.acknowledged),
          manualConfirmed: Boolean(tripDraft.endPhoto?.manualConfirmed),
          issueReport: String(tripDraft.issueReport || '').trim(),
        });
        setCompletedTrip(finishedTrip);
      }
      const km = odo2 - tripDraft.odo1;
      setTripDraft((prev) => ({
        ...prev,
        destination: trimmedDest,
        fuel: fuelPayload ?? prev.fuel,
        odo2,
        km,
        review: finishedTrip?.review || 'pending',
        state: 'done',
      }));
      saveSession({ activeTripId: null });
      const [latestTrips, latestVehicles] = await Promise.all([
        api.get('/trips').catch(() => null),
        api.get('/vehicles').catch(() => null),
      ]);
      if (Array.isArray(latestTrips)) setTrips(latestTrips);
      if (Array.isArray(latestVehicles)) setVehicles(latestVehicles);

      if (isPersonalTrip) {
        setEvidenceForm({
          document: `EN-${splitKstIso(tripDraft.startAt).date.replaceAll('-', '')}`,
          origin: tripDraft.origin || '사무실',
          waypoint: '',
          destination: trimmedDest,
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
        const conf = err?.data?.confidence ?? tripDraft.endPhoto?.confidence ?? null;
        const confPct = typeof conf === 'number' ? Math.round(conf * 100) : null;
        setOcrFailInfo({
          phase: 'end',
          fileName: tripDraft.endPhoto?.fileName || '도착 사진.jpg',
          firstOdo: err?.data?.first_odo ?? tripDraft.endPhoto?.first_odo ?? null,
          confidence: conf,
          lowConfidence: true,
          reason: `AI 인식 신뢰도가 낮습니다${confPct != null ? ` (${confPct}%)` : ''}. 재촬영하거나 누적거리를 직접 입력해 주세요.`,
          manualInput: '',
        });
        showToast('AI 신뢰도가 낮습니다. 재촬영하거나 누적거리를 직접 입력해 주세요.');
        go('S14');
      } else if (err?.status === 422 && err?.detail === 'REVERSED') {
        setFinishIssues(
          validation.issues.length
            ? validation.issues
            : [{ code: 'ODO_REVERSED', message: '출발·도착 시간 또는 누적거리를 다시 확인해 주세요.' }],
        );
        go('S18');
      } else if (err?.status === 422 && err?.detail === 'ACK_REQUIRED') {
        const serverFlags = Array.isArray(err?.data?.flags) ? err.data.flags : [];
        if (serverFlags.includes('SAME_PHOTO')) {
          setTripDraft((prev) => ({
            ...prev,
            endPhoto: { ...(prev.endPhoto || {}), duplicatePhoto: true },
          }));
        }
        showToast('0 km 또는 동일 사진 확인 체크 후 다시 완료해 주세요.');
      } else if (err?.status === 409 && err?.detail === 'DUPLICATE_TRIP') {
        setDuplicateConflict(
          err.conflictTrip ||
            err.data?.conflictTrip || {
              vehicle: tripDraft.vehicleId,
              driver: actor?.id || 1,
              start: tripDraft.startAt,
              stop: tripDraft.stopAt,
              km: odo2 - tripDraft.odo1,
              origin: tripDraft.origin,
              destination: trimmedDest,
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
  }, [actor?.id, api, finishOdoInput, fuelForm, go, isPersonalTrip, refueled, showToast, tripDraft]);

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

  // S19: Replace arrival evidence photo (POST /trips/{id}/evidence-replacement?kind=end)
  const replaceArrivalEvidencePhoto = useCallback(
    async (file) => {
      if (!file) return;
      const localUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && file instanceof Blob
          ? trackBlobUrl(URL.createObjectURL(file))
          : null;
      setBusy(true);
      try {
        let res = null;
        if (tripDraft.id) {
          if (typeof api.uploadReplacement === 'function') {
            res = await api.uploadReplacement(tripDraft.id, 'end', file);
          } else {
            const data = new FormData();
            data.append('file', file);
            res = await api
              .call('POST', `/trips/${tripDraft.id}/evidence-replacement?kind=end`, data)
              .catch(() => api.upload(tripDraft.id, 'end', file));
          }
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
      } catch {
        showToast('도착 증빙 사진 교체에 실패했습니다.');
      } finally {
        setBusy(false);
      }
    },
    [api, showToast, trackBlobUrl, tripDraft.id],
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

  // Hydrate full trip detail (including server photos) for S22 detail view
  const loadTripDetailWithPhotos = useCallback(
    async (tripId) => {
      if (!tripId) {
        setSelectedTripDetail(null);
        return null;
      }
      const seq = ++detailSeqRef.current;
      try {
        const detail = await api.get(`/trips/${tripId}`);
        if (detailSeqRef.current !== seq) return null;
        const rawPhotos = Array.isArray(detail?.photos) ? detail.photos : [];
        const hydratedPhotos = await Promise.all(rawPhotos.map((p) => hydratePhotoPreview(p)));
        if (detailSeqRef.current !== seq) return null;
        const full = { ...detail, photos: hydratedPhotos };
        setSelectedTripDetail(full);
        return full;
      } catch {
        if (detailSeqRef.current === seq) setSelectedTripDetail(null);
        return null;
      }
    },
    [api, hydratePhotoPreview],
  );

  // Open specific trip detail on S22 (from Home recent trips or S52 completion)
  const openTripDetail = useCallback(
    async (tripOrId) => {
      const tripObj = typeof tripOrId === 'object' && tripOrId ? tripOrId : trips.find((t) => Number(t.id) === Number(tripOrId));
      const id = tripObj?.id ?? (typeof tripOrId === 'number' ? tripOrId : null);
      if (tripObj?.start || tripObj?.startAt) {
        setHistoryMonth(splitKstIso(tripObj.start || tripObj.startAt).month);
      }
      if (id) {
        setSelectedHistoryTripId(id);
        go('S22');
        await loadTripDetailWithPhotos(id);
      } else {
        go('S22');
      }
    },
    [go, loadTripDetailWithPhotos, trips],
  );

  // Select a history trip inside S22 and hydrate its photos
  const selectHistoryTrip = useCallback(
    (tripId) => {
      setSelectedHistoryTripId(tripId);
      loadTripDetailWithPhotos(tripId);
    },
    [loadTripDetailWithPhotos],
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
          setSelectedTripDetail(null);
          go('S57');
        } else {
          setSelectedHistoryTripId(doneTrips[0].id);
          go('S22');
          loadTripDetailWithPhotos(doneTrips[0].id);
        }
      } finally {
        setBusy(false);
      }
    },
    [api, go, historyMonth, loadTripDetailWithPhotos],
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
      if (tab === 'home') go('S02');
      else if (tab === 'reserve') go('S05');
      else if (tab === 'trip') {
        if (runningTrip) go('S15');
        else go('S03');
      } else if (tab === 'history') {
        openHistory(historyMonth);
      }
    },
    [go, historyMonth, openHistory, runningTrip],
  );

  const personalExpenseSummary = useMemo(() => {
    const km =
      tripDraft.km != null
        ? Math.max(0, tripDraft.km)
        : Math.max(0, (tripDraft.odo2 ?? 0) - (tripDraft.odo1 ?? 0));
    return computePersonalExpense({
      km,
      rate: ratePerKm,
      toll: parseNonNegativeInt(expenseForm.toll) ?? 0,
      parking: parseNonNegativeInt(expenseForm.parking) ?? 0,
      daily: parseNonNegativeInt(expenseForm.daily) ?? 0,
      holiday: parseNonNegativeInt(expenseForm.holiday) ?? 0,
      other: parseNonNegativeInt(expenseForm.other) ?? 0,
    });
  }, [expenseForm, ratePerKm, tripDraft.km, tripDraft.odo1, tripDraft.odo2]);

  const allowancePreview = useMemo(() => {
    return computeAllowance({
      dailyRate: parseNonNegativeInt(allowanceForm.dailyRate) ?? 10000,
      holidayRate: parseNonNegativeInt(allowanceForm.holidayRate) ?? 50000,
      isHolidayWork: allowanceForm.isHolidayWork,
    });
  }, [allowanceForm]);

  const allowanceReplacedSummary = useMemo(() => {
    const km =
      tripDraft.km != null
        ? Math.max(0, tripDraft.km)
        : Math.max(0, (tripDraft.odo2 ?? 0) - (tripDraft.odo1 ?? 0));
    return computePersonalExpense({
      km,
      rate: ratePerKm,
      toll: parseNonNegativeInt(expenseForm.toll) ?? 0,
      parking: parseNonNegativeInt(expenseForm.parking) ?? 0,
      daily: allowancePreview.daily,
      holiday: allowancePreview.holiday,
      other: parseNonNegativeInt(expenseForm.other) ?? 0,
    });
  }, [allowancePreview, expenseForm, ratePerKm, tripDraft.km, tripDraft.odo1, tripDraft.odo2]);

  return {
    api,
    screen,
    go,
    returnScreen,
    nowIso,
    activeTab,
    handleTabChange,
    toast,
    showToast,
    loading,
    busy,
    keyboardOpen,
    zoomModal,
    setZoomModal,

    // Home state-driven helpers
    homeState,
    recentSuggestion,
    recentCompletedTrips,
    openArrivalFromHome,
    openReservationDetail,
    startQuickTrip,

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
    vehicleAvailability,
    reserveForm,
    setReserveForm,
    reserveConflict,
    setReserveConflict,
    selectReserveVehicle,
    applyReserveAlternativeSlot,
    applyReserveAlternativeVehicle,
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
    applyEditAlternativeSlot,
    applyEditAlternativeVehicle,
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

    refueled,
    setRefueled,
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
    selectedTripDetail,
    selectHistoryTrip,
    openTripDetail,
    openHistory,

    maintenanceAlerts,
    primaryMaintenanceAlert,

    userById,
    vehicleById,
    projectById,
  };
}
