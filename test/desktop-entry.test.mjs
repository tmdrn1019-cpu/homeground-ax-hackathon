import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/index.js';
import { resolveVehicleSpec } from '../web/src/desktop/screens/ops/operatingCost.mjs';
import { addDaysDate, todayKst, todayKstDate } from '../web/src/mobile/utils/format.js';
import {
  buildOrgHierarchyMap,
  enrichDirectoryUsers,
  extractChosung,
  filterDirectoryUsers,
  splitHighlightParts,
} from '../web/src/desktop/screens/entryDirectory.mjs';

function makeLargeOrgFixture() {
  const orgChart = [
    {
      DeptSeq: 1,
      DeptName: '경영지원본부',
      employees: [],
      children: [
        { DeptSeq: 11, DeptName: 'P&C팀', employees: [] },
        { DeptSeq: 12, DeptName: '재무회계팀', employees: [] },
      ],
    },
    {
      DeptSeq: 2,
      DeptName: '기술본부',
      employees: [],
      children: [
        { DeptSeq: 21, DeptName: '플랫폼개발팀', employees: [] },
        { DeptSeq: 22, DeptName: 'AI연구소', employees: [] },
        { DeptSeq: 23, DeptName: '기구설계팀', employees: [] },
      ],
    },
    {
      DeptSeq: 3,
      DeptName: '사업본부',
      employees: [],
      children: [
        { DeptSeq: 31, DeptName: '국내영업팀', employees: [] },
        { DeptSeq: 32, DeptName: '해외영업팀', employees: [] },
      ],
    },
  ];

  const teams = [
    { dept: 'P&C팀', role: 'admin', count: 8 },
    { dept: '재무회계팀', role: 'staff', count: 12 },
    { dept: '플랫폼개발팀', role: 'staff', count: 35 },
    { dept: 'AI연구소', role: 'staff', count: 25 },
    { dept: '기구설계팀', role: 'staff', count: 20 },
    { dept: '국내영업팀', role: 'staff', count: 24 },
    { dept: '해외영업팀', role: 'staff', count: 16 },
  ];

  const users = [];
  let id = 1;
  // 특정 테스트용 직원 + 동명이인
  users.push({ id: id++, name: '홍길동', dept: '플랫폼개발팀', role: 'staff', employee_code: 'EMP-1001' });
  users.push({ id: id++, name: '홍길동', dept: '국내영업팀', role: 'staff', employee_code: 'EMP-2001' });
  users.push({ id: id++, name: '홍길동수', dept: 'AI연구소', role: 'staff', employee_code: 'EMP-1002' });
  users.push({ id: id++, name: '김민수', dept: 'P&C팀', role: 'admin', employee_code: 'EMP-0001' });

  for (const t of teams) {
    for (let i = 1; i <= t.count; i += 1) {
      users.push({
        id: id++,
        name: `${t.dept.slice(0, 2)}사원${String(i).padStart(2, '0')}`,
        dept: t.dept,
        role: t.role,
        employee_code: `EMP-${String(id).padStart(4, '0')}`,
      });
    }
  }

  return { orgChart, users };
}

