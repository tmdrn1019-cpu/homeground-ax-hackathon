import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/index.js';
import { openDatabase, seedDemoData } from '../server/db.js';
import {
  FINANCE_ROUTING_TABLE,
  FLEET_SIZE_THRESHOLDS,
  RECOMMENDED_CHIPS,
  analyzeFleetSize,
  createFinanceAgentService,
  routeQuestion,
  runInvestigateTripTool,
  runPendingReviewsTool,
} from '../server/services/financeAgent.js';
import { createMockServer } from '../web/src/desktop/mock/mockServer.mjs';

function withEnv(patch, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(patch)) {
    saved[k] = Object.hasOwn(process.env, k) ? process.env[k] : undefined;
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

function seedInvestigationFixtureDb() {
  const db = openDatabase(':memory:');
  seedDemoData(db);

  // Vehicle 1 (카니발, 12가 3456), driver 1 (데모A, EMP-001), driver 2 (데모B, EMP-002)
  // Trip 101: checked baseline ending at ODO 10100
  db.prepare(
    `INSERT INTO trips (id, driver, vehicle, project, origin, destination, state, start, stop, odo1, odo2, review, flags, prev_arrival_odo)
     VALUES (101, 1, 1, 1, '본사', '수원', 'done', '2026-12-10T09:00:00+09:00', '2026-12-10T11:00:00+09:00', 10000, 10100, 'checked', '', NULL)`
  ).run();

  // Trip 102: pending with CONTINUITY_MISMATCH (prev 10100 != odo1 10250) + SAME_PHOTO
  db.prepare(
    `INSERT INTO trips (id, driver, vehicle, project, origin, destination, state, start, stop, odo1, odo2, review, flags, prev_arrival_odo)
     VALUES (102, 2, 1, 1, '본사', '천안', 'done', '2026-12-11T09:00:00+09:00', '2026-12-11T12:00:00+09:00', 10250, 10400, 'pending', 'CONTINUITY_MISMATCH,SAME_PHOTO', 10100)`
  ).run();

  // Trip 103: pending clean (검토 완료 가능)
  db.prepare(
    `INSERT INTO trips (id, driver, vehicle, project, origin, destination, state, start, stop, odo1, odo2, review, flags, prev_arrival_odo)
     VALUES (103, 1, 3, 2, '본사', '판교', 'done', '2026-12-12T10:00:00+09:00', '2026-12-12T11:30:00+09:00', 20000, 20060, 'pending', '', 20000)`
  ).run();

  // Trip 104: pending with EDITED flag
  db.prepare(
    `INSERT INTO trips (id, driver, vehicle, project, origin, destination, state, start, stop, odo1, odo2, review, flags, prev_arrival_odo)
     VALUES (104, 4, 4, 2, '본사', '용인', 'done', '2026-12-13T13:00:00+09:00', '2026-12-13T15:00:00+09:00', 30000, 30090, 'pending', 'EDITED', 30000)`
  ).run();

  // Photos for Trip 102: identical SHA on start & end, plus same SHA reused on Trip 101
  db.prepare(
    `INSERT INTO trip_photos (id, trip, kind, object_key, mime_type, file_size, sha, uploaded, first_odo, confidence, active)
     VALUES
       (201, 101, 'end', 'k1.jpg', 'image/jpeg', 100, 'sha-dup-abc', '2026-12-10T11:00:00+09:00', 10100, 0.99, 1),
       (202, 102, 'start', 'k2.jpg', 'image/jpeg', 100, 'sha-dup-abc', '2026-12-11T09:00:00+09:00', 10250, 0.95, 1),
       (203, 102, 'end', 'k3.jpg', 'image/jpeg', 100, 'sha-dup-abc', '2026-12-11T12:00:00+09:00', 10400, 0.95, 1)`
  ).run();

  // Overlapping reservation on Vehicle 1 during Trip 102
  db.prepare(
    `INSERT INTO reservations (id, vehicle, driver, start, stop, project, destination, cancelled)
     VALUES (301, 1, 4, '2026-12-11T10:00:00+09:00', '2026-12-11T13:00:00+09:00', 2, '평택', 0)`
  ).run();

  // Maintenance record within ±3 days of Trip 102 on Vehicle 1
  db.prepare(
    `INSERT INTO maintenance_records (id, vehicle_id, item_type, item_label, service_date, odo_at_service, cost, interval_km, alert_before_km, created_by, created_at)
     VALUES (401, 1, 'engine_oil', '엔진오일', '2026-12-12', 10420, 120000, 10000, 1000, 3, '2026-12-12T09:00:00+09:00')`
  ).run();

  return db;
}

test('1. 라우팅 표 대표 문장마다 기대 도구 집합 실행 (대표 질문 -> computeMonthlyOperatingCost + optimizeDispatch)', () => {
  assert.ok(Array.isArray(FINANCE_ROUTING_TABLE) && FINANCE_ROUTING_TABLE.length >= 7);

  const cases = [
    {
      q: '이번 달 차량 운영비가 왜 이렇게 많이 나왔어? 줄일 방법 있어?',
      expectedTools: ['computeMonthlyOperatingCost', 'optimizeDispatch'],
    },
    {
      q: '이번 달 운영비 원인 알려줘',
      expectedTools: ['computeMonthlyOperatingCost'],
    },
    {
      q: '배차 바꾸면 얼마 아껴?',
      expectedTools: ['optimizeDispatch'],
    },
    {
      q: '미확인 기록 정리해줘',
      expectedTools: ['getPendingReviews'],
    },
    {
      q: '운행 102 조사해줘',
      expectedTools: ['investigateTrip'],
    },
    {
      q: '내일 오전 200km 차량 추천',
      expectedTools: ['recommendVehicleForReservation'],
    },
    {
      q: '오늘 유가 알려줘',
      expectedTools: ['getFuelPrices'],
    },
    {
      q: '차량 늘려야 해, 줄여도 돼?',
      expectedTools: ['analyzeFleetSize'],
    },
    {
      q: '오늘 점심 메뉴 뭐가 좋아?',
      expectedTools: [],
    },
  ];

  for (const tc of cases) {
    const routed = routeQuestion(tc.q, { month: '2026-12', todayYmd: '2026-12-19' });
    const actualTools = routed.tools.map((t) => t.name);
    assert.deepEqual(actualTools, tc.expectedTools, `Failed routing for: ${tc.q}`);
  }

  // 시간·거리 파싱 검증: 내일 오전 200km -> 2026-12-20 09:00~12:00, roundTripKm: 200
  const recRoute = routeQuestion('내일 오전 200km 차량 추천', { month: '2026-12', todayYmd: '2026-12-19' });
  assert.equal(recRoute.tools[0].args.roundTripKm, 200);
  assert.equal(recRoute.tools[0].args.start, '2026-12-20T09:00:00+09:00');
  assert.equal(recRoute.tools[0].args.stop, '2026-12-20T12:00:00+09:00');

  // 시간 언급 없으면 내일 09:00~18:00 기본값
  const defaultTimeRoute = routeQuestion('천안 출장 어떤 차 추천해?', { month: '2026-12', todayYmd: '2026-12-19' });
  assert.equal(defaultTimeRoute.tools[0].args.start, '2026-12-20T09:00:00+09:00');
  assert.equal(defaultTimeRoute.tools[0].args.stop, '2026-12-20T18:00:00+09:00');
});

test('2. 데모 데이터 대표 질문 답이 §3 형식(전월 대비 줄, 항목 최대 3개, 건수·절감액·추정, dispatch action) 준수', async () => {
  const db = openDatabase(':memory:');
  seedDemoData(db);
  try {
    const svc = createFinanceAgentService({
      db,
      configOverride: { provider: 'manual' },
      nowFn: () => '2026-12-19T10:00:00+09:00',
    });

    const out = await svc.chat({
      messages: [{ role: 'user', content: '이번 달 차량 운영비가 왜 이렇게 많이 나왔어? 줄일 방법 있어?' }],
      month: '2026-12',
      settings: { mode: 'demo' },
    });

    assert.equal(out.provider, 'template');
    assert.equal(out.grounded, true);
    assert.deepEqual(
      out.reply.toolCalls.map((t) => t.name),
      ['computeMonthlyOperatingCost', 'optimizeDispatch'],
    );

    const ans = out.reply.answer;
    // 전월 대비 줄
    assert.match(ans, /이번 달 운영비는 전월 대비 190,000원 감소했습니다\./);
    // 항목 불릿 줄 최대 3개
    const bulletLines = ans.split('\n').filter((line) => line.startsWith('- '));
    assert.ok(bulletLines.length >= 1 && bulletLines.length <= 3);
    assert.ok(bulletLines.every((l) => !/\b0원$/.test(l)));
    // 건수·절감액·추정
    assert.match(ans, /2건 발견됐습니다/);
    assert.match(ans, /10,200원/);
    assert.match(ans, /추정/);
    assert.match(ans, /관련 출장 2건/);
    // points에 핵심 데모 수치 3,820,000 · 292 · 10,200 · 28.1 포함
    const pointsText = out.reply.points.map((p) => `${p.label} ${p.value}`).join(' ');
    assert.match(pointsText, /3,820,000/);
    assert.match(pointsText, /292/);
    assert.match(pointsText, /10,200/);
    assert.match(pointsText, /28\.1/);
    // dispatch action 포함
    assert.ok(out.reply.actions.some((a) => a.tab === 'dispatch'));

    // 교환 후보 0건(필수차 제약) -> "현재 조건에서 바꿀 수 있는 배차가 없습니다" + 차단 사유
    const blocked = await svc.chat({
      messages: [{ role: 'user', content: '배차 바꾸면 얼마 아껴?' }],
      month: '2026-12',
      settings: { mode: 'demo', demoOptions: { requireTucsonForLongTrip: true } },
    });
    assert.match(blocked.reply.answer, /현재 조건에서 바꿀 수 있는 배차가 없습니다/);
    assert.match(blocked.reply.answer, /필수 지정 차량 제약/);
  } finally {
    db.close();
  }
});

test('3. analyzeFleetSize 픽스처: 증차 검토 / 감차 검토 / 현행 유지 각각 1건', () => {
  const vehicles = [
    { id: 1, plate: '11가 1111', model: '투싼', owner: null, active: 1 },
    { id: 2, plate: '22나 2222', model: '아반떼', owner: null, active: 1 },
  ];
  // 2026-12 has 23 weekdays: 1,2,3,4, 7,8,9,10,11, 14,15,16,17,18, 21,22,23,24,25, 28,29,30,31
  const weekdays = [
    '01', '02', '03', '04',
    '07', '08', '09', '10', '11',
    '14', '15', '16', '17', '18',
    '21', '22', '23', '24', '25',
    '28', '29', '30', '31',
  ];

  // (A) 증차 검토: 8일(8/23 = 34.8% >= 30%) 동안 2대 모두 동시 사용
  const expandReservations = [];
  for (const d of weekdays.slice(0, 8)) {
    expandReservations.push(
      { vehicle: 1, start: `2026-12-${d}T09:00:00+09:00`, stop: `2026-12-${d}T16:00:00+09:00`, cancelled: 0 },
      { vehicle: 2, start: `2026-12-${d}T09:00:00+09:00`, stop: `2026-12-${d}T16:00:00+09:00`, cancelled: 0 },
    );
  }
  const resExpand = analyzeFleetSize({ month: '2026-12', vehicles, trips: [], reservations: expandReservations });
  assert.equal(resExpand.verdict, '증차 검토');
  assert.equal(resExpand.fullSaturationDays, 8);
  assert.ok(resExpand.peakSaturationPct >= FLEET_SIZE_THRESHOLDS.PEAK_SATURATION_DAY_PCT);

  // (B) 감차 검토: 1번 차량만 10일 사용(가동률 ~43%), 2번 차량 1일 2시간 사용(가동률 < 20%), 동시 만석 0일
  const reduceTrips = [
    ...weekdays.slice(0, 10).map((d, idx) => ({
      id: idx + 1,
      vehicle: 1,
      state: 'done',
      start: `2026-12-${d}T09:00:00+09:00`,
      stop: `2026-12-${d}T18:00:00+09:00`,
    })),
    {
      id: 99,
      vehicle: 2,
      state: 'done',
      start: '2026-12-21T09:00:00+09:00',
      stop: '2026-12-21T11:00:00+09:00',
    },
  ];
  const resReduce = analyzeFleetSize({ month: '2026-12', vehicles, trips: reduceTrips, reservations: [] });
  assert.equal(resReduce.verdict, '감차 검토');
  assert.equal(resReduce.lowUtilizationVehicles.length, 1);
  assert.equal(resReduce.lowUtilizationVehicles[0].id, 2);

  // (C) 현행 유지: 2대 모두 가동률 >= 20%이면서 겹치지 않는 시간대(오전/오후 분산)로 만석일 0일
  const keepTrips = [];
  for (const d of weekdays.slice(0, 14)) {
    keepTrips.push(
      { id: Number(d) * 10 + 1, vehicle: 1, state: 'done', start: `2026-12-${d}T09:00:00+09:00`, stop: `2026-12-${d}T13:00:00+09:00` },
      { id: Number(d) * 10 + 2, vehicle: 2, state: 'done', start: `2026-12-${d}T13:00:00+09:00`, stop: `2026-12-${d}T17:00:00+09:00` },
    );
  }
  const resKeep = analyzeFleetSize({ month: '2026-12', vehicles, trips: keepTrips, reservations: [] });
  assert.equal(resKeep.verdict, '현행 유지');
  assert.equal(resKeep.fullSaturationDays, 0);
  assert.equal(resKeep.lowUtilizationVehicles.length, 0);
  assert.ok(resKeep.vehicles.every((v) => v.utilizationPct >= FLEET_SIZE_THRESHOLDS.LOW_UTILIZATION_PCT));
});

test('4. 가짜 AI 문장 다듬기: 정상 숫자 유지 시 AI provider+grounded:true, 숫자 변조 시 템플릿 대체', async () => {
  const db = openDatabase(':memory:');
  seedDemoData(db);
  try {
    // 4-A) 가짜 AI가 도구 결과에 없는 숫자(999,000)로 변조 -> 템플릿 대체
    let badCalls = 0;
    const badFetch = async () => {
      badCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                answer: '이번 달 운영비는 3,820,000원이며 배차 변경으로 999,000원 절감이 추정됩니다.',
                points: [{ label: '월 총 운영비', value: '3,820,000원', source: '시연용 가상' }],
                actions: [{ label: '배차 비교에서 보기', tab: 'dispatch', tripId: null }],
              }),
            },
          }],
        }),
      };
    };

    const svcBad = createFinanceAgentService({
      db,
      fetchImpl: badFetch,
      configOverride: {
        provider: 'local',
        localBaseUrl: 'http://fake-local-llm.internal/v1',
        localApiKey: 'fake-key',
        localModel: 'fake-model',
      },
    });
    const outBad = await svcBad.chat({
      messages: [{ role: 'user', content: '이번 달 운영비가 왜 많이 나왔어? 줄일 방법 있어?' }],
      month: '2026-12',
      settings: { mode: 'demo' },
    });
    assert.equal(badCalls, 1); // 1회 호출, 재시도 없음
    assert.equal(outBad.provider, 'template');
    assert.equal(outBad.grounded, false);
    assert.match(outBad.reply.answer, /10,200원/);

    // 4-B) 가짜 AI가 도구 결과 숫자만 그대로 인용해 다듬음 -> provider:'local', grounded:true
    const captured = [];
    const goodFetch = async (_url, init) => {
      captured.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                answer: '2026년 12월 운영비는 전월 대비 190,000원 감소한 3,820,000원입니다. 배차 교환 대상 2건을 조정하면 약 10,200원(28.1%) 유류비 절감이 추정됩니다.',
                points: [
                  { label: '월 총 운영비', value: '3,820,000원', source: '시연용 가상' },
                  { label: '배차 변경 추정 절감액', value: '10,200원 (28.1%)', source: '추정' },
                ],
                actions: [{ label: '배차 비교에서 보기', tab: 'dispatch', tripId: null }],
              }),
            },
          }],
        }),
      };
    };

    const svcGood = createFinanceAgentService({
      db,
      fetchImpl: goodFetch,
      configOverride: {
        provider: 'local',
        localBaseUrl: 'http://fake-local-llm.internal/v1',
        localApiKey: 'fake-key',
        localModel: 'fake-model',
      },
    });
    const outGood = await svcGood.chat({
      messages: [{ role: 'user', content: '이번 달 운영비가 왜 많이 나왔어? 줄일 방법 있어?' }],
      month: '2026-12',
      settings: { mode: 'demo' },
    });
    assert.equal(outGood.provider, 'local');
    assert.equal(outGood.grounded, true);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].reasoning_effort, 'none');
    assert.match(outGood.reply.answer, /3,820,000원/);
  } finally {
    db.close();
  }
});

