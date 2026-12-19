import assert from 'node:assert/strict';
import test from 'node:test';
import { startTestServer } from './helpers.js';

test('ERP API integration syncs org-chart, vehicles, expense-categories and live project search', async () => {
  const calls = [];
  const fakeErpFetch = async (url, init) => {
    assert.equal(init.headers['X-API-Key'], 'test-erp-key');
    calls.push(url);

    if (url.endsWith('/org-chart')) {
      return Response.json([
        {
          DeptSeq: 1,
          UppDeptSeq: 0,
          DeptName: '테스트회사',
          employees: [],
          children: [
            { DeptSeq: 10, UppDeptSeq: 1, DeptName: 'P&C팀', employees: [{ EmpName: '테스트관리자' }], children: [] },
            { DeptSeq: 20, UppDeptSeq: 1, DeptName: 'SW개발팀', employees: [{ EmpName: '테스트사원' }], children: [] },
          ],
        },
      ]);
    }
    if (url.endsWith('/vehicles')) {
      return Response.json([
        { no: 1, plate_number: '578호7911', manufacturer: '제네시스', model: 'G90', vehicle_type: '승용', status: '운행 중', note: null },
        { no: 2, plate_number: '579호7912', manufacturer: '제네시스', model: 'GV80', vehicle_type: '승용', status: '운행 중', note: null },
      ]);
    }
    if (url.endsWith('/expense-categories')) {
      return Response.json([
        { account: '(제)여비교통비', sub_accounts: ['유류비', '주차비'] },
        { account: '(판)여비교통비', sub_accounts: ['유류비', '택시비'] },
      ]);
    }
    if (url.includes('/projects/search')) {
      const parsed = new URL(url);
      const q = parsed.searchParams.get('q');
      if (q === '소켓') {
        return Response.json({
          items: [{ PJTNo: 'ESP2510999', PJTName: '소켓 자동검사기 표준사양' }],
        });
      }
      return Response.json({
        items: [{ PJTNo: 'ESP2510001', PJTName: 'AX 수동검사기' }],
      });
    }
    return new Response(null, { status: 404 });
  };

  const srv = await startTestServer({
    erpOptions: {
      enabled: true,
      baseUrl: 'https://erp.example.test',
      apiKey: 'test-erp-key',
      fetch: fakeErpFetch,
    },
  });

  try {
    // Health exposes ERP sync state without leaking key
    const health = await srv.req('/health', { user: null });
    assert.equal(health.status, 200);
    assert.equal(health.data.providers.erp.enabled, true);
    assert.equal(health.data.providers.erp.synced, true);
    assert.equal(JSON.stringify(health.data).includes('test-erp-key'), false);

    // Org chart synced users with P&C팀 automatically assigned admin role
    const users = await srv.req('/users?q=테스트', { user: null });
    assert.equal(users.status, 200);
    const adminUser = users.data.find((u) => u.name === '테스트관리자');
    const staffUser = users.data.find((u) => u.name === '테스트사원');
    assert.equal(adminUser.role, 'admin');
    assert.equal(staffUser.role, 'staff');

    // Vehicles synced from ERP
    const vehicles = await srv.req('/vehicles', { user: adminUser.id });
    assert.equal(vehicles.status, 200);
    assert.ok(vehicles.data.some((v) => v.plate === '578호7911' && v.model === '제네시스 G90'));

    // Live ERP project search upserts into SQLite so reservation/trip FK works
    const projects = await srv.req('/projects?q=소켓', { user: staffUser.id });
    assert.equal(projects.status, 200);
    assert.equal(projects.data[0].code, 'ESP2510999');
    assert.ok(Number.isSafeInteger(projects.data[0].id));

    // Expense categories from ERP
    const cats = await srv.req('/expense-categories', { user: staffUser.id });
    assert.equal(cats.status, 200);
    assert.equal(cats.data[0].account, '(제)여비교통비');
    assert.ok(cats.data[0].sub_accounts.includes('유류비'));

    // Org chart tree endpoint
    const tree = await srv.req('/org-chart', { user: staffUser.id });
    assert.equal(tree.status, 200);
    assert.equal(tree.data[0].DeptName, '테스트회사');

    // Maintenance endpoint returns flat array compatible with T2 Desktop + accepts T2 payload
    const corpVehicle = vehicles.data.find((v) => v.plate === '578호7911');
    const createdMaint = await srv.req('/maintenance', {
      method: 'POST',
      user: adminUser.id,
      body: { vehicle: corpVehicle.id, date: '2026-12-19', item: '엔진오일', odo: 12000, interval: 10000, notice: 1000, cost: 85000 },
    });
    assert.equal(createdMaint.status, 200);
    assert.equal(createdMaint.data.vehicle, corpVehicle.id);
    assert.equal(createdMaint.data.item, '엔진오일');

    const maintList = await srv.req('/maintenance', { user: adminUser.id });
    assert.equal(maintList.status, 200);
    assert.ok(Array.isArray(maintList.data));
    assert.equal(maintList.data.length, 1);
  } finally {
    await srv.stop();
  }
});
