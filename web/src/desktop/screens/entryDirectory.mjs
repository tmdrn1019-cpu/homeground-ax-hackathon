// S25 시작 화면(100명+ 대규모 조직도 대응) 부서·팀 필터링 및 스마트 검색 순수 로직
// 지원: 부서/본부/팀/이름/사번/역할 통합 검색, 다중 키워드(공백 AND), 한글 초성 검색(예: ㄱㅊㅅ), 관련도 정렬, 동명이인 구분.

const CHOSUNG = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
  'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];
const CHOSUNG_SET = new Set(CHOSUNG);
const RECENT_KEY = 'drive_entry_recent_user_ids_v1';

export function extractChosung(text) {
  let out = '';
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      out += CHOSUNG[Math.floor((code - 0xac00) / 588)];
    } else if (CHOSUNG_SET.has(ch)) {
      out += ch;
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
    }
  }
  return out;
}

export function isChosungQuery(token) {
  if (!token) return false;
  for (const ch of token) {
    if (!CHOSUNG_SET.has(ch)) return false;
  }
  return true;
}

// org-chart 트리에서 각 부서(DeptName)의 상위 본부명(parentDept / divisionGroup)과 표시 순서를 추출한다.
export function buildOrgHierarchyMap(orgChart = []) {
  const infoByDept = new Map();
  let order = 0;

  function pickDivisionGroup(ancestors, selfName) {
    // 최상위 회사명/대표이사/사업총괄 같은 단일 래퍼 대신 '본부/연구소/실' 또는 직속 상위를 그룹 헤더로 선택
    const meaningful = ancestors.filter(
      (a) => !/^\(주\)|대표이사|사업총괄/i.test(a),
    );
    const division = meaningful.find((a) => /본부|연구소|사업부|센터/i.test(a));
    if (division) return division;
    if (meaningful.length > 0) return meaningful[0];
    if (ancestors.length > 0) return ancestors[ancestors.length - 1];
    return selfName;
  }

  function walk(nodes, ancestors = []) {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      const name = String(node?.DeptName || '').trim();
      if (!name) continue;
      const parentDept = ancestors.length > 0 ? ancestors[ancestors.length - 1] : null;
      const divisionGroup = pickDivisionGroup(ancestors, name);
      const fullPath = [...ancestors, name].join(' > ');
      if (!infoByDept.has(name)) {
        infoByDept.set(name, {
          dept: name,
          parentDept,
          rootDept: divisionGroup,
          fullPath,
          depth: ancestors.length,
          order: order++,
        });
      }
      if (Array.isArray(node?.children) && node.children.length > 0) {
        walk(node.children, [...ancestors, name]);
      }
    }
  }

  walk(orgChart, []);
  return infoByDept;
}

// 직원 목록에 조직 계층 정보, 검색용 정규화 필드, 동명이인 여부를 부여한다.
export function enrichDirectoryUsers(users = [], orgChart = []) {
  const orgMap = buildOrgHierarchyMap(orgChart);
  const nameCounts = new Map();
  for (const u of users) {
    const n = String(u?.name || '').trim();
    nameCounts.set(n, (nameCounts.get(n) || 0) + 1);
  }

  return users.map((u) => {
    const name = String(u?.name || '').trim();
    const dept = String(u?.dept || '').trim() || '소속미정';
    const empCode = String(u?.employee_code || '').trim();
    const orgInfo = orgMap.get(dept) || null;
    const parentDept = orgInfo?.parentDept || null;
    const fullPath = orgInfo?.fullPath || dept;
    const roleLabel = u?.role === 'admin' ? '관리자 P&C' : '일반 사원';

    return {
      ...u,
      name,
      dept,
      parentDept,
      rootDept: orgInfo?.rootDept || dept,
      fullPath,
      orgOrder: orgInfo?.order ?? 999999,
      isHomonym: (nameCounts.get(name) || 0) > 1,
      _nameLower: name.toLowerCase(),
      _deptLower: dept.toLowerCase(),
      _pathLower: fullPath.toLowerCase(),
      _codeLower: empCode.toLowerCase(),
      _roleLower: roleLabel.toLowerCase(),
      _nameChosung: extractChosung(name),
      _deptChosung: extractChosung(fullPath),
    };
  });
}

function scoreTokenForUser(u, token) {
  if (!token) return 1;
  const t = token.toLowerCase();
  const chosungMode = isChosungQuery(t);

  if (u._nameLower === t) return 100;
  if (u._nameLower.startsWith(t)) return 92;
  if (chosungMode && u._nameChosung.startsWith(t)) return 88;
  if (u._deptLower === t) return 84;
  if (u._deptLower.startsWith(t)) return 78;
  if (u._nameLower.includes(t)) return 74;
  if (chosungMode && u._nameChosung.includes(t)) return 70;
  if (u._deptLower.includes(t)) return 64;
  if (u._pathLower.includes(t)) return 58;
  if (chosungMode && u._deptChosung.includes(t)) return 54;
  if (u._codeLower && u._codeLower.includes(t)) return 52;
  if (u._roleLower.includes(t)) return 40;
  return 0;
}

