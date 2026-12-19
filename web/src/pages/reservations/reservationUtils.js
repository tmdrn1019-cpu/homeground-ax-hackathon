export const STORAGE_USER_KEY = 'enscape_mobile_user_id';

const KST_TIMEZONE = 'Asia/Seoul';
const TIMELINE_START_HOUR = 8;
const TIMELINE_END_HOUR = 20;

const kstPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: KST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getKstParts(dateOrIso) {
  const date = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
  if (Number.isNaN(date.getTime())) return null;
  const map = {};
  for (const part of kstPartsFormatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === '24' ? '00' : map.hour,
    minute: map.minute,
  };
}

export function getTodayKstDate() {
  const p = getKstParts(new Date());
  return `${p.year}-${p.month}-${p.day}`;
}

export function getKstDateString(isoString) {
  const p = getKstParts(isoString);
  return p ? `${p.year}-${p.month}-${p.day}` : '';
}

export function shiftDateString(dateStr, deltaDays) {
  const baseMs = Date.parse(`${dateStr}T12:00:00+09:00`);
  if (Number.isNaN(baseMs)) return getTodayKstDate();
  const next = new Date(baseMs + deltaDays * 24 * 60 * 60 * 1000);
  const p = getKstParts(next);
  return `${p.year}-${p.month}-${p.day}`;
}

export function toKstDateTimeLocal(isoString) {
  const p = getKstParts(isoString);
  if (!p) return '';
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function fromDateTimeLocalToIso(localStr) {
  if (!localStr || typeof localStr !== 'string') return '';
  const trimmed = localStr.trim();
  if (!trimmed) return '';
  // Treat datetime-local inputs in Asia/Seoul (+09:00) so UI display and submission always align.
  const hasSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(trimmed);
  const withOffset = hasSeconds ? `${trimmed}+09:00` : `${trimmed}:00+09:00`;
  const date = new Date(withOffset);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString();
}

export function formatKstPeriod(startIso, endIso) {
  const s = getKstParts(startIso);
  const e = getKstParts(endIso);
  if (!s || !e) return '-';
  const sameDay = s.year === e.year && s.month === e.month && s.day === e.day;
  if (sameDay) {
    return `${s.month}/${s.day} ${s.hour}:${s.minute}~${e.hour}:${e.minute}`;
  }
  return `${s.month}/${s.day} ${s.hour}:${s.minute}~${e.month}/${e.day} ${e.hour}:${e.minute}`;
}

export function formatSuggestionRange(startIso, endIso, referenceLocalStart) {
  const s = getKstParts(startIso);
  const e = getKstParts(endIso);
  if (!s || !e) return '';
  const refDate = typeof referenceLocalStart === 'string' ? referenceLocalStart.slice(0, 10) : '';
  const startDate = `${s.year}-${s.month}-${s.day}`;
  const sameEndDay = s.year === e.year && s.month === e.month && s.day === e.day;

  if (sameEndDay && refDate === startDate) {
    return `${s.hour}:${s.minute}~${e.hour}:${e.minute}`;
  }
  if (sameEndDay) {
    return `${s.month}/${s.day} ${s.hour}:${s.minute}~${e.hour}:${e.minute}`;
  }
  return `${s.month}/${s.day} ${s.hour}:${s.minute}~${e.month}/${e.day} ${e.hour}:${e.minute}`;
}

export function getDefaultSlotForDate(dateStr) {
  const today = getTodayKstDate();
  if (dateStr === today) {
    const nowP = getKstParts(new Date());
    const nextHour = Number(nowP.hour) + 1;
    if (nextHour <= 22) {
      const startHour = Math.max(TIMELINE_START_HOUR, nextHour);
      const endHour = Math.min(23, startHour + 1);
      return {
        start: `${dateStr}T${pad2(startHour)}:00`,
        end: `${dateStr}T${pad2(endHour)}:00`,
      };
    }
    const tomorrow = shiftDateString(dateStr, 1);
    return {
      start: `${tomorrow}T09:00`,
      end: `${tomorrow}T10:00`,
    };
  }
  return {
    start: `${dateStr}T09:00`,
    end: `${dateStr}T10:00`,
  };
}

export const TIMELINE_HOURS = Array.from(
  { length: TIMELINE_END_HOUR - TIMELINE_START_HOUR },
  (_, idx) => TIMELINE_START_HOUR + idx,
);

export const TIMELINE_TICKS = [8, 10, 12, 14, 16, 18, 20];

export function computeVehicleTimeline(reservations, dateStr) {
  const windowStartMs = Date.parse(`${dateStr}T${pad2(TIMELINE_START_HOUR)}:00:00+09:00`);
  const windowEndMs = Date.parse(`${dateStr}T${pad2(TIMELINE_END_HOUR)}:00:00+09:00`);
  const totalMs = windowEndMs - windowStartMs;

  const blocks = [];
  const outside = [];

  for (const r of reservations) {
    const startMs = Date.parse(r.start_at);
    const endMs = Date.parse(r.end_at);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;

    if (endMs <= windowStartMs || startMs >= windowEndMs) {
      outside.push(r);
      continue;
    }

    const clampedStart = Math.max(startMs, windowStartMs);
    const clampedEnd = Math.min(endMs, windowEndMs);
    const leftPct = ((clampedStart - windowStartMs) / totalMs) * 100;
    const widthPct = Math.max(((clampedEnd - clampedStart) / totalMs) * 100, 2.5);

    blocks.push({
      id: r.id,
      leftPct,
      widthPct,
      reservation: r,
    });
  }

  return { blocks, outside };
}

export async function sendJson(url, method, body) {
  const options = {
    method,
    headers: {},
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const res = await fetch(url, options);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  return { ok: res.ok, status: res.status, data };
}