test('140명+ 대규모 조직도: 부서 계층, 한글 초성, 다중 키워드, 동명이인, 자동 확장 검색 검증', () => {
  const { orgChart, users } = makeLargeOrgFixture();
  assert.ok(users.length >= 140);

  const orgMap = buildOrgHierarchyMap(orgChart);
  assert.equal(orgMap.get('플랫폼개발팀').parentDept, '기술본부');
  assert.equal(orgMap.get('P&C팀').fullPath, '경영지원본부 > P&C팀');

  const enriched = enrichDirectoryUsers(users, orgChart);
  const hongs = enriched.filter((u) => u.name === '홍길동');
  assert.equal(hongs.length, 2);
  assert.ok(hongs.every((u) => u.isHomonym === true));
  assert.equal(enriched.find((u) => u.name === '김민수').isHomonym, false);

  // 1) 이름 정확 일치 우선 정렬 (홍길동 2명이 홍길동수보다 앞)
  const byName = filterDirectoryUsers(enriched, { query: '홍길동' });
  assert.equal(byName.users.length, 3);
  assert.equal(byName.users[0].name, '홍길동');
  assert.equal(byName.users[1].name, '홍길동');
  assert.equal(byName.users[2].name, '홍길동수');

  // 2) 한글 초성 검색 (ㅎㄱㄷ -> 홍길동/홍길동수, ㄱㅁㅅ -> 김민수)
  assert.equal(extractChosung('홍길동'), 'ㅎㄱㄷ');
  const byChosung = filterDirectoryUsers(enriched, { query: 'ㄱㅁㅅ' });
  assert.equal(byChosung.users.length, 1);
  assert.equal(byChosung.users[0].name, '김민수');

  // 3) 상위 본부 + 이름 다중 토큰 AND 검색 ("기술 홍길동" -> 플랫폼개발팀 홍길동 + AI연구소 홍길동수)
  const byDivisionAndName = filterDirectoryUsers(enriched, { query: '기술 홍길동' });
  assert.equal(byDivisionAndName.users.length, 2);
  assert.ok(byDivisionAndName.users.every((u) => u.parentDept === '기술본부'));

  // 4) 팀명 + 이름 다중 토큰 검색 ("국내영업 홍길동" -> 정확히 1명)
  const exactTeamAndName = filterDirectoryUsers(enriched, { query: '국내영업 홍길동' });
  assert.equal(exactTeamAndName.users.length, 1);
  assert.equal(exactTeamAndName.users[0].employee_code, 'EMP-2001');

  // 5) 부서 필터 선택 상태에서 타 부서 검색 시 자동 확장 (autoBroadened)
  const broadened = filterDirectoryUsers(enriched, { query: 'P&C 김민수', dept: '플랫폼개발팀' });
  assert.equal(broadened.autoBroadened, true);
  assert.equal(broadened.effectiveDept, 'ALL');
  assert.equal(broadened.users.length, 1);
  assert.equal(broadened.users[0].name, '김민수');

  // 6) 관리자 역할 필터
  const adminsOnly = filterDirectoryUsers(enriched, { role: 'admin' });
  assert.equal(adminsOnly.users.length, 9); // 김민수 + P&C팀 8명
  assert.equal(adminsOnly.departments.length, 1);
  assert.equal(adminsOnly.departments[0].dept, 'P&C팀');

  // 7) 특수문자 포함 검색어 하이라이트 안전성 (P&C)
  const parts = splitHighlightParts('경영지원본부 · P&C팀', ['P&C']);
  assert.ok(parts.some((p) => p.hit && p.text === 'P&C'));
});

test('GET /api/org-chart 는 시작 화면에서 직원 선택 전에도 인증 헤더 없이 조회 가능하다', async () => {
  const { app, close } = await createApp({
    dbPath: ':memory:',
    disableFrontend: true,
    erpOptions: { enabled: false },
  });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/org-chart`);
    assert.equal(res.status, 200);
    const tree = await res.json();
    assert.ok(Array.isArray(tree) && tree.length > 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await close();
  }
});

test('모바일 예약 달력 30일 범위 날짜 계산 및 ERP 법인차종 연비 프리셋 검증', () => {
  // KST 날짜 유틸 일치 및 연도 넘어가는 +30일 계산 검증
  const fixedMs = Date.parse('2026-12-19T10:00:00+09:00');
  assert.equal(todayKstDate(fixedMs), todayKst(fixedMs));
  assert.equal(todayKstDate(fixedMs), '2026-12-19');
  assert.equal(addDaysDate('2026-12-19', 1), '2026-12-20');
  assert.equal(addDaysDate('2026-12-19', 30), '2027-01-18');

  // ERP 실제 법인차종 연비 프리셋 매칭 검증
  assert.equal(resolveVehicleSpec({ id: 1, model: '제네시스 G90' }).efficiency, 8.7);
  assert.equal(resolveVehicleSpec({ id: 2, model: '제네시스 GV80' }).efficiency, 8.5);
  assert.equal(resolveVehicleSpec({ id: 3, model: '제네시스 G80' }).efficiency, 9.8);
  assert.equal(resolveVehicleSpec({ id: 4, model: '기아 K8' }).efficiency, 11.4);
  assert.equal(resolveVehicleSpec({ id: 5, model: '기아 쏘렌토' }).efficiency, 12.8);
  assert.equal(resolveVehicleSpec({ id: 6, model: '현대 포터2' }).fuelType, 'diesel');
});

test('SSO demo: findSsoUser matches employee code case-insensitively and rejects unknown/empty', async () => {
  const { findSsoUser } = await import('../web/src/desktop/screens/entryDirectory.mjs');
  const users = [{ id: 3, employee_code: 'EMP-003', role: 'admin' }, { id: 9, employee_code: 'EMP-009', active: 0 }];
  assert.equal(findSsoUser(users, ' emp-003 ')?.id, 3);
  assert.equal(findSsoUser(users, 'EMP-404'), null);
  assert.equal(findSsoUser(users, ''), null);
  assert.equal(findSsoUser(users, 'EMP-009'), null);
});