// 검색어(공백 구분 다중 토큰 AND) + 역할 필터 + 선택 부서 필터를 적용하고 관련도 순으로 반환한다.
export function filterDirectoryUsers(enrichedUsers = [], { query = '', dept = 'ALL', role = 'all' } = {}) {
  const tokens = String(query || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  // 1) 역할 + 검색어 기준으로 먼저 필터링 (좌측 부서별 실시간 인원 수 집계에 사용)
  const matchedByQueryAndRole = [];
  for (const u of enrichedUsers) {
    if (role === 'admin' && u.role !== 'admin') continue;
    if (role === 'staff' && u.role === 'admin') continue;

    if (tokens.length === 0) {
      matchedByQueryAndRole.push({ user: u, score: 0 });
      continue;
    }

    let totalScore = 0;
    let allMatched = true;
    for (const tok of tokens) {
      const s = scoreTokenForUser(u, tok);
      if (s === 0) {
        allMatched = false;
        break;
      }
      totalScore += s;
    }
    if (allMatched) {
      matchedByQueryAndRole.push({ user: u, score: totalScore });
    }
  }

  // 부서별 인원 집계 (현재 검색어·역할 기준)
  const deptCounts = new Map();
  const deptMeta = new Map();
  for (const { user: u } of matchedByQueryAndRole) {
    deptCounts.set(u.dept, (deptCounts.get(u.dept) || 0) + 1);
    if (!deptMeta.has(u.dept)) {
      deptMeta.set(u.dept, {
        dept: u.dept,
        parentDept: u.parentDept,
        rootDept: u.rootDept,
        orgOrder: u.orgOrder,
      });
    }
  }

  // 전체 부서 목록 생성 (검색어 없을 때도 전체 부서 순서 유지)
  const departments = [...deptMeta.values()]
    .map((m) => ({
      ...m,
      count: deptCounts.get(m.dept) || 0,
    }))
    .sort((a, b) => a.orgOrder - b.orgOrder || a.dept.localeCompare(b.dept, 'ko-KR'));

  // 2) 선택 부서 필터 적용 (검색어가 있고 선택 부서 내 결과가 0건이지만 타 부서에 일치 결과가 있으면 자동으로 전체 부서로 확장)
  const hasSelectedDept = !dept || dept === 'ALL' || deptCounts.has(dept);
  const autoBroadened = Boolean(tokens.length > 0 && dept && dept !== 'ALL' && !hasSelectedDept && matchedByQueryAndRole.length > 0);
  const effectiveDept = autoBroadened ? 'ALL' : (dept || 'ALL');

  const finalList = matchedByQueryAndRole
    .filter(({ user: u }) => effectiveDept === 'ALL' || u.dept === effectiveDept)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.user.orgOrder !== b.user.orgOrder) return a.user.orgOrder - b.user.orgOrder;
      return a.user.name.localeCompare(b.user.name, 'ko-KR') || a.user.id - b.user.id;
    })
    .map((x) => x.user);

  return {
    users: finalList,
    totalMatchingQuery: matchedByQueryAndRole.length,
    departments,
    tokens,
    effectiveDept,
    autoBroadened,
  };
}

// 검색어와 일치하는 부분을 강조 렌더링할 수 있도록 세그먼트로 분리한다.
export function splitHighlightParts(text, tokens = []) {
  const str = String(text || '');
  const normalTokens = tokens
    .map((t) => String(t || '').trim())
    .filter((t) => t && !isChosungQuery(t));
  if (!str || normalTokens.length === 0) return [{ text: str, hit: false }];

  const escaped = normalTokens
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const rawParts = str.split(re).filter((p) => p.length > 0);
  const lowerSet = new Set(normalTokens.map((t) => t.toLowerCase()));

  return rawParts.map((part) => ({
    text: part,
    hit: lowerSet.has(part.toLowerCase()),
  }));
}

export function readRecentUserIds() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(RECENT_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}

export function pushRecentUserId(userId) {
  const id = Number(userId);
  if (!Number.isSafeInteger(id) || id <= 0) return [];
  const next = [id, ...readRecentUserIds().filter((x) => x !== id)].slice(0, 4);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

// 데모 SSO: 사번(대소문자·공백 무시)으로 재직 직원을 찾는다. 비밀번호 검증은 실제 SSO(IdP)가 맡는다.
// shortcut: 비밀번호를 확인하지 않는 데모 흐름, 실서비스는 사내 IdP(OIDC/SAML) 리다이렉트로 교체.
export function findSsoUser(users = [], employeeCode = '') {
  const code = String(employeeCode).trim().toUpperCase();
  if (!code) return null;
  return users.find((u) => String(u.employee_code || '').toUpperCase() === code && u.active !== 0) || null;
}
