import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { makeTestPng, startTestServer } from './helpers.js';

async function completeTrip(srv, { user, vehicle, start, stop, odo1, odo2, fuel = null, seedBase = 1 }) {
  const draft = await srv.req('/trips', {
    method: 'POST',
    user,
    body: { vehicle, project: 1, origin: '본사', destination: '판교' },
  });
  assert.equal(draft.status, 200);
  const id = draft.data.id;

  await srv.uploadPhoto(id, 'start', makeTestPng(seedBase));
  const st = await srv.req(`/trips/${id}/start`, { method: 'POST', user, body: { at: start, odo: odo1 } });
  assert.equal(st.status, 200);

  if (fuel) {
    const fl = await srv.req(`/trips/${id}/fuel`, { method: 'PUT', user, body: fuel });
    assert.equal(fl.status, 200);
  }

  await srv.uploadPhoto(id, 'end', makeTestPng(seedBase + 1));
  const fn = await srv.req(`/trips/${id}/finish`, { method: 'POST', user, body: { at: stop, odo: odo2 } });
  assert.equal(fn.status, 200);
  return fn.data;
}

test('Personal vehicle settlement calculation, rate snapshot immutability, and Excel export (Scenarios 2, 14)', async () => {
  const srv = await startTestServer();
  try {
    // 25,086 -> 25,214 = 128 km
    const t = await completeTrip(srv, {
      user: 1,
      vehicle: 2, // personal vehicle
      start: '2026-12-19T09:00:00+09:00',
      stop: '2026-12-19T11:30:00+09:00',
      odo1: 25086,
      odo2: 25214,
    });
    assert.equal(t.km, 128);

    // Corporate fuel endpoint must reject personal vehicle
    const badFuel = await srv.req(`/trips/${t.id}/fuel`, {
      method: 'PUT',
      user: 1,
      body: { liters: 20, amount: 32000, card: 'personal' },
    });
    assert.equal(badFuel.status, 409);

    // Submit personal expense (verification case: 128*190=24320 + 3000 + 2000 + 10000 = 39320)
    const expPayload = {
      document: 'EN-2026-1219',
      waypoint: '오창',
      account: '여비교통비',
      purpose: '국내출장',
      company: '예시 고객사',
      memo: '=1+1', // formula injection test
      toll: 3000,
      parking: 2000,
      daily: 10000,
      holiday: 0,
      other: 0,
    };
    const exp = await srv.req(`/trips/${t.id}/expenses`, { method: 'POST', user: 1, body: expPayload });
    assert.equal(exp.status, 200);
    assert.equal(exp.data.rate, 190);
    assert.equal(exp.data.fuel, 24320);
    assert.equal(exp.data.total, 39320);

    // Duplicate expense submission blocked with 409
    const dupExp = await srv.req(`/trips/${t.id}/expenses`, { method: 'POST', user: 1, body: expPayload });
    assert.equal(dupExp.status, 409);

    // Admin updates December rate to 210 -> existing submitted expense MUST keep 190!
    const rateUp = await srv.req('/rates/2026-12', { method: 'PUT', user: 3, body: { rate: 210 } });
    assert.equal(rateUp.status, 200);
    assert.equal(rateUp.data.rate, 210);

    // Export personal Excel and re-open to verify cells, formulas, dropdowns, and no formula injection
    const xlsxRes = await srv.req('/exports/personal?month=2026-12', { user: 1 });
    assert.equal(xlsxRes.status, 200);
    assert.ok(xlsxRes.headers.get('content-type').includes('spreadsheetml'));

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.data);
    const sh = wb.getWorksheet('개인경비 청구 내역서');
    assert.ok(sh);
    assert.equal(sh.getCell('A4').value, '개발팀');
    assert.equal(sh.getCell('B4').value, '데모A');
    assert.equal(sh.getCell('R6').value, 190); // Preserved snapshot rate!
    assert.equal(sh.getCell('I10').value, 128);
    assert.equal(sh.getCell('J10').value.formula, '$R$6*I10');
    assert.equal(sh.getCell('J10').value.result, 24320);
    assert.equal(sh.getCell('P10').value.formula, 'SUM(J10:O10)');
    assert.equal(sh.getCell('P10').value.result, 39320);
    assert.equal(sh.getCell('R10').value, '=1+1'); // plain string, not formula object
    assert.equal(typeof sh.getCell('R10').value, 'string');

    // Hidden dropdown list sheet & data validations preserved (supports both standard and x14 extLst validations)
    const listSheet = wb.getWorksheet('목록');
    assert.ok(listSheet);
    assert.equal(listSheet.state, 'hidden');
    const outZip = await JSZip.loadAsync(xlsxRes.data);
    const sheetFiles = Object.keys(outZip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f));
    const allXml = (await Promise.all(sheetFiles.map((f) => outZip.file(f).async('string')))).join('\n');
    const hasInlineValidation = Boolean(sh.getCell('C10').dataValidation?.formulae?.[0]?.includes('목록'));
    const hasX14Validation = allXml.includes('dataValidation') && allXml.includes('목록');
    assert.ok(hasInlineValidation || hasX14Validation, 'Expected dropdown validation referencing 목록 sheet');
  } finally {
    await srv.stop();
  }
});

