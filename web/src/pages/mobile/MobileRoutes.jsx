import { useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { get } from '../../api.js';
import MobileHome from './MobileHome.jsx';
import MobileStart from './MobileStart.jsx';
import MobileArrive from './MobileArrive.jsx';
import MobileNewVehicle from './MobileNewVehicle.jsx';
import ReservationsPage from '../reservations/ReservationsPage.jsx';
import { STORAGE_USER_KEY } from './mobileUtils.js';
import './mobile.css';

function getPageHeader(pathname) {
  if (pathname.startsWith('/m/start')) return { title: '운행 출발', backTo: '/m' };
  if (pathname.startsWith('/m/arrive')) return { title: '운행 도착', backTo: '/m' };
  if (pathname.startsWith('/m/vehicles/new')) return { title: '개인차량 등록', backTo: '/m/start' };
  return { title: '차량 운행', backTo: null };
}

export default function MobileRoutes() {
  const location = useLocation();
  const navigate = useNavigate();

  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState('');
  const [selectedUserId, setSelectedUserId] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_USER_KEY) || '';
    } catch {
      return '';
    }
  });
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingUsers(true);
    get('/api/users')
      .then((list) => {
        if (!active) return;
        setUsers(list);
        if (selectedUserId && !list.some((u) => String(u.id) === String(selectedUserId))) {
          setSelectedUserId('');
        }
      })
      .catch((err) => {
        if (active) setUsersError(err.message || '사용자 목록을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const currentUser = useMemo(
    () => users.find((u) => String(u.id) === String(selectedUserId)) || null,
    [users, selectedUserId],
  );

  function selectUser(user) {
    setSelectedUserId(String(user.id));
    setPickerOpen(false);
    try {
      window.localStorage.setItem(STORAGE_USER_KEY, String(user.id));
    } catch {
      // ignore storage errors
    }
  }

  const header = getPageHeader(location.pathname);

  if (loadingUsers) {
    return (
      <main className="m page-shell m-app">
        <header className="m-topbar">
          <h1 className="m-topbar-title">차량 운행</h1>
        </header>
        <section className="panel">
          <div className="m-empty">불러오는 중...</div>
        </section>
      </main>
    );
  }

  if (usersError) {
    return (
      <main className="m page-shell m-app">
        <header className="m-topbar">
          <h1 className="m-topbar-title">차량 운행</h1>
        </header>
        <section className="panel m-stack-md">
          <div className="m-alert danger">{usersError}</div>
          <button
            type="button"
            className="btn btn-secondary btn-full"
            onClick={() => window.location.reload()}
          >
            다시 시도
          </button>
        </section>
      </main>
    );
  }

  if (!currentUser) {
    return (
      <main className="m page-shell m-app">
        <header className="m-topbar">
          <h1 className="m-topbar-title">사용자 선택</h1>
        </header>
        <section className="panel m-stack-md">
          <h2 className="m-section-title">운행할 직원을 선택해 주세요</h2>
          <div className="m-user-list">
            {users.map((u) => (
              <button
                key={u.id}
                type="button"
                className="m-user-option"
                onClick={() => selectUser(u)}
              >
                <span>{u.name}</span>
                <span className="m-muted">{u.department}</span>
              </button>
            ))}
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="m page-shell m-app">
      <header className="m-topbar">
        <div className="m-topbar-left">
          {header.backTo && (
            <button
              type="button"
              className="m-back-btn"
              onClick={() => navigate(header.backTo)}
            >
              뒤로
            </button>
          )}
          <h1 className="m-topbar-title">{header.title}</h1>
        </div>

        <button
          type="button"
          className="m-user-chip"
          onClick={() => setPickerOpen(true)}
          aria-label="사용자 변경"
        >
          <span className="m-user-chip-name">{currentUser.name}</span>
          {currentUser.department && (
            <span className="m-user-chip-dept">{currentUser.department}</span>
          )}
        </button>
      </header>

      <Routes>
        <Route index element={<MobileHome user={currentUser} />} />
        <Route path="start" element={<MobileStart user={currentUser} />} />
        <Route path="arrive/:id" element={<MobileArrive user={currentUser} />} />
        <Route path="vehicles/new" element={<MobileNewVehicle user={currentUser} />} />
        <Route path="reservations" element={<ReservationsPage mode="mobile" user={currentUser} />} />
        <Route path="*" element={<Navigate to="/m" replace />} />
      </Routes>

      {pickerOpen && (
        <div className="m-modal-backdrop" onClick={() => setPickerOpen(false)}>
          <div className="m-modal m-stack-md" onClick={(e) => e.stopPropagation()}>
            <div className="m-modal-head" style={{ marginBottom: 0 }}>
              <h2 className="m-subtitle">사용자 변경</h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setPickerOpen(false)}
              >
                닫기
              </button>
            </div>
            <div className="m-user-list">
              {users.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className={`m-user-option ${u.id === currentUser.id ? 'is-selected' : ''}`}
                  onClick={() => selectUser(u)}
                >
                  <span>{u.name}</span>
                  <span className="m-muted">{u.department}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
