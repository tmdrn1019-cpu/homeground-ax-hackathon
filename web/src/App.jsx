import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createDrive } from './api.js';

// Auto-discover team modules without failing dev/build when absent.
// Team 1 owns web/src/mobile/index.jsx; Team 2 owns web/src/desktop/index.jsx.
const mobileModules = import.meta.glob('./mobile/index.{jsx,js}');
const desktopModules = import.meta.glob('./desktop/index.{jsx,js}');

const STORAGE_ACTOR_KEY = 'drive_selected_actor_id';

function IconDoc({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="13" y2="17" />
    </svg>
  );
}

function IconSearch({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function IconUsers({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function IconBell({ size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function IconUser({ size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function IconPhone({ size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6" y="2" width="12" height="20" rx="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  );
}

function IconEdit({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  );
}

function useRoutePath() {
  const [pathname, setPathname] = useState(() => window.location.pathname || '/');

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to, options = {}) => {
    const target = typeof to === 'string' && to.startsWith('/') ? to : `/${to || ''}`;
    if (options.replace) {
      window.history.replaceState({}, '', target);
    } else {
      window.history.pushState({}, '', target);
    }
    setPathname(window.location.pathname || '/');
  }, []);

  return { pathname, navigate };
}

function useDynamicModule(globMap) {
  const loader = useMemo(() => {
    const entries = Object.values(globMap);
    return entries.length > 0 ? entries[0] : null;
  }, [globMap]);

  const [Component, setComponent] = useState(null);
  const [loading, setLoading] = useState(Boolean(loader));
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    if (!loader) {
      setComponent(null);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    loader()
      .then((mod) => {
        if (active) {
          setComponent(() => mod.default || null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [loader]);

  return { Component, loading, error, available: Boolean(loader) };
}

function ShellFrame({ actor, navigate, activeNav, children }) {
  return (
    <div className="drive-shell">
      <header className="drive-topbar">
        <button type="button" className="drive-logo" onClick={() => navigate('/')}>
          <span>// ENScape Drive</span>
        </button>
        <div className="drive-topbar-right">
          <button type="button" className="drive-icon-btn" title="알림" onClick={() => navigate('/admin')}>
            <IconBell />
          </button>
          <button type="button" className="drive-icon-btn" title="사용자" onClick={() => navigate('/')}>
            <IconUser />
          </button>
          <span>{actor ? `${actor.name} · ${actor.dept}` : '직원 선택 전'}</span>
        </div>
      </header>
      <div className="drive-body">
        <aside className="drive-sidebar">
          <button
            type="button"
            className={`drive-nav-item ${activeNav === 'home' ? 'active' : ''}`}
            onClick={() => navigate('/')}
          >
            <IconDoc size={16} />
            <span>시작</span>
          </button>
          <button
            type="button"
            className={`drive-nav-item ${activeNav === 'mobile' ? 'active' : ''}`}
            onClick={() => navigate('/m')}
          >
            <IconPhone size={16} />
            <span>모바일</span>
          </button>
        </aside>
        <main className="drive-main">{children}</main>
      </div>
    </div>
  );
}

function ModuleFallback({ area, expectedFile, pathname, actor, health, navigate }) {
  return (
    <ShellFrame actor={actor} navigate={navigate} activeNav={area === 'mobile' ? 'mobile' : 'home'}>
      <h1 className="drive-page-title">
        <IconDoc size={22} />
        <span>{area === 'mobile' ? '모바일 운행 기록 (T1 연동 대기)' : '웹 사원·관리자 화면 (T2 연동 대기)'}</span>
      </h1>

      <section className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="meta-row">
          <span className="badge badge-info">경로: {pathname}</span>
          {health?.ok ? (
            <span className="badge badge-success">API 정상 · DB 연결됨 · OCR: {health.ocr?.provider}</span>
          ) : (
            <span className="badge badge-warning">서버 상태 확인 중</span>
          )}
        </div>

        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--color-text)' }}>
          공통 프로젝트 쉘과 백엔드 REST API가 정상 동작 중입니다. 담당 브랜치에서{' '}
          <span className="code-inline">{expectedFile}</span>에{' '}
          <span className="code-inline">
            export default function {area === 'mobile' ? 'MobileApp' : 'DesktopApp'}({'{ api, actor, navigate }'})
          </span>
          을(를) 추가하면 이 경로에 자동으로 마운트됩니다.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
            시작 화면으로
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/m')}>
            모바일 (/m)
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/employee')}>
            일반 사원 (/employee)
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/admin')}>
            관리자 (/admin)
          </button>
        </div>
      </section>
    </ShellFrame>
  );
}

export default function App() {
  const { pathname, navigate } = useRoutePath();
  const [users, setUsers] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [actorId, setActorId] = useState(() => {
    const saved = Number(window.localStorage.getItem(STORAGE_ACTOR_KEY));
    return Number.isSafeInteger(saved) && saved > 0 ? saved : 1;
  });
  const [health, setHealth] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const api = useMemo(() => createDrive(actorId), [actorId]);

  useEffect(() => {
    window.localStorage.setItem(STORAGE_ACTOR_KEY, String(actorId));
  }, [actorId]);

  useEffect(() => {
    let active = true;
    Promise.all([api.get('/users'), api.get('/health')])
      .then(([userList, healthData]) => {
        if (!active) return;
        setUsers(Array.isArray(userList) ? userList : []);
        setHealth(healthData);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err.userMessage || err.message);
      });
    return () => {
      active = false;
    };
  }, [api]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.dept.toLowerCase().includes(q) ||
        (u.employee_code && u.employee_code.toLowerCase().includes(q))
    );
  }, [users, searchQuery]);

  const actor = useMemo(() => {
    return (
      users.find((u) => Number(u.id) === Number(actorId)) ||
      users[0] || { id: actorId, name: '데모A', dept: '개발팀', role: 'staff' }
    );
  }, [users, actorId]);

  const isMobileRoute = pathname === '/m' || pathname.startsWith('/m/');
  const isDesktopRoute =
    pathname === '/employee' ||
    pathname.startsWith('/employee/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/');

  const mobileMod = useDynamicModule(mobileModules);
  const desktopMod = useDynamicModule(desktopModules);

  const handleSelectActor = (id) => {
    setActorId(id);
  };

  if (isMobileRoute) {
    if (mobileMod.loading) {
      return (
        <ShellFrame actor={actor} navigate={navigate} activeNav="mobile">
          <div className="glass-panel">모바일 화면을 불러오는 중입니다...</div>
        </ShellFrame>
      );
    }
    if (mobileMod.Component) {
      const MobileApp = mobileMod.Component;
      return (
        <MobileApp
          api={api}
          actor={actor}
          navigate={navigate}
          users={users}
          setActor={handleSelectActor}
          pathname={pathname}
        />
      );
    }
    return (
      <ModuleFallback
        area="mobile"
        expectedFile="web/src/mobile/index.jsx"
        pathname={pathname}
        actor={actor}
        health={health}
        navigate={navigate}
      />
    );
  }

  if (isDesktopRoute) {
    if (desktopMod.loading) {
      return (
        <ShellFrame actor={actor} navigate={navigate} activeNav="home">
          <div className="glass-panel">웹 화면을 불러오는 중입니다...</div>
        </ShellFrame>
      );
    }
    if (desktopMod.Component) {
      const DesktopApp = desktopMod.Component;
      return (
        <DesktopApp
          api={api}
          actor={actor}
          navigate={navigate}
          users={users}
          setActor={handleSelectActor}
          pathname={pathname}
        />
      );
    }
    return (
      <ModuleFallback
        area="desktop"
        expectedFile="web/src/desktop/index.jsx"
        pathname={pathname}
        actor={actor}
        health={health}
        navigate={navigate}
      />
    );
  }

  // Root Route '/' — Matches S25.png (사용할 화면을 선택하세요)
  return (
    <ShellFrame actor={actor} navigate={navigate} activeNav="home">
      <h1 className="drive-page-title">
        <IconDoc size={22} />
        <span>사용할 화면을 선택하세요</span>
      </h1>

      <section className="glass-panel">
        <label className="search-label" htmlFor="actor-search-input">
          <IconSearch size={15} />
          <span>이름 또는 부서 검색</span>
        </label>
        <div className="search-input-wrap">
          <input
            id="actor-search-input"
            className="search-input"
            type="text"
            placeholder="이름 또는 부서 입력"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <span className="search-input-icon">
            <IconEdit size={15} />
          </span>
        </div>

        {loadError && (
          <div style={{ marginTop: 10 }}>
            <span className="badge badge-danger">{loadError}</span>
          </div>
        )}

        <div className="actor-list">
          {filteredUsers.map((u) => (
            <button
              key={u.id}
              type="button"
              className={`actor-chip ${Number(u.id) === Number(actor.id) ? 'selected' : ''}`}
              onClick={() => handleSelectActor(u.id)}
            >
              {u.name} · {u.dept}
              {u.role === 'admin' ? ' (관리자)' : ''}
            </button>
          ))}
        </div>

        <div className="selected-row">
          <span className="selected-row-label">
            <IconUsers size={16} />
            <span>선택한 직원</span>
          </span>
          <span className="selected-row-value">
            {actor.name} · {actor.dept}
          </span>
        </div>
      </section>

      <section className="role-grid-2">
        <article className="glass-panel role-card">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h2 className="role-card-title">
              <IconDoc size={17} />
              <span>일반 사원</span>
            </h2>
            <p className="role-card-desc">개인차량 경비를 확인하고 법인차량을 예약합니다.</p>
          </div>
          <button type="button" className="btn btn-primary btn-full" onClick={() => navigate('/employee')}>
            사원 화면으로
          </button>
        </article>

        <article className="glass-panel role-card">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h2 className="role-card-title">
              <IconDoc size={17} />
              <span>P&amp;C 관리자</span>
            </h2>
            <p className="role-card-desc">운행 증빙을 검토하고 회사 양식으로 출력합니다.</p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => {
              const adminUser = users.find((u) => u.role === 'admin');
              if (actor.role !== 'admin' && adminUser) {
                handleSelectActor(adminUser.id);
              }
              navigate('/admin');
            }}
          >
            관리자 화면으로
          </button>
        </article>
      </section>

      <section className="glass-panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div className="meta-row">
          <IconPhone size={16} />
          <strong style={{ color: 'var(--color-text)' }}>모바일 운행 기록</strong>
          <span>계기판 촬영 · 출발/도착 등록 · 차량 예약 (/m)</span>
          {health?.ok && <span className="badge badge-success">API 정상</span>}
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => navigate('/m')}>
          모바일 화면으로
        </button>
      </section>
    </ShellFrame>
  );
}
