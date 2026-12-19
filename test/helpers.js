import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createApp } from '../server/index.js';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Create a minimal valid PNG buffer with distinct pixel colors so SHA-256 differs by seed.
 */
export function makeTestPng(seed = 1, width = 8, height = 8) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rawRows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      row[1 + x * 3] = (seed * 37 + x * 13) & 0xff;
      row[1 + x * 3 + 1] = (seed * 59 + y * 17) & 0xff;
      row[1 + x * 3 + 2] = (seed * 83 + x + y) & 0xff;
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

/**
 * Create a minimal valid JPEG containing an EXIF APP1 segment with DateTimeOriginal.
 */
export function makeTestJpegWithExif(dateStr = '2026:12:19 09:00:00') {
  const strBytes = Buffer.from(`${dateStr}\0`, 'ascii'); // 20 bytes
  // Little-endian TIFF header + IFD0 (1 entry: ExifIFDPointer) + ExifIFD (1 entry: DateTimeOriginal 0x9003)
  const tiff = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4 + strBytes.length);
  let p = 0;
  tiff.write('II', p, 'ascii'); p += 2;
  tiff.writeUInt16LE(42, p); p += 2;
  tiff.writeUInt32LE(8, p); p += 4; // offset to IFD0

  // IFD0 at offset 8
  tiff.writeUInt16LE(1, p); p += 2; // 1 entry
  tiff.writeUInt16LE(0x8769, p); p += 2; // ExifIFDPointer
  tiff.writeUInt16LE(4, p); p += 2; // LONG
  tiff.writeUInt32LE(1, p); p += 4; // count
  const exifIfdOffset = 8 + 2 + 12 + 4; // 26
  tiff.writeUInt32LE(exifIfdOffset, p); p += 4;
  tiff.writeUInt32LE(0, p); p += 4; // next IFD

  // ExifIFD at offset 26
  tiff.writeUInt16LE(1, p); p += 2; // 1 entry
  tiff.writeUInt16LE(0x9003, p); p += 2; // DateTimeOriginal
  tiff.writeUInt16LE(2, p); p += 2; // ASCII
  tiff.writeUInt32LE(strBytes.length, p); p += 4;
  const valOffset = exifIfdOffset + 2 + 12 + 4; // 44
  tiff.writeUInt32LE(valOffset, p); p += 4;
  tiff.writeUInt32LE(0, p); p += 4;

  strBytes.copy(tiff, valOffset);

  const exifPayload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifPayload.length + 2, 0);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload]);

  // Minimal SOF0 (16x16, 3 components) + EOI
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x10, 0x03,
    0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
  ]);

  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof0, Buffer.from([0xff, 0xd9])]);
}

export async function startTestServer(options = {}) {
  const tmpDir = options.tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ax-drive-test-'));
  const dbPath = options.dbPath || path.join(tmpDir, 'test.db');
  const uploadDir = options.uploadDir || path.join(tmpDir, 'uploads');

  const ctx = await createApp({
    dbPath,
    uploadDir,
    disableFrontend: true,
    seedDemo: options.seedDemo ?? true,
    ocrOptions: options.ocrOptions || { provider: 'manual' },
    erpOptions: options.erpOptions || { enabled: false },
    templatesDir: options.templatesDir,
  });

  const server = await new Promise((resolve) => {
    const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(apiPath, { method = 'GET', user = 1, body, headers = {} } = {}) {
    const reqHeaders = { ...headers };
    if (user !== null && user !== undefined) {
      reqHeaders['X-Demo-User'] = String(user);
    }
    let payload;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      reqHeaders['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const res = await fetch(`${baseUrl}${apiPath.startsWith('/api') || apiPath === '/health' ? apiPath : `/api${apiPath}`}`, {
      method,
      headers: reqHeaders,
      body: payload,
    });

    const contentType = res.headers.get('content-type') || '';
    let data;
    if (contentType.includes('application/json')) {
      data = await res.json();
    } else {
      data = Buffer.from(await res.arrayBuffer());
    }
    return { status: res.status, headers: res.headers, data };
  }

  async function uploadPhoto(tripId, kind, buffer, { user = 1, filename = 'dash.png', mime = 'image/png', pathSuffix = 'photos' } = {}) {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mime }), filename);
    return req(`/api/trips/${tripId}/${pathSuffix}?kind=${kind}`, {
      method: 'POST',
      user,
      body: form,
    });
  }

  async function stop({ cleanup = true } = {}) {
    await new Promise((resolve) => server.close(resolve));
    await ctx.close();
    if (cleanup && !options.tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  return { baseUrl, tmpDir, dbPath, uploadDir, req, uploadPhoto, stop, db: ctx.db };
}
