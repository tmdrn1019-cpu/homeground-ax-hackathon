import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import multer from 'multer';
import { readOdometer } from '../ocr.js';
import { readExifTakenAt, sha256 } from '../photo.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..', '..');
const uploadsDir = path.resolve(rootDir, 'uploads');

const MAX_FILE_SIZE = 15 * 1024 * 1024;
const CONFIDENCE_THRESHOLD = 0.7;

const ALLOWED_MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function normalizeMime(mimeType) {
  return (mimeType || '').toLowerCase().split(';')[0].trim();
}

function getExtension(mimeType) {
  return ALLOWED_MIME_EXT[normalizeMime(mimeType)];
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter(_req, file, cb) {
    if (getExtension(file.mimetype)) {
      cb(null, true);
    } else {
      const err = new Error('JPG, PNG, WEBP, HEIC 사진만 올릴 수 있습니다.');
      err.status = 400;
      cb(err);
    }
  },
});

const uploadFields = upload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'ai_image', maxCount: 1 },
]);

function uploadPhotoMiddleware(req, res, next) {
  uploadFields(req, res, (err) => {
    if (!err) return next();
    if (err.name === 'MulterError') {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? '사진 파일 크기는 15MB 이하만 업로드할 수 있습니다.'
        : '업로드 요청이 올바르지 않습니다.';
      return res.status(400).json({ error: message });
    }
    return res.status(err.status || 400).json({
      error: err.message || '업로드 요청이 올바르지 않습니다.',
    });
  });
}

const router = Router();

router.post('/odometer', uploadPhotoMiddleware, async (req, res, next) => {
  try {
    const photoFile = req.files?.photo?.[0];
    if (!photoFile || !photoFile.buffer || photoFile.buffer.length === 0) {
      return res.status(400).json({ error: '사진 파일을 첨부해 주세요.' });
    }

    const aiImageFile = req.files?.ai_image?.[0];
    const startedAt = Date.now();
    const uploadedAt = new Date().toISOString();
    const { buffer, mimetype } = photoFile;

    // 1. 해시·EXIF 계산 (항상 원본 photo 기준)
    const photoHash = sha256(buffer);
    const photoTakenAt = readExifTakenAt(buffer);

    // 2. 원본 파일 저장 (같은 사진이면 같은 파일)
    const ext = getExtension(mimetype);
    const filename = `${photoHash.slice(0, 16)}.${ext}`;
    const filePath = path.join(uploadsDir, filename);

    await fs.promises.mkdir(uploadsDir, { recursive: true });
    try {
      await fs.promises.writeFile(filePath, buffer, { flag: 'wx' });
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }

    // 3. 계기판 ODO 인식 (ai_image 축소본이 있으면 우선 사용, 없으면 원본)
    const ocrTarget = aiImageFile && aiImageFile.buffer?.length > 0 ? aiImageFile : photoFile;
    const ocr = await readOdometer(ocrTarget.buffer, ocrTarget.mimetype);
    const elapsedMs = Date.now() - startedAt;

    const aiKm = ocr ? ocr.km : null;
    const aiConfidence = ocr ? ocr.confidence : null;
    const odoStatus = !ocr || ocr.confidence < CONFIDENCE_THRESHOLD
      ? '확인 필요'
      : '미확인';

    return res.status(200).json({
      photo_path: `/uploads/${filename}`,
      photo_hash: photoHash,
      photo_taken_at: photoTakenAt,
      uploaded_at: uploadedAt,
      ai_km: aiKm,
      ai_confidence: aiConfidence,
      odo_status: odoStatus,
      elapsed_ms: elapsedMs,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
