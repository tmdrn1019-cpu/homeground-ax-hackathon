// S25 사용할 화면 선택 (100명+ 대규모 조직도 대응: 부서·팀 필터 + 통합/초성/다중검색 + 키보드 탐색)
// 권한은 서버가 다시 확인한다.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  ErrorBox,
  Icon,
  Loading,
  Notice,
  Panel,
  PageHead,
  Segmented,
  useDesktop,
} from '../ui.jsx';
import {
  enrichDirectoryUsers,
  filterDirectoryUsers,
  pushRecentUserId,
  readRecentUserIds,
  splitHighlightParts,
} from './entryDirectory.mjs';
import SsoLogin from './SsoLogin.jsx';

const PAGE_STEP = 60;

function HighlightText({ text, tokens }) {
  const parts = splitHighlightParts(text, tokens);
  return parts.map((p, idx) =>
    p.hit ? (
      <mark key={idx} className="dk-hl">{p.text}</mark>
    ) : (
      <span key={idx}>{p.text}</span>
    ),
  );
}

export default function Entry({ fixedActor, onEnter, onMobile }) {
  const { api } = useDesktop();
  const [rawUsers, setRawUsers] = useState(null);
  const [orgChart, setOrgChart] = useState([]);
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);

  const [query, setQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [deptSearch, setDeptSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all'); // 'all' | 'staff' | 'admin'
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);
  const [picked, setPicked] = useState(fixedActor || null);
  const [showDirectory, setShowDirectory] = useState(Boolean(fixedActor));
  const [activeIdx, setActiveIdx] = useState(-1);
  const [recentIds, setRecentIds] = useState(() => readRecentUserIds());

  const searchRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (fixedActor) return undefined;
    let alive = true;
    Promise.all([
      api.get('/users'),
      api.get('/org-chart').catch(() => []),
    ])
      .then(([userList, tree]) => {
        if (!alive) return;
        setRawUsers(Array.isArray(userList) ? userList : []);
        setOrgChart(Array.isArray(tree) ? tree : []);
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(e);
      });
    return () => {
      alive = false;
    };
  }, [api, fixedActor, retry]);

  const enrichedUsers = useMemo(
    () => enrichDirectoryUsers(rawUsers || [], orgChart),
    [rawUsers, orgChart],
  );

  const roleCounts = useMemo(() => {
    let admin = 0;
    let staff = 0;
    for (const u of enrichedUsers) {
      if (u.role === 'admin') admin += 1;
      else staff += 1;
    }
    return { all: enrichedUsers.length, staff, admin };
  }, [enrichedUsers]);

  const filtered = useMemo(
    () => filterDirectoryUsers(enrichedUsers, { query, dept: deptFilter, role: roleFilter }),
    [enrichedUsers, query, deptFilter, roleFilter],
  );

  const visibleDepartments = useMemo(() => {
    const dq = deptSearch.trim().toLowerCase();
    if (!dq) return filtered.departments;
    return filtered.departments.filter(
      (d) =>
        d.dept.toLowerCase().includes(dq) ||
        (d.parentDept && d.parentDept.toLowerCase().includes(dq)),
    );
  }, [filtered.departments, deptSearch]);

  // 상위 본부(parentDept)가 존재하는 다계층 조직도인지 확인
  const groupedDepartments = useMemo(() => {
    const hasHierarchy = visibleDepartments.some((d) => d.parentDept && d.parentDept !== d.dept);
    if (!hasHierarchy) {
      return [{ group: null, items: visibleDepartments }];
    }
    const groups = new Map();
    for (const d of visibleDepartments) {
      const g = d.rootDept || '기타';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(d);
    }
    return [...groups.entries()].map(([group, items]) => ({ group, items }));
  }, [visibleDepartments]);

  const recentUsers = useMemo(() => {
    if (!recentIds.length || !enrichedUsers.length) return [];
    const byId = new Map(enrichedUsers.map((u) => [Number(u.id), u]));
    return recentIds.map((id) => byId.get(Number(id))).filter(Boolean);
  }, [recentIds, enrichedUsers]);

  const shownUsers = useMemo(
    () => filtered.users.slice(0, visibleLimit),
    [filtered.users, visibleLimit],
  );

  useEffect(() => {
    setVisibleLimit(PAGE_STEP);
    setActiveIdx(query.trim() && filtered.users.length > 0 ? 0 : -1);
  }, [query, deptFilter, roleFilter, filtered.users.length]);

  function selectUser(u) {
    setPicked(u);
    const nextRecent = pushRecentUserId(u.id);
    setRecentIds(nextRecent);
  }

  function handleEnterRole(role) {
    if (!picked) return;
    pushRecentUserId(picked.id);
    onEnter(picked, role);
  }

  function resetAllFilters() {
    setQuery('');
    setDeptFilter('ALL');
    setDeptSearch('');
    setRoleFilter('all');
    searchRef.current?.focus();
  }

  function handleSearchKeyDown(e) {
    if (e.key === 'Escape') {
      if (query) {
        e.preventDefault();
        setQuery('');
      }
      return;
    }
    if (!shownUsers.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = Math.min(shownUsers.length - 1, activeIdx < 0 ? 0 : activeIdx + 1);
      setActiveIdx(next);
      listRef.current?.querySelector(`[data-emp-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(0, activeIdx <= 0 ? 0 : activeIdx - 1);
      setActiveIdx(next);
      listRef.current?.querySelector(`[data-emp-idx="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = shownUsers[activeIdx >= 0 ? activeIdx : 0];
      if (target) selectUser(target);
    }
  }

  const hasActiveFilters = Boolean(query.trim() || deptFilter !== 'ALL' || roleFilter !== 'all');
  const adminBlocked = picked && picked.role && picked.role !== 'admin';

  return (
    <>
      <PageHead
        title={showDirectory ? '사용할 화면을 선택하세요' : '로그인'}
        icon="doc"
        actions={(
          <>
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
          </>
        )}
      >
        <p className="dk-muted" style={{ margin: '6px 0 0', fontSize: 14 }}>
          {showDirectory
            ? '부서·팀을 선택하거나 이름·팀명·초성(예: ㄱㅊㅅ)으로 직원을 빠르게 찾은 뒤 화면으로 이동하세요.'
            : '사내 계정(사번)으로 로그인하면 내 역할에 맞는 화면으로 바로 이동합니다.'}
        </p>
      </PageHead>

      {!showDirectory && (
        <SsoLogin
          users={rawUsers}
          onEnter={(u, role) => { pushRecentUserId(u.id); onEnter(u, role); }}
          onSkip={() => setShowDirectory(true)}
        />
      )}

      {showDirectory && (<>

      {!fixedActor && (
        <Panel className="dk-entry-panel">
          {/* 상단 통합 검색 + 역할 필터 */}
          <div className="dk-entry-top">
            <div className="dk-entry-search-wrap">
              <span className="dk-entry-search-icon" aria-hidden="true">
                <Icon name="search" size={18} />
              </span>
              <input
                ref={searchRef}
                type="text"
                className="dk-entry-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="부서, 본부, 팀, 이름 또는 초성 검색 (예: 개발팀, P&C, 홍길동, ㅎㄱㄷ)"
                aria-label="부서, 팀, 이름 통합 검색"
                autoFocus
              />
              {query && (
                <button
                  type="button"
                  className="dk-entry-clear-btn"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                  aria-label="검색어 지우기"
                >
                  지우기
                </button>
              )}
            </div>

            <Segmented
              value={roleFilter}
              onChange={(next) => {
                setRoleFilter(next);
                setDeptFilter('ALL');
              }}
              options={[
                ['all', `전체 (${roleCounts.all})`],
                ['staff', `일반 사원 (${roleCounts.staff})`],
                ['admin', `관리자 (${roleCounts.admin})`],
              ]}
            />
          </div>

          {/* 최근 선택 빠른 칩 (검색어 없을 때) */}
          {!query && recentUsers.length > 0 && (
            <div className="dk-entry-recent">
              <span className="dk-entry-recent-label">최근 선택</span>
              <div className="dk-entry-recent-chips">
                {recentUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className={`dk-entry-chip ${picked?.id === u.id ? 'is-on' : ''}`}
                    onClick={() => selectUser(u)}
                  >
                    <span>{u.name}</span>
                    <span className="dk-entry-chip-dept">{u.dept}</span>
                    {u.role === 'admin' && <span className="dk-entry-chip-role">관리자</span>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 메인 2-패널 조직도 디렉터리 (좌: 부서·팀 필터 / 우: 직원 선택 목록) */}
          {error ? (
            <ErrorBox
              error={error}
              onRetry={() => {
                setError(null);
                setRawUsers(null);
                setRetry((n) => n + 1);
              }}
            />
          ) : !rawUsers ? (
            <Loading text="조직도 및 직원 목록을 불러오는 중" />
          ) : (
            <div className="dk-entry-dir">
              {/* 좌측: 부서/팀 필터 사이드바 */}
              <div className="dk-entry-depts" aria-label="부서 및 팀 필터">
                <div className="dk-entry-pane-head">
                  <span>부서 · 팀</span>
                  <span className="dk-muted" style={{ fontSize: 12 }}>
                    {filtered.departments.length}개
                  </span>
                </div>

                {filtered.departments.length >= 8 && (
                  <div className="dk-entry-dept-search">
                    <input
                      type="text"
                      value={deptSearch}
                      onChange={(e) => setDeptSearch(e.target.value)}
                      placeholder="부서·팀명 필터"
                      aria-label="부서 또는 팀명 필터"
                    />
                  </div>
                )}

                <div className="dk-entry-dept-list" role="listbox" aria-label="부서 목록">
                  <button
                    type="button"
                    role="option"
                    aria-selected={filtered.effectiveDept === 'ALL'}
                    className={`dk-entry-dept-btn ${filtered.effectiveDept === 'ALL' ? 'is-on' : ''}`}
                    onClick={() => setDeptFilter('ALL')}
                  >
                    <span className="dk-entry-dept-name">전체 부서</span>
                    <span className="dk-entry-dept-count">{filtered.totalMatchingQuery}</span>
                  </button>

                  {groupedDepartments.map(({ group, items }) => (
                    <div key={group || 'flat'} className="dk-entry-dept-group">
                      {group && <div className="dk-entry-dept-group-title">{group}</div>}
                      {items.map((d) => (
                        <button
                          key={d.dept}
                          type="button"
                          role="option"
                          aria-selected={filtered.effectiveDept === d.dept}
                          className={`dk-entry-dept-btn ${filtered.effectiveDept === d.dept ? 'is-on' : ''}`}
                          onClick={() => setDeptFilter(d.dept)}
                        >
                          <span className="dk-entry-dept-name">
                            <HighlightText text={d.dept} tokens={filtered.tokens} />
                          </span>
                          <span className="dk-entry-dept-count">{d.count}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>

              {/* 우측: 직원 선택 카드 그리드 */}
              <div className="dk-entry-users">
                <div className="dk-entry-pane-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>
                      {filtered.effectiveDept === 'ALL' ? '전체 직원' : filtered.effectiveDept}
                    </span>
                    <Badge tone="info">{filtered.users.length}명</Badge>
                    {query.trim() && (
                      <span className="dk-muted" style={{ fontSize: 12 }}>
                        “{query.trim()}” 검색 결과{filtered.autoBroadened ? ' (전체 부서 확장)' : ''}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {!hasActiveFilters && (
                      <span className="dk-muted" style={{ fontSize: 12 }}>↑↓ 이동 · Enter 선택</span>
                    )}
                    {hasActiveFilters && (
                      <button
                        type="button"
                        className="dk-op-link-btn"
                        onClick={resetAllFilters}
                      >
                        필터 초기화
                      </button>
                    )}
                  </div>
                </div>

                {shownUsers.length === 0 ? (
                  <div className="dk-entry-empty">
                    <p style={{ margin: 0, fontWeight: 650, color: 'var(--title)' }}>
                      조건에 맞는 직원이 없습니다.
                    </p>
                    <p className="dk-muted" style={{ margin: '4px 0 12px', fontSize: 13 }}>
                      부서 필터를 ‘전체 부서’로 바꾸거나 다른 이름·팀명·초성으로 검색해 보세요.
                    </p>
                    {hasActiveFilters && (
                      <Button variant="secondary" className="dk-btn-sm" onClick={resetAllFilters}>
                        전체 직원 보기
                      </Button>
                    )}
                  </div>
                ) : (
                  <div
                    ref={listRef}
                    className="dk-entry-user-grid"
                    role="listbox"
                    aria-label="직원 목록"
                  >
                    {shownUsers.map((u, idx) => {
                      const isSelected = picked?.id === u.id;
                      const isActive = idx === activeIdx;
                      const initial = (u.name || '?').slice(0, 1);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          data-emp-idx={idx}
                          role="option"
                          aria-selected={isSelected}
                          className={`dk-emp-card ${isSelected ? 'is-on' : ''} ${isActive ? 'is-active' : ''}`}
                          onClick={() => selectUser(u)}
                        >
                          <span className="dk-emp-avatar" aria-hidden="true">
                            {isSelected ? <Icon name="check" size={16} /> : initial}
                          </span>
                          <span className="dk-emp-info">
                            <span className="dk-emp-name-row">
                              <span className="dk-emp-name">
                                <HighlightText text={u.name} tokens={filtered.tokens} />
                              </span>
                              {u.isHomonym && (
                                <span className="dk-emp-code">
                                  {u.employee_code || `#${u.id}`}
                                </span>
                              )}
                            </span>
                            <span className="dk-emp-dept">
                              <HighlightText
                                text={u.parentDept && u.parentDept !== u.dept ? `${u.parentDept} · ${u.dept}` : u.dept}
                                tokens={filtered.tokens}
                              />
                            </span>
                          </span>
                          {u.role === 'admin' && (
                            <span className="dk-emp-admin-tag">관리자</span>
                          )}
                        </button>
                      );
                    })}

                    {filtered.users.length > shownUsers.length && (
                      <div className="dk-entry-more">
                        <Button
                          variant="secondary"
                          className="dk-btn-sm"
                          onClick={() => setVisibleLimit((n) => n + PAGE_STEP)}
                        >
                          직원 더 보기 (+{filtered.users.length - shownUsers.length}명)
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 선택한 직원 확인 바 */}
          <div className={`dk-entry-selected-bar ${picked ? 'has-user' : ''}`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Icon name="users" size={18} />
              <span className="dk-muted" style={{ fontSize: 14 }}>선택한 직원</span>
              {picked ? (
                <>
                  <strong style={{ fontSize: 16, color: 'var(--primary)' }}>
                    {picked.name} · {picked.dept}
                  </strong>
                  <Badge tone={picked.role === 'admin' ? 'info' : 'neutral'}>
                    {picked.role === 'admin' ? 'P&C 관리자 권한' : '일반 사원'}
                  </Badge>
                </>
              ) : (
                <span style={{ fontWeight: 650, color: 'var(--muted)' }}>
                  위 목록에서 본인의 부서와 이름을 선택해 주세요
                </span>
              )}
            </div>

            {picked && (
              <Button variant="ghost" className="dk-btn-sm" onClick={() => setPicked(null)}>
                선택 해제
              </Button>
            )}
          </div>
        </Panel>
      )}

      {/* 역할별 진입 카드 */}
      <div className="dk-grid dk-grid-2">
        <Panel className="dk-role-card" title="일반 사원" icon="doc">
          <p className="dk-muted">개인차량 경비를 확인하고 법인차량을 예약합니다.</p>
          <Button variant="primary" disabled={!picked} onClick={() => handleEnterRole('employee')}>
            사원 화면으로
          </Button>
        </Panel>

        <Panel
          className="dk-role-card"
          title="P&C 관리자"
          icon="doc"
          actions={picked?.role === 'admin' && <Badge tone="info">관리자 계정</Badge>}
        >
          <p className="dk-muted">운행 증빙을 검토하고 회사 양식 출력·월간 운영비를 관리합니다.</p>
          {adminBlocked && (
            <Notice tone="warning">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <span>선택한 직원은 관리자 권한이 없습니다.</span>
                {roleCounts.admin > 0 && (
                  <Button
                    variant="secondary"
                    className="dk-btn-sm"
                    onClick={() => {
                      setRoleFilter('admin');
                      setDeptFilter('ALL');
                      setQuery('');
                    }}
                  >
                    관리자 계정만 보기 ({roleCounts.admin}명)
                  </Button>
                )}
              </div>
            </Notice>
          )}
          <Button
            variant="primary"
            disabled={!picked || adminBlocked}
            onClick={() => handleEnterRole('admin')}
          >
            관리자 화면으로
          </Button>
        </Panel>
      </div>

      <p className="dk-muted" style={{ margin: 0, fontSize: 13 }}>
        데모용 직원 선택입니다. 권한은 서버가 다시 확인합니다.
      </p>
      </>)}
    </>
  );
}
