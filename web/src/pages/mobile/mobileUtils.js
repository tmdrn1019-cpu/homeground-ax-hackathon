export const STORAGE_USER_KEY = 'enscape_mobile_user_id';

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toDateTimeLocal(isoString) {
  const date = isoString ? new Date(isoString) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function fromDateTimeLocal(localStr) {
  if (!localStr) return '';
  const date = new Date(localStr);
  if (Number.isNaN(date.getTime())) return '';

  const tzMinutes = -date.getTimezoneOffset();
  const sign = tzMinutes >= 0 ? '+' : '-';
  const absMin = Math.abs(tzMinutes);
  const offH = pad2(Math.floor(absMin / 60));
  const offM = pad2(absMin % 60);

  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:00${sign}${offH}:${offM}`;
}

export function formatShortDateTime(isoString) {
  if (!isoString) return '-';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '-';
  return `${pad2(date.getMonth() + 1)}.${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatFullDateTime(isoString) {
  if (!isoString) return '-';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '-';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatHHMM(isoString) {
  if (!isoString) return '--:--';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '--:--';
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatKm(val) {
  if (val === null || val === undefined || val === '') return '-';
  const num = Number(val);
  if (!Number.isFinite(num)) return '-';
  return num.toLocaleString('ko-KR');
}

export function formatWon(val) {
  if (val === null || val === undefined || val === '') return '0';
  const num = Number(val);
  if (!Number.isFinite(num)) return '0';
  return Math.round(num).toLocaleString('ko-KR');
}

export function tripStatusBadge(trip) {
  if (!trip) return { label: '미확인', variant: 'neutral' };
  if (trip.arrive_at == null && trip.arrive_final_km == null) {
    return { label: '운행 중', variant: 'info' };
  }
  if (trip.admin_status === '확인') {
    return { label: '확인', variant: 'success' };
  }
  if (
    trip.depart_odo_status === '확인 필요'
    || trip.arrive_odo_status === '확인 필요'
    || (Array.isArray(trip.flags) && trip.flags.length > 0)
  ) {
    return { label: '확인 필요', variant: 'warning' };
  }
  return { label: '미확인', variant: 'neutral' };
}

/**
 * Downscales an image file so its longest edge is at most maxEdge px (JPEG quality 0.85).
 * Returns a Blob or null if resizing fails (caller falls back to sending original only).
 */
export async function resizeImageForAi(file, maxEdge = 1600, quality = 0.85) {
  try {
    let source = null;
    let cleanup = () => {};

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      source = bitmap;
      cleanup = () => bitmap.close();
    } else {
      const objectUrl = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      source = img;
      cleanup = () => URL.revokeObjectURL(objectUrl);
    }

    try {
      const srcW = source.width || source.naturalWidth;
      const srcH = source.height || source.naturalHeight;
      if (!srcW || !srcH) return null;

      const longEdge = Math.max(srcW, srcH);
      const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, targetW, targetH);

      const blob = await new Promise((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/jpeg', quality);
      });
      return blob || null;
    } finally {
      cleanup();
    }
  } catch {
    return null;
  }
}
