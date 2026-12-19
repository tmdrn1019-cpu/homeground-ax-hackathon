import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import express from 'express';

process.env.DB_PATH = ':memory:';

const { db, run } = await import('../server/db.js');
const {
  EXPENSE_TEMPLATE_PATH,
  LOGBOOK_TEMPLATE_PATH,
  generateExpenseBuffer,
  generateLogbookBuffer,
} = await import('../server/excel.js');
const { default: exportRouter } = await import('../server/routes/export.js');

const hasLogbookTemplate = fs.existsSync(LOGBOOK_TEMPLATE_PATH);
const hasExpenseTemplate = fs.existsSync(EXPENSE_TEMPLATE_PATH);

function createExportApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/export', exportRouter);
  app.use((err, _req, res, _next) => {
    const status = err?.status || 500;
    res.status(status).json({ error: err?.message || '서버 오류가 발생했습니다.' });
  });
  return app;
}

function insertTrip(overrides = {}) {
  const defaults = {
    user_id: 1,
    vehicle_id: 1,
    project_id: 1,
    depart_at: '2026-12-19T00:30:00Z', // 2026-12-19 09:30 KST
    arrive_at: '2026-12-19T03:15:00Z', // 2026-12-19 12:15 KST
    depart_place: '사무실',
    waypoint: null,
    destination: '오창공장',
    work_doc_no: null,
    depart_photo_path: '/uploads/a.jpg',
    depart_photo_hash: null,
    depart_photo_taken_at: null,
    depart_uploaded_at: '2026-12-19T00:30:00Z',
    depart_ai_km: 25086,
    depart_ai_confidence: 0.95,
    depart_final_km: 25086,
    depart_odo_status: '미확인',
    arrive_photo_path: '/uploads/b.jpg',
    arrive_photo_hash: null,
    arrive_photo_taken_at: null,
    arrive_uploaded_at: '2026-12-19T03:15:00Z',
    arrive_ai_km: 25214,
    arrive_ai_confidence: 0.95,
    arrive_final_km: 25214,
    arrive_odo_status: '미확인',
    distance_km: 128,
    trip_type: null,
    company: null,
    account: null,
    toll: 0,
    parking: 0,
    per_diem: 0,
    holiday: 0,
    etc_amount: 0,
    memo: null,
    admin_status: '미확인',
  };

  const t = { ...defaults, ...overrides };
  const info = run(
    `INSERT INTO trips (
       user_id, vehicle_id, project_id,
       depart_at, arrive_at, depart_place, waypoint, destination, work_doc_no,
       depart_photo_path, depart_photo_hash, depart_photo_taken_at, depart_uploaded_at,
       depart_ai_km, depart_ai_confidence, depart_final_km, depart_odo_status,
       arrive_photo_path, arrive_photo_hash, arrive_photo_taken_at, arrive_uploaded_at,
       arrive_ai_km, arrive_ai_confidence, arrive_final_km, arrive_odo_status,
       distance_km, trip_type, company, account,
       toll, parking, per_diem, holiday, etc_amount, memo, admin_status
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     )`,
    t.user_id, t.vehicle_id, t.project_id,
    t.depart_at, t.arrive_at, t.depart_place, t.waypoint, t.destination, t.work_doc_no,
    t.depart_photo_path, t.depart_photo_hash, t.depart_photo_taken_at, t.depart_uploaded_at,
    t.depart_ai_km, t.depart_ai_confidence, t.depart_final_km, t.depart_odo_status,
    t.arrive_photo_path, t.arrive_photo_hash, t.arrive_photo_taken_at, t.arrive_uploaded_at,
    t.arrive_ai_km, t.arrive_ai_confidence, t.arrive_final_km, t.arrive_odo_status,
    t.distance_km, t.trip_type, t.company, t.account,
    t.toll, t.parking, t.per_diem, t.holiday, t.etc_amount, t.memo, t.admin_status,
  );
  return Number(info.lastInsertRowid);
}

