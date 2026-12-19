// T2 사원·관리자 웹. T0가 <DesktopApp api actor navigate /> 로 붙인다.
// api: createDrive(userId) 결과 객체, 또는 (userId) => 그 객체를 만드는 함수.
//      함수를 주면 S25에서 고른 직원으로 바로 전환한다. 객체만 주면 actor 고정.
// actor: { id, name, dept, role } 또는 null(→ S25 선택 화면).
// navigate: (path) => void. 주소 동기화용(선택).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './desktop.css';
import { DesktopContext, Toasts, Icon, Loading, ErrorBox } from './ui.jsx';
import Entry from './screens/Entry.jsx';
import EmployeeTrips from './screens/EmployeeTrips.jsx';
import ExpensePreview from './screens/ExpensePreview.jsx';
import Reservations from './screens/Reservations.jsx';
import AdminTrips from './screens/AdminTrips.jsx';
import TripReview from './screens/TripReview.jsx';
import LogbookPreview from './screens/LogbookPreview.jsx';
import Settlement from './screens/Settlement.jsx';
import Vehicles from './screens/Vehicles.jsx';
import Maintenance from './screens/Maintenance.jsx';
import Stats from './screens/Stats.jsx';
import AiAgent from './screens/AiAgent.jsx';

// screen id → { 화면, 주소, 메뉴 이름·아이콘, 역할 }. parent가 있으면 그 메뉴가 선택된 것으로 표시.
export const SCREENS = {
  'emp-trips': { C: EmployeeTrips, path: '/employee/trips', menu: '내 운행', icon: 'send', role: 'employee' },
  'emp-expense': { C: ExpensePreview, path: '/employee/expense', role: 'employee', parent: 'emp-trips' },
  'emp-reservations': { C: Reservations, path: '/employee/reservations', menu: '차량 예약', icon: 'car', role: 'employee', props: { mode: 'employee' } },
  'adm-trips': { C: AdminTrips, path: '/admin/trips', menu: '운행기록', icon: 'send', role: 'admin' },
  'adm-trip': { C: TripReview, path: '/admin/trips/:id', role: 'admin', parent: 'adm-trips' },
  'adm-logbook': { C: LogbookPreview, path: '/admin/logbook', role: 'admin', parent: 'adm-trips' },
  'adm-reservations': { C: Reservations, path: '/admin/reservations', menu: '차량 예약', icon: 'car', role: 'admin', props: { mode: 'admin' } },
  'adm-vehicles': { C: Vehicles, path: '/admin/vehicles', menu: '차량 관리', icon: 'car', role: 'admin' },
  'adm-settlement': { C: Settlement, path: '/admin/settlement', menu: '경비 정산', icon: 'wallet', role: 'admin' },
  'adm-maintenance': { C: Maintenance, path: '/admin/maintenance', menu: '정비 관리', icon: 'tool', role: 'admin' },
  'adm-stats': { C: Stats, path: '/admin/stats', menu: '운영 통계', icon: 'chart', role: 'admin' },
  'adm-agent': { C: AiAgent, path: '/admin/agent', menu: 'AI 에이전트', icon: 'doc', role: 'admin' },
};
const HOME = { employee: 'emp-trips', admin: 'adm-trips' };

function pathOf(screen, params = {}) {
  return SCREENS[screen].path.replace(':id', params.id ?? '');
}
function fromPath(pathname) {
  for (const [id, s] of Object.entries(SCREENS)) {
    const re = new RegExp(`^${s.path.replace(':id', '(\\d+)')}/?$`);
    const m = pathname.match(re);
    if (m) return { screen: id, params: m[1] ? { id: Number(m[1]) } : {} };
  }
  return null;
}

// 상단 헤더 + 좌측 메뉴 틀 (S25 포함 모든 화면 공통)
function Shell({ label, onUser, onMobile, nav, children }) {
  return (
    <div className="dk">
      <header className="dk-top">
        <div className="dk-logo"><span aria-hidden="true">//</span> ENScape Drive</div>
        <div className="dk-top-user">
          {onMobile && (
            <a
              href="/m"
              className="dk-btn dk-btn-ghost"
              style={{ height: 38, textDecoration: 'none' }}
              onClick={(e) => {
                e.preventDefault();
                onMobile();
              }}
            >
              모바일 화면 (/m)
            </a>
          )}
          <Icon name="bell" size={22} />
          {onUser
            ? <button type="button" className="dk-top-btn" onClick={onUser} title="화면 선택으로 돌아가기"><Icon name="user" size={22} /><span>{label}</span></button>
            : <span className="dk-top-btn"><Icon name="user" size={22} /><span>{label}</span></span>}
        </div>
      </header>
      <aside className="dk-side">
        <nav className="dk-nav" aria-label="주 메뉴">
          {nav.map(({ id, label: text, icon, on, onClick }) => (
            <button key={id} type="button" className={on ? 'is-on' : ''} aria-current={on ? 'page' : undefined} onClick={onClick}>
              <Icon name={icon} size={20} />{text}
            </button>
          ))}
        </nav>
      </aside>
      <main className="dk-scroll">{children}</main>
    </div>
  );
}

// shortcut: 직원 선택 전 GET /users도 계약상 X-Demo-User가 필요해 참고 시드의 사용자 1로 조회한다. 서버가 무인증 /users를 열면 null로 바꾼다.
const ENTRY_USER = 1;
const EMPTY_LOOKUPS = { loading: true, error: null, users: [], vehicles: [], projects: [] };

