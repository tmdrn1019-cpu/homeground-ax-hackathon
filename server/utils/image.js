import exifr from 'exifr';
import { AppError } from './errors.js';
import { formatKstDateObj } from './time.js';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8MB
export const MAX_IMAGE_PIXELS = 25_000_000; // 25MP

function parsePngDimensions(buf) {
  if (buf.length < 24) return null;
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { format: 'PNG', mimeType: 'image/png', ext: '.png', width, height };
}

function parseJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = buf[offset + 1];
    while (marker === 0xff && offset + 2 < buf.length) {
      offset += 1;
      marker = buf[offset + 1];
    }
    // Standalone markers
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > buf.length) break;
    const len = buf.readUInt16BE(offset + 2);
    if (len < 2 || offset + 2 + len > buf.length) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 9 <= buf.length) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { format: 'JPEG', mimeType: 'image/jpeg', ext: '.jpg', width, height };
    }
    offset += 2 + len;
  }
  return null;
}

function parseWebpDimensions(buf) {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { format: 'WEBP', mimeType: 'image/webp', ext: '.webp', width, height };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { format: 'WEBP', mimeType: 'image/webp', ext: '.webp', width, height };
  }
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { format: 'WEBP', mimeType: 'image/webp', ext: '.webp', width, height };
  }
  return null;
}

export function validateImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw new AppError(422, 'BAD_IMAGE', '유효한 이미지 파일이 아닙니다.');
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    throw new AppError(413, 'TOO_LARGE', '이미지 파일 크기는 8MB 이하여야 합니다.');
  }

  const info = parsePngDimensions(buf) || parseJpegDimensions(buf) || parseWebpDimensions(buf);
  if (!info || info.width <= 0 || info.height <= 0) {
    throw new AppError(422, 'BAD_IMAGE', '지원하지 않거나 손상된 이미지입니다. (JPEG, PNG, WEBP 지원)');
  }
  if (info.width * info.height > MAX_IMAGE_PIXELS) {
    throw new AppError(422, 'BAD_IMAGE', '이미지 해상도가 25MP 제한을 초과했습니다.');
  }
  return info;
}

export async function extractExifCapturedKst(buf) {
  try {
    const exif = await exifr.parse(buf, { pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate'] });
    const dt = exif?.DateTimeOriginal || exif?.CreateDate || null;
    if (dt instanceof Date && Number.isFinite(dt.getTime())) {
      return formatKstDateObj(dt);
    }
    if (typeof dt === 'string' && dt.trim()) {
      // Handle "YYYY:MM:DD HH:MM:SS"
      const m = dt.trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
      if (m) {
        return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`;
      }
      const parsed = Date.parse(dt);
      if (Number.isFinite(parsed)) {
        return formatKstDateObj(new Date(parsed));
      }
    }
    return null;
  } catch {
    return null;
  }
}