test('5. getPendingReviews 및 investigateTrip DB 픽스처 검증 (연속성 불일치 · 사진 중복 · 없는 id 404 성격 finding)', () => {
  const db = seedInvestigationFixtureDb();
  try {
    // getPendingReviews: 102(CONTINUITY_MISMATCH, SAME_PHOTO), 103(검토 완료 가능), 104(EDITED)
    const pending = runPendingReviewsTool(db, { month: '2026-12' });
    assert.equal(pending.totalPendingCount, 3);
    assert.equal(pending.readyGroup.count, 1);
    assert.deepEqual(pending.readyGroup.tripIds, [103]);
    assert.equal(pending.flaggedTripCount, 2);

    const byCode = new Map(pending.flagGroups.map((g) => [g.code, g]));
    assert.deepEqual(byCode.get('CONTINUITY_MISMATCH')?.tripIds, [102]);
    assert.deepEqual(byCode.get('SAME_PHOTO')?.tripIds, [102]);
    assert.deepEqual(byCode.get('EDITED')?.tripIds, [104]);

    // investigateTrip(102): 직전 도착 ODO 불일치 + 같은 사진 해시(출발/도착 & 타 운행) + 겹치는 예약 + 정비 이력
    const inv102 = runInvestigateTripTool(db, { tripId: 102 });
    assert.equal(inv102.found, true);
    const kinds = new Set(inv102.findings.map((f) => f.kind));
    assert.ok(kinds.has('continuity_mismatch'));
    assert.ok(kinds.has('same_photo_hash'));
    assert.ok(kinds.has('duplicate_photo_across_trips'));
    assert.ok(kinds.has('reservation_overlap'));
    assert.ok(kinds.has('maintenance_nearby'));
    assert.ok(kinds.has('flag'));

    // investigateTrip(99999): 예외 없이 not_found finding 반환
    const invMissing = runInvestigateTripTool(db, { tripId: 99999 });
    assert.equal(invMissing.found, false);
    assert.equal(invMissing.findings[0].kind, 'not_found');
    assert.match(invMissing.findings[0].detail, /404/);
  } finally {
    db.close();
  }
});