test('Corporate vehicle Excel export & 28-row pagination (Scenario 13)', async () => {
  const srv = await startTestServer();
  try {
    // Create 1 confirmed trip with fuel and verify all 12 columns
    const t = await completeTrip(srv, {
      user: 1,
      vehicle: 1,
      start: '2026-12-01T09:00:00+09:00',
      stop: '2026-12-01T11:30:00+09:00',
      odo1: 25086,
      odo2: 25214,
      fuel: { liters: 20, amount: 32000, card: 'corporate' },
      seedBase: 10,
    });

    await srv.req(`/trips/${t.id}/review`, {
      method: 'PATCH',
      user: 3,
      body: { version: t.version, review: 'checked', reason: '확인 완료' },
    });

    // Non-admin cannot export corporate logbook -> 403
    assert.equal((await srv.req('/exports/corporate?vehicle=1&month=2026-12', { user: 1 })).status, 403);

    const xlsxRes = await srv.req('/exports/corporate?vehicle=1&month=2026-12', { user: 3 });
    assert.equal(xlsxRes.status, 200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.data);
    const sh = wb.getWorksheet('Sheet1');
    assert.ok(sh);
    assert.equal(sh.getCell('A1').value, '업무용 차량 운행기록부 (12가 3456 / 카니발)');
    assert.equal(sh.getCell('A5').value, '12/1');
    assert.equal(sh.getCell('B5').value, '09:00');
    assert.equal(sh.getCell('C5').value, '12/1');
    assert.equal(sh.getCell('D5').value, '11:30');
    assert.equal(sh.getCell('E5').value, '개발팀');
    assert.equal(sh.getCell('F5').value, '데모A');
    assert.equal(sh.getCell('G5').value, 25086);
    assert.equal(sh.getCell('H5').value, 25214);
    assert.equal(sh.getCell('I5').value, 128);
    assert.equal(sh.getCell('J5').value, '판교');
    assert.equal(sh.getCell('K5').value, '20 / 32,000');
    assert.equal(sh.getCell('L5').value, '법인');

    // Insert 27 more checked corporate trips (total 28 > 27 rows/sheet) to verify multi-sheet split
    const ins = srv.db.prepare(
      `INSERT INTO trips(driver, vehicle, project, origin, destination, state, start, stop, odo1, odo2, review, flags, details, version)
       VALUES (1, 1, 1, '본사', '수원', 'done', ?, ?, ?, ?, 'checked', '', '{}', 1)`
    );
    for (let i = 2; i <= 28; i += 1) {
      const dd = String(i).padStart(2, '0');
      ins.run(`2026-12-${dd}T09:00:00+09:00`, `2026-12-${dd}T10:00:00+09:00`, 25214 + i * 10, 25224 + i * 10);
    }

    const multiRes = await srv.req('/exports/corporate?vehicle=1&month=2026-12', { user: 3 });
    assert.equal(multiRes.status, 200);
    assert.equal(multiRes.headers.get('x-export-sheets'), '2');

    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(multiRes.data);
    assert.equal(wb2.worksheets.length, 2);
    assert.equal(wb2.worksheets[0].getCell('I31').value, 10); // 27th row on page 1 (row 31)
    assert.equal(wb2.worksheets[1].getCell('I5').value, 10); // 28th row on page 2 (row 5)
  } finally {
    await srv.stop();
  }
});