// 주소가 있으면 주소 쪽 역할, 없으면 actor.role. 관리자가 아닌 게 분명한 actor는 관리자 화면으로 보내지 않는다.
function startRole(actor, initial) {
  if (initial?.screen?.startsWith('emp')) return 'employee';
  if (initial?.screen?.startsWith('adm')) return actor.role && actor.role !== 'admin' ? 'employee' : 'admin';
  return actor.role === 'admin' ? 'admin' : 'employee';
}

export default function DesktopApp({ api, actor = null, navigate }) {
  const initial = typeof window !== 'undefined' ? fromPath(window.location.pathname) : null;
  const [session, setSession] = useState(() => (actor ? { user: actor, role: startRole(actor, initial) } : null));
  const [route, setRoute] = useState(() => initial && actor ? initial : null);
  const [lookups, setLookups] = useState(EMPTY_LOOKUPS);
  const lookupSeq = useRef(0);
  const [toasts, setToasts] = useState([]);

  useEffect(() => { if (actor) setSession((s) => s ?? { user: actor, role: startRole(actor, null) }); }, [actor]);

  // 브라우저 뒤로·앞으로 가기를 화면에 반영
  useEffect(() => {
    const onPop = () => { const r = fromPath(window.location.pathname); if (r) setRoute(r); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const entryApi = useMemo(() => (typeof api === 'function' ? api(actor?.id ?? ENTRY_USER) : api), [api, actor]);

  const client = useMemo(() => {
    if (!session) return null;
    return typeof api === 'function' ? api(session.user.id) : api;
  }, [api, session]);

  const toast = useCallback((text, tone = 'info') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  const reloadLookups = useCallback(async () => {
    if (!client) return;
    const my = ++lookupSeq.current; // 사용자 전환 뒤 늦게 온 이전 응답은 버린다
    setLookups((l) => ({ ...l, loading: true, error: null }));
    try {
      const [users, vehicles, projects] = await Promise.all([client.get('/users'), client.get('/vehicles'), client.get('/projects')]);
      if (my === lookupSeq.current) setLookups({ loading: false, error: null, users, vehicles, projects });
    } catch (error) { if (my === lookupSeq.current) setLookups((l) => ({ ...l, loading: false, error })); }
  }, [client]);
  useEffect(() => { reloadLookups(); }, [reloadLookups]);

  const go = useCallback((screen, params = {}) => {
    setRoute({ screen, params });
    navigate?.(pathOf(screen, params));
  }, [navigate]);

  function enter(user, role) {
    setLookups(EMPTY_LOOKUPS);
    setSession({ user, role });
    const screen = HOME[role];
    setRoute({ screen, params: {} });
    navigate?.(pathOf(screen));
  }
  function leave() { lookupSeq.current += 1; setLookups(EMPTY_LOOKUPS); setSession(null); setRoute(null); navigate?.('/'); }
  const openMobile = useCallback(() => {
    if (navigate) navigate('/m');
    else if (typeof window !== 'undefined') window.location.assign('/m');
  }, [navigate]);

  const ctx = useMemo(() => {
    const userMap = new Map(lookups.users.map((u) => [u.id, u]));
    const vehicleMap = new Map(lookups.vehicles.map((v) => [v.id, v]));
    const projectMap = new Map(lookups.projects.map((p) => [p.id, p]));
    return { api: client, actor: session?.user, role: session?.role, go, toast, reloadLookups, ...lookups, userMap, vehicleMap, projectMap };
  }, [client, session, go, toast, reloadLookups, lookups]);

  if (!session) {
    return (
      <Shell label="직원 선택 전" nav={[{ id: 'start', label: '시작', icon: 'doc', on: true, onClick: () => {} }]}>
        <div className="dk-content">
          <DesktopContext.Provider value={{ api: entryApi, toast }}>
            <Entry fixedActor={typeof api === 'function' ? null : actor} onEnter={enter} onMobile={openMobile} />
          </DesktopContext.Provider>
        </div>
        <Toasts items={toasts} />
      </Shell>
    );
  }

  const current = route && SCREENS[route.screen]?.role === session.role ? route : { screen: HOME[session.role], params: {} };
  const def = SCREENS[current.screen];
  const menuKey = def.parent || current.screen;
  const nav = Object.entries(SCREENS)
    .filter(([, sc]) => sc.role === session.role && sc.menu)
    .map(([id, sc]) => ({ id, label: sc.menu, icon: sc.icon, on: menuKey === id, onClick: () => go(id) }));
  const Screen = def.C;
  const label = session.role === 'admin' ? 'P&C 관리자' : `${session.user.name} · ${session.user.dept}`;

  return (
    <Shell label={label} onUser={leave} onMobile={openMobile} nav={nav}>
      <div className="dk-content" key={`${current.screen}-${current.params.id ?? ''}`}>
        <DesktopContext.Provider value={ctx}>
          {lookups.error ? <ErrorBox error={lookups.error} onRetry={reloadLookups} />
            : lookups.loading && !lookups.users.length ? <Loading />
              : <Screen params={current.params} {...(def.props || {})} />}
        </DesktopContext.Provider>
      </div>
      <Toasts items={toasts} />
    </Shell>
  );
}
