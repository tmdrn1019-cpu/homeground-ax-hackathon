import { AppError } from './errors.js';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const ISO_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
export const MONTH_RE = /^20\d{2}-(0[1-9]|1[0-2])$/;
export const DATE_RE = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatKstDateObj(date) {
  const kst = new Date(date.getTime() + KST_OFFSET_MS);
  const y = kst.getUTCFullYear();
  const m = pad2(kst.getUTCMonth() + 1);
  const d = pad2(kst.getUTCDate());
  const hh = pad2(kst.getUTCHours());
  const mm = pad2(kst.getUTCMinutes());
  const ss = pad2(kst.getUTCSeconds());
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}+09:00`;
}

export function nowKst() {
  return formatKstDateObj(new Date());
}

export function toKstIso(input, fieldName = 'time') {
  if (typeof input !== 'string' || !ISO_TZ_RE.test(input.trim())) {
    throw new AppError(422, 'TIME', `${fieldName}은(는) 시간대(+09:00 또는 Z)가 포함된 ISO 형식이어야 합니다.`);
  }
  const ms = Date.parse(input.trim());
  if (!Number.isFinite(ms)) {
    throw new AppError(422, 'TIME', `${fieldName} 값이 올바른 날짜/시각이 아닙니다.`);
  }
  return formatKstDateObj(new Date(ms));
}

export function parseMonthOrThrow(month) {
  if (typeof month !== 'string' || !MONTH_RE.test(month)) {
    throw new AppError(422, 'INVALID_MONTH', '월 형식은 YYYY-MM 이어야 합니다.');
  }
  return month;
}

export function parseDateOrThrow(dateStr, field = 'date') {
  if (typeof dateStr !== 'string' || !DATE_RE.test(dateStr)) {
    throw new AppError(422, 'INVALID_DATE', `${field} 형식은 YYYY-MM-DD 이어야 합니다.`);
  }
  return dateStr;
}

export function kstDatePart(iso) {
  return typeof iso === 'string' && iso.length >= 10 ? iso.slice(0, 10) : '';
}

export function kstTimePart(iso) {
  return typeof iso === 'string' && iso.length >= 16 ? iso.slice(11, 16) : '';
}

export function kstMonthPart(iso) {
  return typeof iso === 'string' && iso.length >= 7 ? iso.slice(0, 7) : '';
}

export function addMinutesKst(iso, minutes) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return formatKstDateObj(new Date(ms + minutes * 60 * 1000));
}

export function diffMinutes(startIso, stopIso) {
  return Math.round((Date.parse(stopIso) - Date.parse(startIso)) / 60000);
}
