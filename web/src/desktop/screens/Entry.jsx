// S25 사용할 화면 선택. 데모용 직원 선택이며 권한은 서버가 다시 확인한다.
import { useEffect, useState } from 'react';
import { useDesktop, PageHead, Panel, Button, Field, Input, Notice, Loading, ErrorBox, Badge, KV } from '../ui.jsx';

export default function Entry({ fixedActor, onEnter, onMobile }) {
  const { api } = useDesktop();
  const [q, setQ] = useState('');
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [picked, setPicked] = useState(fixedActor || null);

  useEffect(() => {
    if (fixedActor) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      api.get(`/users?q=${encodeURIComponent(q.trim())}`).then((u) => { if (alive) { setUsers(u); setError(null); } }).catch((e) => alive && setError(e));
    }, 150);
    return () => { alive = false; clearTimeout(t); };
  }, [api, q, fixedActor, retry]);

  const adminBlocked = picked && picked.role && picked.role !== 'admin';

  return (
    <>
      <PageHead
        title="사용할 화면을 선택하세요"
        icon="doc"
        actions={(
          <a
            href="/m"
            className="dk-btn dk-btn-secondary"
            style={{ height: 38, textDecoration: 'none' }}
            onClick={(e) => {
              if (onMobile) {
                e.preventDefault();
                onMobile();
              }
            }}
          >
            모바일 화면 (/m)
          </a>
        )}
      />
      {!fixedActor && (
        <Panel>
          <Field label="이름 또는 부서 검색" icon="search">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 데모A, 개발팀" autoFocus />
          </Field>
          {error ? <ErrorBox error={error} onRetry={() => { setError(null); setUsers(null); setRetry((n) => n + 1); }} /> : !users ? <Loading /> : users.length === 0 ? <Notice tone="info">검색 결과가 없습니다</Notice> : (
            <div className="dk-pick-list" role="listbox" aria-label="직원 목록">
              {users.map((u) => (
                <button key={u.id} type="button" className={`dk-pick ${picked?.id === u.id ? 'is-on' : ''}`} role="option" aria-selected={picked?.id === u.id} onClick={() => setPicked(u)}>
                  {u.name} · {u.dept}
                </button>
              ))}
            </div>
          )}
          <KV items={[['선택한 직원', picked ? `${picked.name} · ${picked.dept}` : '선택 전', 'users']]} />
        </Panel>
      )}
      <div className="dk-grid dk-grid-2">
        <Panel className="dk-role-card" title="일반 사원" icon="doc">
          <p className="dk-muted">개인차량 경비를 확인하고 법인차량을 예약합니다.</p>
          <Button variant="primary" disabled={!picked} onClick={() => onEnter(picked, 'employee')}>사원 화면으로</Button>
        </Panel>
        <Panel className="dk-role-card" title="P&C 관리자" icon="doc" actions={picked?.role === 'admin' && <Badge tone="info">관리자 계정</Badge>}>
          <p className="dk-muted">운행 증빙을 검토하고 회사 양식으로 출력합니다.</p>
          {adminBlocked && <Notice tone="warning">선택한 직원은 관리자 권한이 없습니다. 서버가 요청을 거절합니다.</Notice>}
          <Button variant="primary" disabled={!picked || adminBlocked} onClick={() => onEnter(picked, 'admin')}>관리자 화면으로</Button>
        </Panel>
      </div>
      <p className="dk-muted" style={{ margin: 0 }}>데모용 직원 선택입니다. 권한은 서버가 다시 확인합니다.</p>
    </>
  );
}
