import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getLastOcrError, readOdometer } from '../server/ocr.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');

try {
  process.loadEnvFile(path.resolve(rootDir, '.env'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}

const IMAGE_EXT_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

async function main() {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.log('GEMINI_API_KEY가 설정되어 있지 않아 평가를 건너뜁니다.');
    return;
  }

  const targetArg = process.argv[2] || '개발용';
  const targetDir = path.resolve(process.cwd(), targetArg);

  if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
    console.error(`폴더를 찾을 수 없습니다: ${targetDir}`);
    process.exitCode = 1;
    return;
  }

  const files = fs
    .readdirSync(targetDir)
    .filter((name) => {
      const ext = path.extname(name).toLowerCase();
      return Object.hasOwn(IMAGE_EXT_MIME, ext);
    })
    .sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));

  if (files.length === 0) {
    console.log(`평가할 jpg/png 사진이 없습니다: ${targetDir}`);
    return;
  }

  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
  console.log(`모델: ${model} | 대상: ${targetArg} (${files.length}장)`);
  console.log('파일명 | km | confidence | ms');
  console.log('--- | --- | --- | ---');

  let successCount = 0;
  let totalMs = 0;
  let maxMs = 0;
  const errors = [];

  for (const filename of files) {
    const filePath = path.join(targetDir, filename);
    const ext = path.extname(filename).toLowerCase();
    const mimeType = IMAGE_EXT_MIME[ext];
    const buffer = fs.readFileSync(filePath);

    const startedAt = Date.now();
    const result = await readOdometer(buffer, mimeType);
    const ms = Date.now() - startedAt;

    totalMs += ms;
    if (ms > maxMs) maxMs = ms;

    if (result) {
      successCount += 1;
      console.log(`${filename} | ${result.km} | ${result.confidence.toFixed(2)} | ${ms}`);
    } else {
      const errMsg = getLastOcrError();
      if (errMsg) errors.push(`${filename}: ${errMsg}`);
      console.log(`${filename} | null | null | ${ms}`);
    }
  }

  const avgMs = Math.round(totalMs / files.length);
  console.log('');
  console.log(`성공: ${successCount}/${files.length} | 평균: ${avgMs}ms | 최대: ${maxMs}ms`);

  if (errors.length > 0) {
    console.log('');
    console.log('오류 목록:');
    for (const msg of errors) {
      console.log(`- ${msg}`);
    }
  }
}

main();
