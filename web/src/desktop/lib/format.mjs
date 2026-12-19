// KST 표시와 숫자 포맷. 서버 시각은 +09:00 포함 ISO 문자열이다.
const TZ = 'Asia/Seoul';
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

// EXIF 촬영 시각은 시간대 없는 '2026:12:19 09:00:00' 원문이다. 한국 시각으로 읽는다.
const EXIF = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/;

export function kstParts(iso) {
  if (!iso) return null;
  const s = String(iso).trim();
  const d = new Date(EXIF.test(s) ? s.replace(EXIF, '$1-$2-$3T$4+09:00') : s);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { y: p.year, m: p.month, d: p.day, hh: p.hour, mm: p.minute, wd: WEEK[wd] };
}

export const fmtDate = (iso) => { const p = kstParts(iso); return p ? `${p.m}.${p.d} ${p.wd}` : '-'; };
export const fmtTime = (iso) => { const p = kstParts(iso); return p ? `${p.hh}:${p.mm}` : '-'; };
export const fmtDateTime = (iso) => { const p = kstParts(iso); return p ? `${p.m}.${p.d} ${p.hh}:${p.mm}` : '-'; };
export const fmtFullDate = (iso) => { const p = kstParts(iso); return p ? `${p.y}. ${p.m}. ${p.d}. ${p.wd}` : '-'; };
export const dayKey = (iso) => { const p = kstParts(iso); return p ? `${p.y}-${p.m}-${p.d}` : ''; };
export const monthKey = (iso) => dayKey(iso).slice(0, 7);

export function todayKst() { return dayKey(new Date().toISOString()); }

// 'YYYY-MM-DD' + 'HH:MM' -> KST ISO
export function toIso(day, time = '00:00') { return `${day}T${time}:00+09:00`; }

// datetime-local 값 <-> KST ISO
export function toLocalInput(iso) {
  const p = kstParts(iso);
  return p ? `${p.y}-${p.m}-${p.d}T${p.hh}:${p.mm}` : '';
}
export function fromLocalInput(v) { return v ? `${v}:00+09:00` : null; }

export const num = (n) => (n == null || Number.isNaN(Number(n)) ? '-' : Number(n).toLocaleString('ko-KR'));
export const km = (n) => (n == null ? '-' : `${num(n)} km`);
export const won = (n) => (n == null ? '-' : `${num(n)}원`);

export function monthLabel(month) {
  const [y, m] = month.split('-');
  return `${y}년 ${Number(m)}월`;
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// from~to 사이의 월 목록 (포함)
export function monthsBetween(from, to) {
  const out = [];
  if (!/^\d{4}-\d{2}/.test(from || '') || !/^\d{4}-\d{2}/.test(to || '')) return out;
  let cur = from.slice(0, 7);
  const end = to.slice(0, 7);
  while (cur <= end && out.length < 24) { out.push(cur); cur = shiftMonth(cur, 1); }
  return out;
}

export function hoursBetween(a, b) { return Math.round(((new Date(b) - new Date(a)) / 36e5) * 10) / 10; }
