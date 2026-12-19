import { Link, Navigate, Route, Routes } from 'react-router-dom';

function Placeholder({ title }) {
  return (
    <section className="panel">
      <h1 className="page-title">{title}</h1>
    </section>
  );
}

function RoleHome() {
  return (
    <main className="role-home">
      <section className="panel role-card">
        <h1 className="page-title">법인차량 운행관리</h1>
        <div className="role-actions">
          <Link to="/employee" className="btn btn-primary">
            일반 사원
          </Link>
          <Link to="/admin" className="btn btn-secondary">
            관리자
          </Link>
        </div>
      </section>
    </main>
  );
}

function MobileRoutes() {
  return (
    <main className="m page-shell">
      <Routes>
        <Route index element={<Placeholder title="모바일 운행" />} />
        {/* T2/T3: web/src/pages/mobile/ 화면을 여기에 추가 */}
      </Routes>
    </main>
  );
}

function EmployeeRoutes() {
  return (
    <main className="page-shell">
      <Routes>
        <Route index element={<Placeholder title="일반 사원" />} />
        {/* T3/T4: web/src/pages/employee/ 화면을 여기에 추가 */}
      </Routes>
    </main>
  );
}

function AdminRoutes() {
  return (
    <main className="page-shell">
      <Routes>
        <Route index element={<Placeholder title="관리자" />} />
        {/* T3/T4: web/src/pages/admin/ 화면을 여기에 추가 */}
      </Routes>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<RoleHome />} />
      <Route path="/m/*" element={<MobileRoutes />} />
      <Route path="/employee/*" element={<EmployeeRoutes />} />
      <Route path="/admin/*" element={<AdminRoutes />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