describe('T4 Excel export & template preservation', () => {
  let server;
  let baseUrl;
  let personalVehicleId;

  before(async () => {
    const app = createExportApp();
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    personalVehicleId = Number(
      run(
        "INSERT INTO vehicles (plate, model, kind, owner_user_id) VALUES ('56다7890', '스포티지', 'personal', 1)",
      ).lastInsertRowid,
    );
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('returns 503 when template file does not exist', async () => {
    await assert.rejects(
      () => generateLogbookBuffer(
        [{ id: 1, vehicle_id: 1, vehicle_plate: '195호6707', vehicle_model: '카니발' }],
        { templatePath: 'Z:/nonexistent-template-file.xlsx' },
      ),
      (err) => err.status === 503 && err.message.includes('엑셀 양식 파일이 서버에 없습니다'),
    );

    await assert.rejects(
      () => generateExpenseBuffer(
        { user: { name: '김민수', department: '영업팀' }, trips: [], fuelRatePerKm: 190 },
        { templatePath: 'Z:/nonexistent-expense-template.xlsx' },
      ),
      (err) => err.status === 503 && err.message.includes('엑셀 양식 파일이 서버에 없습니다'),
    );
  });

  it('GET /api/export/logbook returns 400 when 0 trips match', async () => {
    const res = await fetch(`${baseUrl}/api/export/logbook?from=2025-01-01&to=2025-01-31`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(body.error.includes('내보낼 운행이 없습니다'));
  });

  it(
    'logbook export preserves merges/widths, fills cells accurately, and splits >27 trips into 2 sheets',
    { skip: !hasLogbookTemplate },
    async () => {
      // Load original template for comparison
      const tmplWb = new ExcelJS.Workbook();
      await tmplWb.xlsx.readFile(LOGBOOK_TEMPLATE_PATH);
      const tmplWs = tmplWb.getWorksheet('Sheet1');
      const tmplMerges = [...tmplWs.model.merges].sort();
      const tmplWidths = Array.from({ length: 12 }, (_, i) => tmplWs.getColumn(i + 1).width);

      // Insert 2 corporate trips: 1st with fuel logs, 2nd without fuel logs
      const trip1 = insertTrip({
        user_id: 1,
        vehicle_id: 1,
        depart_at: '2026-12-19T00:30:00Z', // 12/19 09:30 KST
        arrive_at: '2026-12-19T03:15:00Z', // 12/19 12:15 KST
        depart_final_km: 25086,
        arrive_final_km: 25214,
        distance_km: 128,
        destination: 'LGES 오창공장',
      });
      run(
        "INSERT INTO fuel_logs (trip_id, liters, amount, card) VALUES (?, 20.2, 35000, '법인')",
        trip1,
      );
      run(
        "INSERT INTO fuel_logs (trip_id, liters, amount, card) VALUES (?, 25.0, 45000, '법인')",
        trip1,
      );

      insertTrip({
        user_id: 2,
        vehicle_id: 1,
        depart_at: '2026-12-19T05:00:00Z', // 12/19 14:00 KST
        arrive_at: '2026-12-19T07:30:00Z', // 12/19 16:30 KST
        depart_final_km: 25214,
        arrive_final_km: 25264,
        distance_km: 50,
        destination: '용인시청',
      });

      const res = await fetch(`${baseUrl}/api/export/logbook?vehicle_id=1&from=2026-12-01&to=2026-12-31`);
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('content-type').includes('spreadsheetml.sheet'));
      const cd = res.headers.get('content-disposition');
      assert.ok(cd.includes("filename*=UTF-8''"));
      assert.ok(decodeURIComponent(cd).includes('운행기록부_195호6707_2026-12.xlsx'));

      const buf = Buffer.from(await res.arrayBuffer());
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);

      assert.equal(wb.worksheets.length, 1);
      assert.equal(wb.getWorksheet('Sheet1'), undefined);
      const ws = wb.getWorksheet('195호6707');
      assert.ok(ws);

      // Verify merges & column widths match template
      assert.deepEqual([...ws.model.merges].sort(), tmplMerges);
      const outWidths = Array.from({ length: 12 }, (_, i) => ws.getColumn(i + 1).width);
      assert.deepEqual(outWidths, tmplWidths);

      // Verify A1 and Row 5 (trip 1 with summed fuel logs)
      assert.equal(ws.getCell('A1').value, '업무용 차량 운행기록부 (195호6707 / 카니발)');
      assert.equal(ws.getCell('A5').value, '12/19');
      assert.equal(ws.getCell('B5').value, '09:30');
      assert.equal(ws.getCell('C5').value, '12/19');
      assert.equal(ws.getCell('D5').value, '12:15');
      assert.equal(ws.getCell('E5').value, '영업팀');
      assert.equal(ws.getCell('F5').value, '김민수');
      assert.equal(ws.getCell('G5').value, 25086);
      assert.equal(ws.getCell('H5').value, 25214);
      assert.equal(ws.getCell('I5').value, 128);
      assert.equal(ws.getCell('J5').value, 'LGES 오창공장');
      assert.equal(ws.getCell('K5').value, '45.2 / 80,000');
      assert.equal(ws.getCell('L5').value, '법인');

      // Verify Row 6 (no fuel logs -> K retains '/', L is empty)
      assert.equal(ws.getCell('A6').value, '12/19');
      assert.equal(ws.getCell('B6').value, '14:00');
      assert.equal(ws.getCell('E6').value, '기술지원팀');
      assert.equal(ws.getCell('F6').value, '이지은');
      assert.equal(ws.getCell('K6').value, '/');
      assert.equal(ws.getCell('L6').value, null);

      // Verify 28 trips -> 2 sheets ('195호6707', '195호6707 (2)')
      const manyTrips = Array.from({ length: 28 }, (_, i) => ({
        id: i + 1,
        vehicle_id: 1,
        vehicle_plate: '195호6707',
        vehicle_model: '카니발',
        user_department: '영업팀',
        user_name: '김민수',
        depart_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
        arrive_at: new Date(Date.UTC(2026, 11, 1, 1, i)).toISOString(),
        depart_final_km: 30000 + i * 10,
        arrive_final_km: 30010 + i * 10,
        distance_km: 10,
        destination: `목적지-${i + 1}`,
        fuel_logs: [],
      }));
      const buf28 = await generateLogbookBuffer(manyTrips);
      const wb28 = new ExcelJS.Workbook();
      await wb28.xlsx.load(buf28);
      assert.deepEqual(
        wb28.worksheets.map((s) => s.name),
        ['195호6707', '195호6707 (2)'],
      );
      assert.equal(wb28.getWorksheet('195호6707').getCell('J31').value, '목적지-27');
      assert.equal(wb28.getWorksheet('195호6707 (2)').getCell('J5').value, '목적지-28');
      assert.equal(wb28.getWorksheet('195호6707 (2)').getCell('A1').value, '업무용 차량 운행기록부 (195호6707 / 카니발)');
    },
  );

  it(
    'expense export preserves formulas, results, totals (no double counting), and dropdown validations',
    { skip: !hasExpenseTemplate },
    async () => {
      // Trip 1: 128 km * 190 = 24,320 + toll 3,000 = 27,320, trip_type='외근' -> '외    근'
      const p1 = insertTrip({
        user_id: 1,
        vehicle_id: personalVehicleId,
        project_id: 1,
        depart_at: '2026-12-19T00:00:00Z', // 2026-12-19 (토요일)
        arrive_at: '2026-12-19T03:00:00Z',
        depart_place: '용인',
        waypoint: '오창',
        destination: '용인',
        depart_final_km: 25086,
        arrive_final_km: 25214,
        distance_km: 128,
        account: null, // defaults to 여비교통비
        trip_type: '외근',
        company: '(주)엘지에너지솔루션',
        toll: 3000,
        parking: 0,
        per_diem: 0,
        holiday: 0,
        etc_amount: 0,
        memo: '현장 미팅',
      });

      // Add a fuel_log to personal trip to prove it is NOT double-counted in expense sheet
      run(
        "INSERT INTO fuel_logs (trip_id, liters, amount, card) VALUES (?, 40, 70000, '개인')",
        p1,
      );

      // Trip 2: 50 km * 190 = 9,500 + parking 2,000 + per_diem 10,000 = 21,500, trip_type='출장' -> '국내출장'
      insertTrip({
        user_id: 1,
        vehicle_id: personalVehicleId,
        project_id: 2,
        depart_at: '2026-12-21T01:00:00Z', // 2026-12-21 (월요일)
        arrive_at: '2026-12-21T04:00:00Z',
        depart_place: '사무실',
        waypoint: null,
        destination: '천안',
        depart_final_km: 25214,
        arrive_final_km: 25264,
        distance_km: 50,
        account: '여비교통비',
        trip_type: '출장',
        company: '상신이디피 주식회사',
        toll: 0,
        parking: 2000,
        per_diem: 10000,
        holiday: 0,
        etc_amount: 0,
        memo: '출장',
      });

      const res = await fetch(`${baseUrl}/api/export/expense?actor_id=1&month=2026-12`);
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('content-type').includes('spreadsheetml.sheet'));
      const cd = res.headers.get('content-disposition');
      assert.ok(decodeURIComponent(cd).includes('개인경비_김민수_2026-12.xlsx'));

      const buf = Buffer.from(await res.arrayBuffer());
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);

      const ws = wb.getWorksheet('개인경비 청구 내역서');
      assert.ok(ws);

      // Header
      assert.equal(ws.getCell('A4').value, '영업팀');
      assert.equal(ws.getCell('B4').value, '김민수');
      assert.equal(ws.getCell('C4').formula, 'TODAY()');
      assert.equal(ws.getCell('R6').value, 190);

      // Row 10
      assert.equal(ws.getCell('A10').value.toISOString().slice(0, 10), '2026-12-19');
      assert.equal(ws.getCell('B10').formula, 'IF(A10="","",TEXT(A10,"aaaa"))');
      assert.equal(ws.getCell('B10').result, '토요일');
      assert.equal(ws.getCell('C10').value, '여비교통비');
      assert.equal(ws.getCell('D10').value, '외    근');
      assert.equal(ws.getCell('E10').value, '(주)엘지에너지솔루션');
      assert.equal(ws.getCell('F10').value, '용인');
      assert.equal(ws.getCell('G10').value, '오창');
      assert.equal(ws.getCell('H10').value, '용인');
      assert.equal(ws.getCell('I10').value, 128);
      assert.equal(ws.getCell('J10').formula, '$R$6*I10');
      assert.equal(ws.getCell('J10').result, 24320);
      assert.equal(ws.getCell('K10').value, 3000);
      assert.equal(ws.getCell('P10').formula, 'SUM(J10:O10)');
      assert.equal(ws.getCell('P10').result, 27320);
      assert.equal(ws.getCell('Q10').value, '인스케이프 현장 지원');
      assert.equal(ws.getCell('R10').value, '현장 미팅');

      // Row 11
      assert.equal(ws.getCell('D11').value, '국내출장');
      assert.equal(ws.getCell('J11').formula, '$R$6*I11');
      assert.equal(ws.getCell('J11').result, 9500);
      assert.equal(ws.getCell('L11').value, 2000);
      assert.equal(ws.getCell('M11').value, 10000);
      assert.equal(ws.getCell('P11').formula, 'SUM(J11:O11)');
      assert.equal(ws.getCell('P11').result, 21500);

      // Row 7 monthly totals (each amount counted once, personal fuel_logs NOT added)
      assert.equal(ws.getCell('I7').formula, 'SUM(I8:I120)');
      assert.equal(ws.getCell('I7').result, 178);
      assert.equal(ws.getCell('J7').formula, 'SUM(J8:J120)');
      assert.equal(ws.getCell('J7').result, 33820);
      assert.equal(ws.getCell('K7').formula, 'SUM(K8:K120)');
      assert.equal(ws.getCell('K7').result, 3000);
      assert.equal(ws.getCell('L7').formula, 'SUM(L8:L120)');
      assert.equal(ws.getCell('L7').result, 2000);
      assert.equal(ws.getCell('M7').formula, 'SUM(M8:M120)');
      assert.equal(ws.getCell('M7').result, 10000);
      assert.equal(ws.getCell('N7').formula, 'SUM(N8:N120)');
      assert.equal(ws.getCell('N7').result, 0);
      assert.equal(ws.getCell('O7').formula, 'SUM(O8:O120)');
      assert.equal(ws.getCell('O7').result, 0);
      assert.equal(ws.getCell('P7').formula, 'SUM(P8:P120)');
      assert.equal(ws.getCell('P7').result, 48820);

      // Dropdown dataValidations preserved
      assert.deepEqual(ws.getCell('C10').dataValidation?.formulae, ['목록!$A$2:$A$8']);
      assert.deepEqual(ws.getCell('D10').dataValidation?.formulae, ['목록!$C$2:$C$5']);
      assert.deepEqual(ws.getCell('E10').dataValidation?.formulae, ['목록!$E$2:$E$38']);
      assert.deepEqual(ws.getCell('E11').dataValidation?.formulae, ['목록!$E$2:$E$37']);
      assert.equal(ws.getCell('C10').dataValidation?.type, 'list');
      assert.equal(ws.getCell('D10').dataValidation?.type, 'list');

      // Admin user_id parameter works too
      const adminExportRes = await fetch(`${baseUrl}/api/export/expense?user_id=1&month=2026-12`);
      assert.equal(adminExportRes.status, 200);

      // >71 trips rejected with 400
      const tooManyTrips = Array.from({ length: 72 }, (_, i) => ({
        id: i + 1,
        depart_at: '2026-12-01T00:00:00Z',
        distance_km: 10,
      }));
      await assert.rejects(
        () => generateExpenseBuffer({
          user: { name: '김민수', department: '영업팀' },
          trips: tooManyTrips,
          fuelRatePerKm: 190,
        }),
        (err) => err.status === 400,
      );
    },
  );
});
