import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { withTransaction } from '../db.js';
import { getTripOrThrow } from '../repositories/tripRepository.js';
import { AppError, assertCond } from '../utils/errors.js';
import { extractExifCapturedKst, MAX_IMAGE_BYTES, validateImageBuffer } from '../utils/image.js';
import { nowKst } from '../utils/time.js';
import { registerMaintenanceRoutes } from './maintenance.js';
import { registerStatsRoutes } from './stats.js';

function parsePositiveInt(value, fieldName) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(400, 'INVALID_ID', `${fieldName} 값이 올바르지 않습니다.`);
  }
  return n;
}

export function createRouter({ db, ocr, uploadDir = process.env.UPLOAD_DIR || 'uploads' }) {
  const router = express.Router();
  const absUploadDir = path.resolve(uploadDir);
  fs.mkdirSync(absUploadDir, { recursive: true });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES },
  });

  // Track latest sequence per (tripId:kind) so slow OCR from an earlier retake
  // never overwrites a newer upload's active status.
  const latestUploadSeq = new Map();

  function saveObjectFile(buffer, ext) {
    const objectKey = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    const fullPath = path.join(absUploadDir, objectKey);
    fs.writeFileSync(fullPath, buffer);
    return objectKey;
  }

  async function processTripPhotoUpload({ req, res, allowReplacement = false }) {
    const actor = req.actor;
    const tripId = parsePositiveInt(req.params.id, 'trip id');
    const kind = String(req.query.kind || '').trim();
    const allowedKinds = allowReplacement ? ['start', 'end'] : ['start', 'end', 'receipt'];
    assertCond(allowedKinds.includes(kind), 422, 'INVALID_KIND', `kind는 ${allowedKinds.join(', ')} 중 하나여야 합니다.`);
    assertCond(req.file && req.file.buffer, 422, 'FILE_REQUIRED', '이미지 파일(file)이 필요합니다.');

    // Validate image bytes & dimensions before touching DB
    const imgInfo = validateImageBuffer(req.file.buffer);
    const sha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

    // Check trip permissions and state
    const trip = getTripOrThrow(db, actor, tripId);
    if (allowReplacement) {
      assertCond(trip.review !== 'checked', 409, 'ALREADY_CHECKED', '관리자 확인 완료된 운행의 사진은 교체할 수 없습니다.');
    } else if (kind === 'start') {
      assertCond(trip.state === 'draft', 409, 'STATE', '출발 사진은 초안(draft) 상태에서만 등록할 수 있습니다.');
    } else if (kind === 'end') {
      assertCond(trip.state === 'running', 409, 'STATE', '도착 사진은 운행 중(running) 상태에서만 등록할 수 있습니다.');
    } else if (kind === 'receipt') {
      assertCond(trip.state === 'running' || (trip.state === 'done' && trip.review !== 'checked'), 409, 'STATE', '영수증은 운행 중이거나 미확인 상태에서만 첨부할 수 있습니다.');
    }

    // Extract EXIF captured time only for personal vehicles (corporate needs no capture time)
    const captured = trip.is_personal && kind !== 'receipt'
      ? await extractExifCapturedKst(req.file.buffer)
      : null;

    const uploaded = nowKst();
    const objectKey = saveObjectFile(req.file.buffer, imgInfo.ext);

    const seqKey = `${tripId}:${kind}`;
    const seq = (latestUploadSeq.get(seqKey) || 0) + 1;
    latestUploadSeq.set(seqKey, seq);

    // 1) Short DB transaction: persist photo metadata immediately (before external OCR call)
    const photoId = withTransaction(db, () => {
      const prevActive = db
        .prepare('SELECT id FROM trip_photos WHERE trip = ? AND kind = ? AND active = 1 ORDER BY id DESC LIMIT 1')
        .get(tripId, kind);

      const info = db
        .prepare(
          `INSERT INTO trip_photos
             (trip, kind, object_key, mime_type, file_size, original_name, sha, uploaded, captured, first_odo, confidence, reason, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 1)`
        )
        .run(
          tripId,
          kind,
          objectKey,
          imgInfo.mimeType,
          req.file.buffer.length,
          req.file.originalname || `photo${imgInfo.ext}`,
          sha,
          uploaded,
          captured,
          kind === 'receipt' ? 'ANALYZING' : 'ANALYZING'
        );

      const newId = Number(info.lastInsertRowid);

      if (prevActive) {
        db.prepare('UPDATE trip_photos SET active = 0, replaced_by = ? WHERE id = ?').run(newId, prevActive.id);
      }

      if (allowReplacement && prevActive) {
        db.prepare(
          `INSERT INTO audit_logs(trip, entity_type, entity_id, action, actor, prior, new, reason, ts)
           VALUES (?, 'trip_photo', ?, 'evidence_replacement', ?, ?, ?, ?, ?)`
        ).run(
          tripId,
          newId,
          actor.id,
          JSON.stringify({ photo_id: prevActive.id, kind }),
          JSON.stringify({ photo_id: newId, kind, captured }),
          typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : '증빙 사진 교체',
          uploaded
        );
      }

      return newId;
    });

    // 2) Run AI OCR OUTSIDE SQLite lock
    let ocrResult = null;
    if (kind === 'receipt') {
      ocrResult = await ocr.analyzeReceipt(req.file.buffer, imgInfo.mimeType, { tripId, photoId, kind });
    } else {
      ocrResult = await ocr.analyzeDashboard(req.file.buffer, imgInfo.mimeType, { tripId, photoId, kind });
    }

    const isStaleRetake = latestUploadSeq.get(seqKey) !== seq;
    const now = nowKst();

    // 3) Short DB transaction: record immutable OCR result for this specific photo_id
    // Even on retake race, this photo's own record is saved, while active=0 prevents overwriting the newer retake!
    const savedPhoto = withTransaction(db, () => {
      if (kind === 'receipt') {
        const reason = ocrResult.readable ? 'ATTACHED' : ocrResult.reason || 'ATTACHED';
        db.prepare('UPDATE trip_photos SET confidence = ?, reason = ? WHERE id = ?').run(
          ocrResult.confidence ?? null,
          reason,
          photoId
        );
        db.prepare(
          `INSERT INTO ocr_results
             (photo_id, trip_id, kind, provider, model, status, odometer, unit, readable, confidence, evidence, reason, raw_json, latency_ms, created_at)
           VALUES (?, ?, 'receipt', ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          photoId,
          tripId,
          ocrResult.provider || 'manual',
          ocrResult.model || 'none',
          ocrResult.readable ? 'ok' : 'unreadable',
          ocrResult.readable ? 1 : 0,
          ocrResult.confidence ?? 0,
          ocrResult.evidence || null,
          ocrResult.reason || null,
          JSON.stringify(ocrResult),
          ocrResult.latency_ms ?? 0,
          now
        );
      } else {
        const firstOdo = ocrResult.readable && ocrResult.odometer !== null ? ocrResult.odometer : null;
        const reason = firstOdo !== null ? null : (ocrResult.reason || 'MANUAL_REQUIRED');

        db.prepare(
          'UPDATE trip_photos SET first_odo = ?, confidence = ?, reason = ? WHERE id = ?'
        ).run(firstOdo, ocrResult.confidence ?? null, reason, photoId);

        db.prepare(
          `INSERT INTO ocr_results
             (photo_id, trip_id, kind, provider, model, status, odometer, unit, readable, confidence, evidence, reason, raw_json, latency_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          photoId,
          tripId,
          kind,
          ocrResult.provider || 'manual',
          ocrResult.model || 'none',
          firstOdo !== null ? 'ok' : 'unreadable',
          firstOdo,
          ocrResult.unit || 'km',
          firstOdo !== null ? 1 : 0,
          ocrResult.confidence ?? 0,
          ocrResult.evidence || null,
          reason,
          JSON.stringify(ocrResult),
          ocrResult.latency_ms ?? 0,
          now
        );
      }

      return db
        .prepare(
          `SELECT id, trip, kind, mime_type, file_size, original_name, sha, uploaded, captured,
                  first_odo, confidence, reason, active, replaced_by
           FROM trip_photos
           WHERE id = ?`
        )
        .get(photoId);
    });

    const LOW_CONFIDENCE_THRESHOLD = 0.8;
    const isLowConfidence =
      kind !== 'receipt' &&
      savedPhoto.first_odo !== null &&
      savedPhoto.confidence !== null &&
      Number(savedPhoto.confidence) < LOW_CONFIDENCE_THRESHOLD;
    const needsManualOrRetake = kind !== 'receipt' && (savedPhoto.first_odo === null || isLowConfidence);

    res.json({
      ...savedPhoto,
      captured_status: trip.is_personal ? (savedPhoto.captured ? 'verified' : '미확인') : null,
      status:
        kind === 'receipt'
          ? ocrResult.readable
            ? 'ok'
            : 'manual_required'
          : needsManualOrRetake
            ? '확인 필요'
            : 'ok',
      low_confidence: isLowConfidence,
      needs_manual_or_retake: needsManualOrRetake,
      confidence_threshold: LOW_CONFIDENCE_THRESHOLD,
      stale: isStaleRetake,
      url: `/api/photos/${savedPhoto.id}`,
      ocr: ocrResult,
      ...(kind === 'receipt'
        ? {
            receipt: {
              liters: ocrResult.liters ?? null,
              amount: ocrResult.amount ?? null,
              card: ocrResult.card ?? null,
              readable: Boolean(ocrResult.readable),
              partial: Boolean((ocrResult.liters == null) !== (ocrResult.amount == null)),
              reason: ocrResult.reason ?? null,
            },
          }
        : {}),
    });
  }

  // Core photo upload (S12, S16, S42, S53, S56)
  router.post('/trips/:id/photos', upload.single('file'), (req, res, next) => {
    processTripPhotoUpload({ req, res, allowReplacement: false }).catch(next);
  });

  // Personal vehicle evidence replacement (S19)
  router.post('/trips/:id/evidence-replacement', upload.single('file'), (req, res, next) => {
    processTripPhotoUpload({ req, res, allowReplacement: true }).catch(next);
  });

  // Original photo download/preview (S32, S34)
  router.get('/photos/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'photo id');
    const row = db
      .prepare('SELECT id, trip, object_key, mime_type FROM trip_photos WHERE id = ?')
      .get(id);
    assertCond(row, 404, 'NOT_FOUND', '사진을 찾을 수 없습니다.');

    // Enforce owner or admin authorization
    getTripOrThrow(db, req.actor, row.trip);

    const filePath = path.join(absUploadDir, row.object_key);
    assertCond(fs.existsSync(filePath), 404, 'FILE_MISSING', '저장된 사진 파일을 찾을 수 없습니다.');

    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(filePath).pipe(res);
  });

  // O-01: Standalone fuel receipt analysis (optional tripId query/body)
  router.post('/receipts/analyze', upload.single('file'), async (req, res, next) => {
    try {
      assertCond(req.file && req.file.buffer, 422, 'FILE_REQUIRED', '영수증 이미지 파일(file)이 필요합니다.');
      const imgInfo = validateImageBuffer(req.file.buffer);
      const result = await ocr.analyzeReceipt(req.file.buffer, imgInfo.mimeType, {
        actorId: req.actor.id,
      });

      // Automatically find the user's current running or most recent corporate trip for linking hint
      const suggestedTrip =
        db
          .prepare(
            `SELECT t.id, t.vehicle, t.start, t.state, v.plate, v.model
             FROM trips t
             JOIN vehicles v ON v.id = t.vehicle
             WHERE t.driver = ? AND v.owner IS NULL AND t.state IN ('running', 'done')
             ORDER BY (t.state = 'running') DESC, t.id DESC
             LIMIT 1`
          )
          .get(req.actor.id) || null;

      res.json({
        ...result,
        suggested_trip: suggestedTrip,
      });
    } catch (err) {
      next(err);
    }
  });

  // O-02: Maintenance tracking & alerts
  registerMaintenanceRoutes(router, { db });

  // O-03: Vehicle operations statistics
  registerStatsRoutes(router, { db });

  return router;
}
