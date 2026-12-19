import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { AppError } from '../utils/errors.js';
import { kstDatePart, kstTimePart, nowKst } from '../utils/time.js';

const CORP_ROWS_PER_SHEET = 27; // rows 5..31
const PERSONAL_ROWS_PER_SHEET = 71; // rows 10..80

const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

function weekdayKo(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00Z`);
  return Number.isFinite(d.getTime()) ? WEEKDAYS_KO[d.getUTCDay()] : '';
}

// Template sample writes "1/14": a full ISO date wraps in the narrow date columns.
function shortDate(dateStr) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(dateStr || '');
  return m ? `${Number(m[1])}/${Number(m[2])}` : safeText(dateStr);
}

function fuelLabel(liters, amount) {
  return `${liters} / ${Number(amount ?? 0).toLocaleString('en-US')}`;
}

function safeText(val) {
  if (val === null || val === undefined) return '';
  return String(val);
}

export function locateTemplatePath(kind, customDir = process.env.TEMPLATES_DIR) {
  const candidates = [];
  if (customDir) {
    candidates.push(path.resolve(customDir, `${kind}.xlsx`));
    if (fs.existsSync(customDir) && fs.statSync(customDir).isDirectory()) {
      for (const name of fs.readdirSync(customDir)) {
        const nfc = name.normalize('NFC');
        if (!nfc.toLowerCase().endsWith('.xlsx')) continue;
        if (kind === 'corporate' && (nfc.includes('운행') || nfc.toLowerCase().includes('corporate'))) {
          candidates.push(path.join(customDir, name));
        }
        if (kind === 'personal' && (nfc.includes('경비') || nfc.includes('개인') || nfc.toLowerCase().includes('personal'))) {
          candidates.push(path.join(customDir, name));
        }
      }
    }
  }

  const officialDir = path.resolve('차량관리솔루션 개발양식');
  if (fs.existsSync(officialDir) && fs.statSync(officialDir).isDirectory()) {
    for (const name of fs.readdirSync(officialDir)) {
      const nfc = name.normalize('NFC');
      if (!nfc.toLowerCase().endsWith('.xlsx')) continue;
      if (kind === 'corporate' && (nfc.includes('운행') || nfc.toLowerCase().includes('corporate'))) {
        candidates.push(path.join(officialDir, name));
      }
      if (kind === 'personal' && (nfc.includes('경비') || nfc.includes('개인') || nfc.toLowerCase().includes('personal'))) {
        candidates.push(path.join(officialDir, name));
      }
    }
  }

  candidates.push(path.resolve('templates', `${kind}.xlsx`));
  candidates.push(path.resolve('local', `${kind}.xlsx`));

  for (const file of candidates) {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return file;
    }
  }
  return null;
}

function styleHeaderCell(cell) {
  cell.font = { name: 'Malgun Gothic', size: 10, bold: true };
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9EFF7' } };
  cell.border = {
    top: { style: 'thin' },
    left: { style: 'thin' },
    bottom: { style: 'thin' },
    right: { style: 'thin' },
  };
}

function styleDataCell(cell, align = 'center') {
  cell.font = { name: 'Malgun Gothic', size: 10 };
  cell.alignment = { horizontal: align, vertical: 'middle' };
  cell.border = {
    top: { style: 'thin' },
    left: { style: 'thin' },
    bottom: { style: 'thin' },
    right: { style: 'thin' },
  };
}

function populateCorporateTemplateSheet(sheet) {
  sheet.mergeCells('A1:L1');
  sheet.getCell('A1').font = { name: 'Malgun Gothic', size: 14, bold: true };
  sheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 28;

  const headers = [
    '출발일',
    '출발시각',
    '도착일',
    '도착시각',
    '부서',
    '성명',
    '주행 전(km)',
    '주행 후(km)',
    '운행거리(km)',
    '목적지',
    '주유량 / 금액',
    '카드구분',
  ];
  const widths = [13, 10, 13, 10, 12, 11, 13, 13, 13, 22, 18, 10];
  widths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });

  const headerRow = sheet.getRow(4);
  headerRow.height = 24;
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    styleHeaderCell(cell);
  });

  // Pre-format rows 5..31
  for (let r = 5; r <= 31; r += 1) {
    for (let c = 1; c <= 12; c += 1) {
      styleDataCell(sheet.getCell(r, c), c === 10 ? 'left' : c >= 7 && c <= 9 ? 'right' : 'center');
    }
  }
}

function populatePersonalTemplateSheets(workbook) {
  const sheet = workbook.addWorksheet('개인경비 청구 내역서');
  const listSheet = workbook.addWorksheet('목록');
  listSheet.state = 'hidden';

  const accounts = ['여비교통비', '차량유지비', '복리후생비', '기타경비'];
  const purposes = ['외근', '국내출장', '고객사 방문', '현장점검', '교육'];
  listSheet.getCell('A1').value = '계정과목';
  listSheet.getCell('B1').value = '구분';
  accounts.forEach((a, i) => {
    listSheet.getCell(i + 2, 1).value = a;
  });
  purposes.forEach((p, i) => {
    listSheet.getCell(i + 2, 2).value = p;
  });

  sheet.mergeCells('A1:R1');
  sheet.getCell('A1').value = '개인차량 경비 지출 내역서';
  sheet.getCell('A1').font = { name: 'Malgun Gothic', size: 15, bold: true };
  sheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 30;

  sheet.getCell('A3').value = '사용부서';
  sheet.getCell('B3').value = '작성자';
  sheet.getCell('C3').value = '작성일';
  ['A3', 'B3', 'C3'].forEach((ref) => styleHeaderCell(sheet.getCell(ref)));
  ['A4', 'B4', 'C4'].forEach((ref) => styleDataCell(sheet.getCell(ref)));

  sheet.getCell('Q6').value = '유류비 단가(원/km)';
  styleHeaderCell(sheet.getCell('Q6'));
  sheet.getCell('R6').value = 190;
  sheet.getCell('R6').numFmt = '#,##0';
  styleDataCell(sheet.getCell('R6'), 'right');

  const headers = [
    '운행일',
    '요일',
    '계정과목',
    '구분',
    '업체명',
    '출발지',
    '경유지',
    '도착지',
    '소요거리(km)',
    '유류환산(원)',
    '통행료',
    '주차료',
    '일비',
    '휴일근무비',
    '기타비용',
    '합계',
    '프로젝트',
    '적요',
  ];
  const widths = [12, 6, 13, 12, 16, 12, 12, 12, 12, 13, 10, 10, 10, 11, 10, 13, 18, 22];
  widths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });

  const headerRow = sheet.getRow(9);
  headerRow.height = 24;
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    styleHeaderCell(cell);
  });

  for (let r = 10; r <= 80; r += 1) {
    for (let c = 1; c <= 18; c += 1) {
      const cell = sheet.getCell(r, c);
      styleDataCell(cell, c >= 9 && c <= 16 ? 'right' : c === 5 || c >= 17 ? 'left' : 'center');
      if (c >= 9 && c <= 16) {
        cell.numFmt = '#,##0';
      }
    }
    sheet.getCell(r, 3).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['목록!$A$2:$A$5'],
    };
    sheet.getCell(r, 4).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['목록!$B$2:$B$6'],
    };
  }

  return sheet;
}

function cloneSheetStructure(workbook, templateSheet, newName) {
  const clone = workbook.addWorksheet(newName);
  const modelCopy = JSON.parse(JSON.stringify(templateSheet.model));
  modelCopy.name = newName;
  modelCopy.id = clone.id;
  clone.model = modelCopy;
  return clone;
}

function clearDataRange(sheet, startRow, endRow, maxCol, skipCols = []) {
  for (let r = startRow; r <= endRow; r += 1) {
    for (let c = 1; c <= maxCol; c += 1) {
      if (skipCols.includes(c)) continue;
      sheet.getCell(r, c).value = null;
    }
  }
}

async function restoreX14Validations(templatePath, outBuffer) {
  try {
    const srcZip = await JSZip.loadAsync(fs.readFileSync(templatePath));
    const srcSheetXml = await srcZip.file('xl/worksheets/sheet1.xml')?.async('string');
    if (!srcSheetXml) return outBuffer;
    const extMatch = srcSheetXml.match(/<extLst[\s\S]*?<\/extLst>/);
    if (!extMatch) return outBuffer;
    // The x14 block uses prefixes (x14, xm, xr...) declared only on the template's root; copy them or Excel rejects the file.
    const srcRoot = srcSheetXml.match(/<worksheet\b[^>]*>/)?.[0] ?? '';
    const srcNs = [...srcRoot.matchAll(/xmlns:(\w+)="[^"]*"/g)];

    const outZip = await JSZip.loadAsync(outBuffer);
    const sheetPaths = Object.keys(outZip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p))
      .sort();
    let modified = false;
    for (const p of sheetPaths) {
      const xml = await outZip.file(p).async('string');
      // Only attach x14 validations to expense data sheets (skip hidden '목록' list sheet)
      if (!xml.includes('<extLst') && (xml.includes('$R$6') || xml.includes('SUM(J'))) {
        const fixed = xml.replace(/<worksheet\b[^>]*>/, (root) => {
          let r = root;
          const added = [];
          for (const [decl, prefix] of srcNs) {
            if (!r.includes(`xmlns:${prefix}=`)) {
              r = r.replace(/>$/, ` ${decl}>`);
              added.push(prefix);
            }
          }
          // Mark new prefixes ignorable so older readers skip them, as the template does.
          const ignorable = added.filter((pfx) => pfx !== 'r' && pfx !== 'mc');
          if (ignorable.length) {
            r = r.includes('mc:Ignorable="')
              ? r.replace(/mc:Ignorable="([^"]*)"/, (_, v) => `mc:Ignorable="${[...new Set([...v.split(/\s+/).filter(Boolean), ...ignorable])].join(' ')}"`)
              : r;
          }
          return r;
        });
        outZip.file(p, fixed.replace('</worksheet>', `${extMatch[0]}</worksheet>`));
        modified = true;
      }
    }
    if (modified) {
      return await outZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    }
    return outBuffer;
  } catch {
    return outBuffer;
  }
}

function chunkArray(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

export async function generateCorporateWorkbook(rows, options = {}) {
  const templatePath = options.templatePath ?? locateTemplatePath('corporate', options.templatesDir);
  const allowSynthetic = options.allowSynthetic ?? process.env.ALLOW_SYNTHETIC_TEMPLATE !== 'false';

  if (!templatePath && !allowSynthetic) {
    throw new AppError(503, 'TEMPLATE_MISSING', '법인차량 운행기록부 엑셀 양식을 찾을 수 없습니다.');
  }

  const workbook = new ExcelJS.Workbook();
  let baseSheet;
  if (templatePath) {
    await workbook.xlsx.readFile(templatePath);
    baseSheet = workbook.getWorksheet('Sheet1') || workbook.worksheets[0];
  } else {
    baseSheet = workbook.addWorksheet('Sheet1');
    populateCorporateTemplateSheet(baseSheet);
  }

  // Group by vehicle first so each sheet title matches a single corporate vehicle
  const byVehicle = new Map();
  for (const r of rows) {
    const key = String(r.vehicle);
    if (!byVehicle.has(key)) byVehicle.set(key, []);
    byVehicle.get(key).push(r);
  }

  const pages = [];
  for (const [, vRows] of byVehicle.entries()) {
    const chunks = chunkArray(vRows, CORP_ROWS_PER_SHEET);
    chunks.forEach((chunk, idx) => {
      pages.push({ rows: chunk, plate: chunk[0].plate, model: chunk[0].model, pageIndex: idx + 1, totalPages: chunks.length });
    });
  }

  const usedSheets = [];
  pages.forEach((page, idx) => {
    let sh;
    if (idx === 0) {
      sh = baseSheet;
    } else {
      const sheetName = `${baseSheet.name} (${idx + 1})`.slice(0, 31);
      sh = cloneSheetStructure(workbook, baseSheet, sheetName);
      clearDataRange(sh, 5, 31, 12);
    }

    const titleSuffix = page.totalPages > 1 ? ` (${page.pageIndex}/${page.totalPages})` : '';
    sh.getCell('A1').value = `업무용 차량 운행기록부 (${page.plate} / ${page.model})${titleSuffix}`;

    page.rows.forEach((r, rowIdx) => {
      const rowNum = 5 + rowIdx;
      const fuelText =
        r.fuel_liters !== null && r.fuel_liters !== undefined
          ? fuelLabel(r.fuel_liters, r.fuel_amount)
          : r.details?.liters
            ? fuelLabel(r.details.liters, r.details.amount)
            : '';
      const rawCard = r.fuel_card || r.details?.card || '';
      const cardText = rawCard === 'corporate' ? '법인' : rawCard === 'personal' ? '개인' : '';

      const values = [
        shortDate(kstDatePart(r.start)),
        kstTimePart(r.start),
        shortDate(kstDatePart(r.stop)),
        kstTimePart(r.stop),
        safeText(r.driver_dept),
        safeText(r.driver_name),
        Number(r.odo1),
        Number(r.odo2),
        Number(r.km),
        safeText(r.destination),
        fuelText,
        cardText,
      ];

      values.forEach((val, colIdx) => {
        sh.getCell(rowNum, colIdx + 1).value = val;
      });
    });

    usedSheets.push({ name: sh.name, count: page.rows.length, sumKm: page.rows.reduce((s, r) => s + Number(r.km || 0), 0) });
  });

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  await verifyCorporateBuffer(buffer, usedSheets);
  return { buffer, sheets: usedSheets, templateUsed: templatePath ? 'official' : 'synthetic' };
}

export async function generatePersonalWorkbook(rows, options = {}) {
  const templatePath = options.templatePath ?? locateTemplatePath('personal', options.templatesDir);
  const allowSynthetic = options.allowSynthetic ?? process.env.ALLOW_SYNTHETIC_TEMPLATE !== 'false';

  if (!templatePath && !allowSynthetic) {
    throw new AppError(503, 'TEMPLATE_MISSING', '개인차량 경비 정산 엑셀 양식을 찾을 수 없습니다.');
  }

  const workbook = new ExcelJS.Workbook();
  let baseSheet;
  if (templatePath) {
    await workbook.xlsx.readFile(templatePath);
    baseSheet = workbook.getWorksheet('개인경비 청구 내역서') || workbook.worksheets[0];
  } else {
    baseSheet = populatePersonalTemplateSheets(workbook);
  }

  // Group by (driver, rate) so rate in R6 is always exact per sheet, then paginate every 71 rows
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.driver}:${r.expense_rate}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const pages = [];
  for (const [, gRows] of groups.entries()) {
    const chunks = chunkArray(gRows, PERSONAL_ROWS_PER_SHEET);
    chunks.forEach((chunk, idx) => {
      pages.push({
        rows: chunk,
        rate: Number(chunk[0].expense_rate),
        dept: chunk[0].driver_dept,
        name: chunk[0].driver_name,
        pageIndex: idx + 1,
        totalPages: chunks.length,
      });
    });
  }

  const usedSheets = [];
  const todayStr = kstDatePart(nowKst());

  pages.forEach((page, idx) => {
    let sh;
    if (idx === 0) {
      sh = baseSheet;
    } else {
      const sheetName = `개인경비 청구 내역서 (${idx + 1})`.slice(0, 31);
      sh = cloneSheetStructure(workbook, baseSheet, sheetName);
      clearDataRange(sh, 10, 80, 18, [2, 10, 16]); // formula columns (B weekday, J, P) stay
    }

    sh.getCell('A4').value = safeText(page.dept);
    sh.getCell('B4').value = safeText(page.name);
    if (!templatePath || sh.getCell('C4').value === null) {
      sh.getCell('C4').value = todayStr;
    }
    sh.getCell('R6').value = page.rate;

    let sumKm = 0;
    let sumTotal = 0;

    page.rows.forEach((r, rowIdx) => {
      const rowNum = 10 + rowIdx;
      const dateStr = kstDatePart(r.start);
      const kmVal = Number(r.km || 0);
      const toll = Number(r.toll || 0);
      const parking = Number(r.parking || 0);
      const daily = Number(r.daily || 0);
      const holiday = Number(r.holiday || 0);
      const other = Number(r.other || 0);
      const fuelConverted = kmVal * page.rate;
      const rowTotal = fuelConverted + toll + parking + daily + holiday + other;

      sumKm += kmVal;
      sumTotal += rowTotal;

      // Real date so the template's yy/mm/dd format applies; B keeps the template formula
      // (B12 is a shared-formula master, overwriting it with text breaks the file).
      const dateVal = new Date(`${dateStr}T00:00:00Z`);
      sh.getCell(rowNum, 1).value = Number.isFinite(dateVal.getTime()) ? dateVal : dateStr;
      sh.getCell(rowNum, 2).value = {
        formula: `IF(A${rowNum}="","",TEXT(A${rowNum},"aaaa"))`,
        result: weekdayKo(dateStr) ? `${weekdayKo(dateStr)}요일` : '',
      };
      sh.getCell(rowNum, 3).value = safeText(r.account);
      sh.getCell(rowNum, 4).value = safeText(r.purpose);
      sh.getCell(rowNum, 5).value = safeText(r.company);
      sh.getCell(rowNum, 6).value = safeText(r.origin);
      sh.getCell(rowNum, 7).value = safeText(r.waypoint || '');
      sh.getCell(rowNum, 8).value = safeText(r.destination);
      sh.getCell(rowNum, 9).value = kmVal;
      sh.getCell(rowNum, 10).value = { formula: `$R$6*I${rowNum}`, result: fuelConverted };
      sh.getCell(rowNum, 11).value = toll;
      sh.getCell(rowNum, 12).value = parking;
      sh.getCell(rowNum, 13).value = daily;
      sh.getCell(rowNum, 14).value = holiday;
      sh.getCell(rowNum, 15).value = other;
      sh.getCell(rowNum, 16).value = { formula: `SUM(J${rowNum}:O${rowNum})`, result: rowTotal };
      sh.getCell(rowNum, 17).value = safeText(r.project_name);
      sh.getCell(rowNum, 18).value = safeText(r.memo);
    });

    usedSheets.push({ name: sh.name, count: page.rows.length, rate: page.rate, sumKm, sumTotal });
  });

  let buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  if (templatePath) {
    buffer = await restoreX14Validations(templatePath, buffer);
  }
  await verifyPersonalBuffer(buffer, usedSheets);
  return { buffer, sheets: usedSheets, templateUsed: templatePath ? 'official' : 'synthetic' };
}

async function verifyCorporateBuffer(buffer, expectedSheets) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  for (const exp of expectedSheets) {
    const sh = wb.getWorksheet(exp.name);
    if (!sh) throw new AppError(500, 'EXPORT_VERIFY_FAILED', `시트(${exp.name}) 검증에 실패했습니다.`);
    let actualSum = 0;
    for (let i = 0; i < exp.count; i += 1) {
      const rowNum = 5 + i;
      const dist = Number(sh.getCell(rowNum, 9).value || 0);
      actualSum += dist;
    }
    if (actualSum !== exp.sumKm) {
      throw new AppError(500, 'EXPORT_VERIFY_FAILED', `운행거리 합계 검증 실패 (${actualSum} !== ${exp.sumKm})`);
    }
  }
}

async function verifyPersonalBuffer(buffer, expectedSheets) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  for (const exp of expectedSheets) {
    const sh = wb.getWorksheet(exp.name);
    if (!sh) throw new AppError(500, 'EXPORT_VERIFY_FAILED', `시트(${exp.name}) 검증에 실패했습니다.`);
    if (Number(sh.getCell('R6').value) !== exp.rate) {
      throw new AppError(500, 'EXPORT_VERIFY_FAILED', 'R6 유류비 단가 검증 실패');
    }
    let actualTotal = 0;
    for (let i = 0; i < exp.count; i += 1) {
      const rowNum = 10 + i;
      const jVal = sh.getCell(rowNum, 10).value;
      const pVal = sh.getCell(rowNum, 16).value;
      const rVal = sh.getCell(rowNum, 18).value;
      if (!jVal || typeof jVal !== 'object' || !jVal.formula) {
        throw new AppError(500, 'EXPORT_VERIFY_FAILED', `J${rowNum} 수식 누락`);
      }
      if (!pVal || typeof pVal !== 'object' || !pVal.formula) {
        throw new AppError(500, 'EXPORT_VERIFY_FAILED', `P${rowNum} 합계 수식 누락`);
      }
      if (rVal && typeof rVal === 'object' && rVal.formula) {
        throw new AppError(500, 'EXPORT_VERIFY_FAILED', `R${rowNum} 사용자 입력 수식 차단 위반`);
      }
      actualTotal += Number(pVal.result || 0);
    }
    if (actualTotal !== exp.sumTotal) {
      throw new AppError(500, 'EXPORT_VERIFY_FAILED', `총액 검증 실패 (${actualTotal} !== ${exp.sumTotal})`);
    }
  }
}