test('Personal Excel export 72-row pagination across 2 sheets', async () => {
  const srv = await startTestServer();
  try {
    const insTrip = srv.db.prepare(
      `INSERT INTO trips(driver, vehicle, project, origin, destination, state, start, stop, odo1, odo2, review, flags, details, version)
       VALUES (1, 2, 1, '본사', '판교', 'done', ?, ?, ?, ?, 'pending', '', '{}', 1)`
    );
    const insExp = srv.db.prepare(
      `INSERT INTO expenses(trip, rate, extras, fuel_amount, total_amount, document, waypoint, account, purpose, company, memo, toll, parking, daily, holiday, other, created_at, updated_at)
       VALUES (?, 190, 0, 1900, 1900, ?, NULL, '여비교통비', '외근', '고객사', '방문', 0, 0, 0, 0, 0, '2026-12-01T09:00:00+09:00', '2026-12-01T09:00:00+09:00')`
    );

    for (let i = 1; i <= 72; i += 1) {
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      const hour = String(8 + Math.floor((i - 1) / 28) * 3).padStart(2, '0');
      const info = insTrip.run(
        `2026-12-${day}T${hour}:00:00+09:00`,
        `2026-12-${day}T${hour}:30:00+09:00`,
        10000 + i * 10,
        10010 + i * 10
      );
      insExp.run(Number(info.lastInsertRowid), `DOC-${i}`);
    }

    const res = await srv.req('/exports/personal?month=2026-12', { user: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-export-sheets'), '2');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.data);
    const dataSheets = wb.worksheets.filter((s) => s.name !== '목록');
    assert.equal(dataSheets.length, 2);
    assert.equal(dataSheets[0].getCell('I80').value, 10); // 71st row on page 1 (row 80)
    assert.equal(dataSheets[1].getCell('I10').value, 10); // 72nd row on page 2 (row 10)
  } finally {
    await srv.stop();
  }
});

test('Official personal template: 5 rows and 2 pages stay valid for Excel', async (t) => {
  const { generatePersonalWorkbook, locateTemplatePath } = await import('../server/finance/excel.js');
  if (!locateTemplatePath('personal')) return t.skip('official template not present');
  const base = { driver: 1, driver_name: '데모A', driver_dept: '개발팀', expense_rate: 190, origin: '본사', destination: '판교', km: 10 };
  const rows = Array.from({ length: 75 }, (_, i) => ({ ...base, start: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T09:00:00+09:00` }));
  for (const n of [5, 75]) {
    const { buffer } = await generatePersonalWorkbook(rows.slice(0, n));
    const zip = await JSZip.loadAsync(buffer);
    for (const p of Object.keys(zip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))) {
      const xml = await zip.file(p).async('string');
      const root = xml.match(/<worksheet\b[^>]*>/)[0];
      // every prefix used on elements/attributes must be declared somewhere in the part
      for (const prefix of new Set([...xml.matchAll(/[<\s](\w+):\w+[\s=>]/g)].map((m) => m[1]))) {
        if (prefix === 'xmlns') continue;
        assert.ok(xml.includes(`xmlns:${prefix}=`), `${p}: prefix ${prefix} undeclared (root ${root.slice(0, 80)})`);
      }
    }
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const sh = wb.worksheets[0];
    assert.ok(sh.getCell('A10').value instanceof Date);
    assert.match(sh.getCell('B12').value.formula, /TEXT\(A12/);
  }
});
