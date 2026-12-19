import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { parseOdometerResponse, readOdometer } from '../server/ocr.js';
import { readExifTakenAt, sha256 } from '../server/photo.js';
import ocrRouter from '../server/routes/ocr.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadsDir = path.resolve(rootDir, 'uploads');

function writeU16(buf, offset, val, le) {
  if (le) buf.writeUInt16LE(val, offset);
  else buf.writeUInt16BE(val, offset);
}

function writeU32(buf, offset, val, le) {
  if (le) buf.writeUInt32LE(val, offset);
  else buf.writeUInt32BE(val, offset);
}

function buildExifJpeg({
  littleEndian = true,
  dateTime = null,
  dateTimeOriginal = null,
  offsetTimeOriginal = null,
  prependApp0 = false,
} = {}) {
  const exifTags = [];
  if (dateTimeOriginal) exifTags.push({ tag: 0x9003, value: `${dateTimeOriginal}\0` });
  if (offsetTimeOriginal) exifTags.push({ tag: 0x9011, value: `${offsetTimeOriginal}\0` });

  const ifd0Tags = [];
  if (dateTime) ifd0Tags.push({ tag: 0x0132, type: 2, value: `${dateTime}\0` });
  if (exifTags.length > 0) ifd0Tags.push({ tag: 0x8769, type: 4, isExifPtr: true });

  const ifd0Offset = 8;
  const ifd0Size = 2 + ifd0Tags.length * 12 + 4;
  const exifIfdOffset = ifd0Offset + ifd0Size;
  const exifIfdSize = exifTags.length > 0 ? 2 + exifTags.length * 12 + 4 : 0;
  let dataCursor = exifIfdOffset + exifIfdSize;

  const dataChunks = [];
  const allocAscii = (str) => {
    const bytes = Buffer.from(str, 'ascii');
    const offset = dataCursor;
    dataChunks.push(bytes);
    dataCursor += bytes.length;
    return { offset, count: bytes.length };
  };

  const tiffHead = Buffer.alloc(exifIfdOffset + exifIfdSize);
  tiffHead.write(littleEndian ? 'II' : 'MM', 0, 'ascii');
  writeU16(tiffHead, 2, 42, littleEndian);
  writeU32(tiffHead, 4, ifd0Offset, littleEndian);

  // Write IFD0
  writeU16(tiffHead, ifd0Offset, ifd0Tags.length, littleEndian);
  ifd0Tags.forEach((entry, idx) => {
    const pos = ifd0Offset + 2 + idx * 12;
    writeU16(tiffHead, pos, entry.tag, littleEndian);
    writeU16(tiffHead, pos + 2, entry.type, littleEndian);
    if (entry.isExifPtr) {
      writeU32(tiffHead, pos + 4, 1, littleEndian);
      writeU32(tiffHead, pos + 8, exifIfdOffset, littleEndian);
    } else {
      const { offset, count } = allocAscii(entry.value);
      writeU32(tiffHead, pos + 4, count, littleEndian);
      writeU32(tiffHead, pos + 8, offset, littleEndian);
    }
  });
  writeU32(tiffHead, ifd0Offset + 2 + ifd0Tags.length * 12, 0, littleEndian);

  // Write Exif SubIFD
  if (exifTags.length > 0) {
    writeU16(tiffHead, exifIfdOffset, exifTags.length, littleEndian);
    exifTags.forEach((entry, idx) => {
      const pos = exifIfdOffset + 2 + idx * 12;
      const { offset, count } = allocAscii(entry.value);
      writeU16(tiffHead, pos, entry.tag, littleEndian);
      writeU16(tiffHead, pos + 2, 2, littleEndian); // ASCII
      writeU32(tiffHead, pos + 4, count, littleEndian);
      writeU32(tiffHead, pos + 8, offset, littleEndian);
    });
    writeU32(tiffHead, exifIfdOffset + 2 + exifTags.length * 12, 0, littleEndian);
  }

  const tiff = Buffer.concat([tiffHead, ...dataChunks]);
  const exifHeader = Buffer.from([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  const app1Payload = Buffer.concat([exifHeader, tiff]);
  const app1Header = Buffer.alloc(4);
  app1Header[0] = 0xff;
  app1Header[1] = 0xe1;
  app1Header.writeUInt16BE(app1Payload.length + 2, 2);

  const parts = [Buffer.from([0xff, 0xd8])];
  if (prependApp0) {
    // Minimal JFIF APP0 segment
    parts.push(Buffer.from([
      0xff, 0xe0, 0x00, 0x10,
      0x4a, 0x46, 0x49, 0x46, 0x00,
      0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    ]));
  }
  parts.push(app1Header, app1Payload, Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

// Minimal 1x1 PNG buffer (no EXIF)
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

describe('readOdometer & response parsing', () => {
  it('returns null when GEMINI_API_KEY is unset', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const result = await readOdometer(TINY_PNG, 'image/png');
      assert.equal(result, null);
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('validates parsed odometer JSON responses', () => {
    assert.deepEqual(
      parseOdometerResponse('{"odometer_km":25086,"confidence":0.93}'),
      { km: 25086, confidence: 0.93 },
    );
    assert.equal(parseOdometerResponse('{"odometer_km":null,"confidence":0.1}'), null);
    assert.equal(parseOdometerResponse('{"odometer_km":0,"confidence":0.9}'), null);
    assert.equal(parseOdometerResponse('{"odometer_km":-100,"confidence":0.9}'), null);
    assert.equal(parseOdometerResponse('{"odometer_km":2000000,"confidence":0.9}'), null);
    assert.equal(parseOdometerResponse('{"odometer_km":123.4,"confidence":0.9}'), null);
    assert.equal(parseOdometerResponse('not-json'), null);
  });
});

describe('photo metadata (sha256 & readExifTakenAt)', () => {
  it('computes hex sha256 digest', () => {
    const sample = Buffer.from('homeground-ax-test');
    const expected = crypto.createHash('sha256').update(sample).digest('hex');
    assert.equal(sha256(sample), expected);
  });

  it('reads DateTimeOriginal and OffsetTimeOriginal from little-endian (II) EXIF JPEG', () => {
    const jpeg = buildExifJpeg({
      littleEndian: true,
      dateTimeOriginal: '2026:12:19 09:12:30',
      offsetTimeOriginal: '+02:00',
    });
    assert.equal(readExifTakenAt(jpeg), '2026-12-19T09:12:30+02:00');
  });

  it('reads DateTimeOriginal from big-endian (MM) EXIF JPEG and defaults offset to +09:00', () => {
    const jpeg = buildExifJpeg({
      littleEndian: false,
      dateTimeOriginal: '2026:12:19 14:05:09',
    });
    assert.equal(readExifTakenAt(jpeg), '2026-12-19T14:05:09+09:00');
  });

  it('falls back to IFD0 DateTime and scans past APP0 segment', () => {
    const jpeg = buildExifJpeg({
      littleEndian: true,
      dateTime: '2026:12:10 07:24:25',
      prependApp0: true,
    });
    assert.equal(readExifTakenAt(jpeg), '2026-12-10T07:24:25+09:00');
  });

  it('returns null for JPEG without EXIF, PNG, and corrupted buffers', () => {
    const plainJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    assert.equal(readExifTakenAt(plainJpeg), null);
    assert.equal(readExifTakenAt(TINY_PNG), null);
    assert.equal(readExifTakenAt(Buffer.alloc(0)), null);
    assert.equal(readExifTakenAt(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x45, 0x78])), null);
    assert.equal(readExifTakenAt(null), null);

    const zeroDateJpeg = buildExifJpeg({
      littleEndian: true,
      dateTimeOriginal: '0000:00:00 00:00:00',
    });
    assert.equal(readExifTakenAt(zeroDateJpeg), null);
  });
});

describe('POST /api/ocr/odometer route', () => {
  let server;
  let baseUrl;
  let prevKey;
  const createdFiles = [];

  before(async () => {
    prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const app = express();
    app.use('/api/ocr', ocrRouter);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const filePath of createdFiles) {
      fs.rmSync(filePath, { force: true });
    }
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  });

  it('saves uploaded JPEG with EXIF and returns 200 with 확인 필요 when AI fails/no key', async () => {
    const jpeg = buildExifJpeg({
      littleEndian: true,
      dateTimeOriginal: '2026:12:19 10:20:30',
      offsetTimeOriginal: '+09:00',
    });
    const expectedHash = sha256(jpeg);
    const expectedFilename = `${expectedHash.slice(0, 16)}.jpg`;
    const savedPath = path.join(uploadsDir, expectedFilename);
    createdFiles.push(savedPath);

    const form = new FormData();
    form.append('photo', new Blob([jpeg], { type: 'image/jpeg' }), 'dash.jpg');

    const res = await fetch(`${baseUrl}/api/ocr/odometer`, {
      method: 'POST',
      body: form,
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.photo_path, `/uploads/${expectedFilename}`);
    assert.equal(body.photo_hash, expectedHash);
    assert.equal(body.photo_taken_at, '2026-12-19T10:20:30+09:00');
    assert.ok(typeof body.uploaded_at === 'string' && !Number.isNaN(Date.parse(body.uploaded_at)));
    assert.equal(body.ai_km, null);
    assert.equal(body.ai_confidence, null);
    assert.equal(body.odo_status, '확인 필요');
    assert.ok(typeof body.elapsed_ms === 'number' && body.elapsed_ms >= 0);

    assert.ok(fs.existsSync(savedPath), 'uploaded file should exist on disk');
    assert.deepEqual(fs.readFileSync(savedPath), jpeg);
  });

  it('returns photo_taken_at: null for PNG uploads', async () => {
    const expectedHash = sha256(TINY_PNG);
    const expectedFilename = `${expectedHash.slice(0, 16)}.png`;
    const savedPath = path.join(uploadsDir, expectedFilename);
    createdFiles.push(savedPath);

    const form = new FormData();
    form.append('photo', new Blob([TINY_PNG], { type: 'image/png' }), 'dash.png');

    const res = await fetch(`${baseUrl}/api/ocr/odometer`, {
      method: 'POST',
      body: form,
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.photo_path, `/uploads/${expectedFilename}`);
    assert.equal(body.photo_taken_at, null);
    assert.equal(body.ai_km, null);
    assert.equal(body.odo_status, '확인 필요');
    assert.ok(fs.existsSync(savedPath));
  });

  it('returns 400 when photo is missing', async () => {
    const form = new FormData();
    const res = await fetch(`${baseUrl}/api/ocr/odometer`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(typeof body.error === 'string' && body.error.length > 0);
  });

  it('returns 400 when uploaded file is not an image', async () => {
    const form = new FormData();
    form.append('photo', new Blob(['hello'], { type: 'text/plain' }), 'note.txt');
    const res = await fetch(`${baseUrl}/api/ocr/odometer`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'JPG, PNG, WEBP, HEIC 사진만 올릴 수 있습니다.');
  });

  it('rejects SVG upload with 400 to prevent stored XSS', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const form = new FormData();
    form.append('photo', new Blob([svg], { type: 'image/svg+xml' }), 'xss.svg');
    const res = await fetch(`${baseUrl}/api/ocr/odometer`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'JPG, PNG, WEBP, HEIC 사진만 올릴 수 있습니다.');
  });

  it('uses original photo for hash, EXIF, and saved file even when ai_image is provided', async () => {
    const originalJpeg = buildExifJpeg({
      littleEndian: false,
      dateTimeOriginal: '2026:12:19 11:22:33',
      offsetTimeOriginal: '+09:00',
    });
    const expectedHash = sha256(originalJpeg);
    const expectedFilename = `${expectedHash.slice(0, 16)}.jpg`;
    const savedPath = path.join(uploadsDir, expectedFilename);
    createdFiles.push(savedPath);

    const form = new FormData();
    form.append('photo', new Blob([originalJpeg], { type: 'image/jpeg' }), 'original.jpg');
    form.append('ai_image', new Blob([TINY_PNG], { type: 'image/png' }), 'resized.png');

    const res = await fetch(`${baseUrl}/api/ocr/odometer`, {
      method: 'POST',
      body: form,
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.photo_path, `/uploads/${expectedFilename}`);
    assert.equal(body.photo_hash, expectedHash);
    assert.notEqual(body.photo_hash, sha256(TINY_PNG));
    assert.equal(body.photo_taken_at, '2026-12-19T11:22:33+09:00');
    assert.equal(body.ai_km, null);
    assert.equal(body.odo_status, '확인 필요');
    assert.ok(fs.existsSync(savedPath));
    assert.deepEqual(fs.readFileSync(savedPath), originalJpeg);
  });

  it('rejects disallowed ai_image MIME type with 400', async () => {
    const form = new FormData();
    form.append('photo', new Blob([TINY_PNG], { type: 'image/png' }), 'orig.png');
    form.append('ai_image', new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'bad.svg');

    const res = await fetch(`${baseUrl}/api/ocr/odometer`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'JPG, PNG, WEBP, HEIC 사진만 올릴 수 있습니다.');
  });
});
