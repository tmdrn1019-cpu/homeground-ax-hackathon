import crypto from 'node:crypto';

const EXIF_HEADER = Buffer.from([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // "Exif\0\0"
const TAG_DATE_TIME = 0x0132;
const TAG_EXIF_IFD_POINTER = 0x8769;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
const TAG_OFFSET_TIME = 0x9010;
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;
const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;

const EXIF_DATE_RE = /^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/;
const OFFSET_RE = /^(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function readUInt16(buf, offset, littleEndian) {
  if (offset < 0 || offset + 2 > buf.length) return null;
  return littleEndian ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset);
}

function readUInt32(buf, offset, littleEndian) {
  if (offset < 0 || offset + 4 > buf.length) return null;
  return littleEndian ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset);
}

function readAsciiValue(tiff, entryOffset, count, littleEndian) {
  if (count <= 0 || count > 256) return null;
  let dataOffset;
  if (count <= 4) {
    dataOffset = entryOffset + 8;
  } else {
    dataOffset = readUInt32(tiff, entryOffset + 8, littleEndian);
    if (dataOffset === null) return null;
  }
  if (dataOffset < 0 || dataOffset + count > tiff.length) return null;
  const raw = tiff.subarray(dataOffset, dataOffset + count).toString('ascii');
  const nulIndex = raw.indexOf('\0');
  const trimmed = (nulIndex === -1 ? raw : raw.slice(0, nulIndex)).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readIfdTags(tiff, ifdOffset, littleEndian, targetTags) {
  const result = new Map();
  if (ifdOffset === null || ifdOffset < 8 || ifdOffset + 2 > tiff.length) {
    return result;
  }
  const entryCount = readUInt16(tiff, ifdOffset, littleEndian);
  if (entryCount === null) return result;

  for (let i = 0; i < entryCount; i += 1) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > tiff.length) break;

    const tag = readUInt16(tiff, entryOffset, littleEndian);
    if (!targetTags.has(tag)) continue;

    const type = readUInt16(tiff, entryOffset + 2, littleEndian);
    const count = readUInt32(tiff, entryOffset + 4, littleEndian);
    if (type === null || count === null) continue;

    if (type === TYPE_ASCII) {
      const value = readAsciiValue(tiff, entryOffset, count, littleEndian);
      if (value !== null) result.set(tag, value);
    } else if (type === TYPE_LONG && count === 1) {
      const value = readUInt32(tiff, entryOffset + 8, littleEndian);
      if (value !== null) result.set(tag, value);
    } else if (type === TYPE_SHORT && count === 1) {
      const value = readUInt16(tiff, entryOffset + 8, littleEndian);
      if (value !== null) result.set(tag, value);
    }
  }
  return result;
}

function formatExifTimestamp(rawDate, rawOffset) {
  if (typeof rawDate !== 'string') return null;
  const match = EXIF_DATE_RE.exec(rawDate.trim());
  if (!match) return null;

  const [, yearStr, monthStr, dayStr, hourStr, minStr, secStr] = match;
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const min = Number(minStr);
  const sec = Number(secStr);

  if (year < 1900 || year > 2100) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  if (hour > 23 || min > 59 || sec > 59) return null;

  const check = new Date(Date.UTC(year, month - 1, day, hour, min, sec));
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() + 1 !== month
    || check.getUTCDate() !== day
  ) {
    return null;
  }

  const offset = typeof rawOffset === 'string' && OFFSET_RE.test(rawOffset.trim())
    ? rawOffset.trim()
    : '+09:00';

  return `${yearStr}-${monthStr}-${dayStr}T${hourStr}:${minStr}:${secStr}${offset}`;
}

function parseTiffExif(tiff) {
  if (tiff.length < 8) return null;

  let littleEndian;
  if (tiff[0] === 0x49 && tiff[1] === 0x49) {
    littleEndian = true; // 'II'
  } else if (tiff[0] === 0x4d && tiff[1] === 0x4d) {
    littleEndian = false; // 'MM'
  } else {
    return null;
  }

  if (readUInt16(tiff, 2, littleEndian) !== 42) return null;
  const ifd0Offset = readUInt32(tiff, 4, littleEndian);
  if (ifd0Offset === null) return null;

  const ifd0Tags = readIfdTags(
    tiff,
    ifd0Offset,
    littleEndian,
    new Set([TAG_DATE_TIME, TAG_EXIF_IFD_POINTER]),
  );

  const exifIfdOffset = ifd0Tags.get(TAG_EXIF_IFD_POINTER);
  const exifTags = typeof exifIfdOffset === 'number'
    ? readIfdTags(
      tiff,
      exifIfdOffset,
      littleEndian,
      new Set([TAG_DATE_TIME_ORIGINAL, TAG_OFFSET_TIME_ORIGINAL, TAG_OFFSET_TIME]),
    )
    : new Map();

  const dateTimeOriginal = exifTags.get(TAG_DATE_TIME_ORIGINAL);
  const dateTime = ifd0Tags.get(TAG_DATE_TIME);
  const offsetOriginal = exifTags.get(TAG_OFFSET_TIME_ORIGINAL);
  const offsetTime = exifTags.get(TAG_OFFSET_TIME);

  if (typeof dateTimeOriginal === 'string') {
    const formatted = formatExifTimestamp(dateTimeOriginal, offsetOriginal);
    if (formatted) return formatted;
  }

  if (typeof dateTime === 'string') {
    const formatted = formatExifTimestamp(dateTime, offsetOriginal ?? offsetTime);
    if (formatted) return formatted;
  }

  return null;
}

export function readExifTakenAt(buffer) {
  try {
    if (!buffer || !(buffer instanceof Uint8Array) || buffer.length < 4) {
      return null;
    }
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

    // JPEG SOI marker (0xFF 0xD8)
    if (buf[0] !== 0xff || buf[1] !== 0xd8) {
      return null;
    }

    let offset = 2;
    while (offset + 1 < buf.length) {
      if (buf[offset] !== 0xff) break;
      while (offset < buf.length && buf[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= buf.length) break;

      const marker = buf[offset];
      offset += 1;

      // EOI or Start of Scan: stop scanning metadata segments
      if (marker === 0xd9 || marker === 0xda) break;

      // Standalone markers without a length field
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }

      if (offset + 2 > buf.length) break;
      const segmentLength = buf.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buf.length) break;

      if (marker === 0xe1 && segmentLength >= 8) {
        const payloadStart = offset + 2;
        if (buf.subarray(payloadStart, payloadStart + 6).equals(EXIF_HEADER)) {
          const tiff = buf.subarray(payloadStart + 6, offset + segmentLength);
          const takenAt = parseTiffExif(tiff);
          if (takenAt) return takenAt;
        }
      }

      offset += segmentLength;
    }

    return null;
  } catch {
    return null;
  }
}