test('6. 가짜 fetch 요청 본문에 픽스처의 사람 이름·사번·user id가 포함되지 않음 (운전자 별칭만 전송)', async () => {
  const db = seedInvestigationFixtureDb();
  const sentBodies = [];

  try {
    const fakeFetch = async (_url, init) => {
      sentBodies.push(String(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                answer: '운행 102 조사 결과 직전 운행 101과 ODO가 일치하지 않으며 동일 사진 해시가 확인되었습니다.',
                points: [{ label: '조사 운행', value: '102', source: '실측' }],
                actions: [{ label: '검토 화면에서 열기', tab: 'review', tripId: 102 }],
              }),
            },
          }],
        }),
      };
    };

    const svc = createFinanceAgentService({
      db,
      fetchImpl: fakeFetch,
      configOverride: {
        provider: 'local',
        localBaseUrl: 'http://fake-local-llm.internal/v1',
        localApiKey: 'fake-key',
      },
    });

    await svc.chat({
      messages: [{ role: 'user', content: '미확인 기록 정리해줘' }],
      month: '2026-12',
      settings: { mode: 'live' },
    });
    await svc.chat({
      messages: [{ role: 'user', content: '운행 102 조사해줘' }],
      month: '2026-12',
      settings: { mode: 'live' },
    });

    assert.equal(sentBodies.length, 2);
    const allSent = sentBodies.join('\n');
    // 별칭(운전자1 등)은 포함되지만 픽스처 사용자 이름/사번/raw user id 키는 절대 없음
    assert.match(allSent, /운전자1/);
    for (const forbidden of ['데모A', '데모B', '데모C', '데모D', 'EMP-001', 'EMP-002', 'EMP-003', 'EMP-004', '출장자 A', '출장자 B']) {
      assert.equal(allSent.includes(forbidden), false, `LLM payload leaked PII: ${forbidden}`);
    }
    assert.equal(/"driver"\s*:|"userId"\s*:|"employee_code"\s*:|"driver_name"\s*:/.test(allSent), false);
  } finally {
    db.close();
  }
});

test('7 & 8. Express API POST /api/agent/finance/chat: 키 없음 추천 칩 전체 200 + 403/422 검증 + mockServer 검증', async () => {
  await withEnv(
    {
      AI_PROVIDER: 'manual',
      LLM_BASE_URL: undefined,
      LLM_KEY: undefined,
      GEMINI_API_KEY: undefined,
      OPENAI_API_KEY: undefined,
    },
    async () => {
      const { app, close } = await createApp({
        dbPath: ':memory:',
        disableFrontend: true,
      });
      const server = app.listen(0);
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}/api`;

      try {
        // 403: 비관리자(사원 id=1)
        const r403 = await fetch(`${base}/agent/finance/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Demo-User': '1' },
          body: JSON.stringify({
            messages: [{ role: 'user', content: '오늘 유가' }],
            month: '2026-12',
          }),
        });
        assert.equal(r403.status, 403);

        // 422: 빈 messages
        const r422Empty = await fetch(`${base}/agent/finance/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Demo-User': '3' },
          body: JSON.stringify({ messages: [], month: '2026-12' }),
        });
        assert.equal(r422Empty.status, 422);

        // 422: 마지막 메시지가 assistant
        const r422Asst = await fetch(`${base}/agent/finance/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Demo-User': '3' },
          body: JSON.stringify({
            messages: [
              { role: 'user', content: '오늘 유가' },
              { role: 'assistant', content: '참고가입니다.' },
            ],
            month: '2026-12',
          }),
        });
        assert.equal(r422Asst.status, 422);

        // 422: 500자 초과
        const r422Long = await fetch(`${base}/agent/finance/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Demo-User': '3' },
          body: JSON.stringify({
            messages: [{ role: 'user', content: '가'.repeat(501) }],
            month: '2026-12',
          }),
        });
        assert.equal(r422Long.status, 422);

        // 422: settings 50KB 초과
        const r422Huge = await fetch(`${base}/agent/finance/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Demo-User': '3' },
          body: JSON.stringify({
            messages: [{ role: 'user', content: '오늘 유가' }],
            month: '2026-12',
            settings: { pad: 'x'.repeat(55 * 1024) },
          }),
        });
        assert.equal(r422Huge.status, 422);

        // 키 없음: 추천 칩 7개 + 운행 조사 모두 200 + 도구 실행 확인
        const chipQueries = [...RECOMMENDED_CHIPS, '운행 999 조사해줘'];
        for (const q of chipQueries) {
          const r = await fetch(`${base}/agent/finance/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Demo-User': '3' },
            body: JSON.stringify({
              messages: [{ role: 'user', content: q }],
              month: '2026-12',
              settings: { mode: 'demo' },
            }),
          });
          assert.equal(r.status, 200, `Expected 200 for chip: ${q}`);
          const json = await r.json();
          assert.equal(json.provider, 'template');
          assert.equal(json.grounded, true);
          assert.ok(json.reply.toolCalls.length >= 1, `Expected >=1 tool call for: ${q}`);
          assert.ok(json.reply.answer.length > 0);
        }
      } finally {
        await new Promise((resolve) => server.close(resolve));
        await close();
      }
    },
  );

  // 오프라인 mockServer 검증
  const mock = createMockServer();
  const staffApi = mock.client(1);
  const adminApi = mock.client(9);

  await assert.rejects(
    () => staffApi.post('/agent/finance/chat', { messages: [{ role: 'user', content: '오늘 유가' }], month: '2026-12' }),
    (e) => e.status === 403,
  );
  await assert.rejects(
    () => adminApi.post('/agent/finance/chat', { messages: [], month: '2026-12' }),
    (e) => e.status === 422,
  );
  const mockChat = await adminApi.post('/agent/finance/chat', {
    messages: [{ role: 'user', content: '이번 달 차량 운영비가 왜 이렇게 많이 나왔어? 줄일 방법 있어?' }],
    month: '2026-12',
    settings: { mode: 'demo' },
  });
  assert.equal(mockChat.provider, 'template');
  assert.equal(mockChat.reply.toolCalls.length, 2);
  assert.match(mockChat.reply.answer, /10,200원/);
});

test('F2. AGENTS.md 환경변수(LLM_*)로 사내 LLM 호출, LLM 미설정 시 외부 AI로 넘어가지 않음', async () => {
  const db = openDatabase(':memory:');
  seedDemoData(db);
  const ask = { messages: [{ role: 'user', content: '오늘 유가' }], month: '2026-12', settings: { mode: 'demo' } };
  try {
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({ url, init });
      return { ok: false, status: 503, json: async () => ({}) };
    };
    await withEnv({ AI_PROVIDER: 'local', LLM_BASE_URL: 'http://fake-llm.internal/v1/', LLM_KEY: 'fake-key', LLM_MODEL: 'fake-model', GEMINI_API_KEY: undefined }, async () => {
      const out = await createFinanceAgentService({ db, fetchImpl: fakeFetch }).chat(ask);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'http://fake-llm.internal/v1/chat/completions');
      assert.equal(calls[0].init.headers.Authorization, 'Bearer fake-key');
      assert.equal(JSON.parse(calls[0].init.body).model, 'fake-model');
      assert.equal(out.provider, 'template'); // 503 -> 기본 분석
    });
    calls.length = 0;
    await withEnv({ AI_PROVIDER: undefined, LLM_BASE_URL: undefined, LLM_KEY: undefined, GEMINI_API_KEY: 'fake-gemini' }, async () => {
      const out = await createFinanceAgentService({
        db, fetchImpl: fakeFetch, geminiClientFactory: () => { throw new Error('Gemini must not be called'); },
      }).chat(ask);
      assert.equal(calls.length, 0);
      assert.equal(out.provider, 'template');
    });
  } finally {
    db.close();
  }
});
