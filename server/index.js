import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import healthRouter from './routes/health.js';
import ocrRouter from './routes/ocr.js';
import lookupRouter from './routes/lookup.js';
import vehiclesRouter from './routes/vehicles.js';
import tripsRouter from './routes/trips.js';
import reservationsRouter from './routes/reservations.js';
import adminRouter from './routes/admin.js';
import employeeRouter from './routes/employee.js';
import exportRouter from './routes/export.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');

try {
  process.loadEnvFile(path.resolve(rootDir, '.env'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}

const uploadsDir = path.resolve(rootDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

export const app = express();

app.use(express.json());
app.use('/uploads', express.static(uploadsDir));

// API 라우터 연결
app.use('/api/health', healthRouter);
app.use('/api/ocr', ocrRouter);
app.use('/api', lookupRouter);
app.use('/api/vehicles', vehiclesRouter);
app.use('/api/trips', tripsRouter);
app.use('/api/reservations', reservationsRouter);
app.use('/api/admin', adminRouter);
app.use('/api/employee', employeeRouter);
app.use('/api/export', exportRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: '요청한 API를 찾을 수 없습니다.' });
});

function errorHandler(err, _req, res, _next) {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: '요청 본문 형식이 올바르지 않습니다.' });
  }
  if (err?.name === 'MulterError') {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? '사진 파일이 너무 큽니다.' : '업로드 요청이 올바르지 않습니다.' });
  }
  const status = err?.status || err?.statusCode || 500;
  const message = status >= 500
    ? '서버 오류가 발생했습니다.'
    : (err?.message || '요청을 처리할 수 없습니다.');
  if (status >= 500) {
    console.error(err);
  }
  return res.status(status).json({ error: message });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMain) {
  const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;

  if (isProd) {
    const distDir = path.resolve(rootDir, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path === '/api' || req.path.startsWith('/uploads/')) {
        return next();
      }
      return res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      root: path.resolve(rootDir, 'web'),
      configFile: path.resolve(rootDir, 'vite.config.js'),
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.use(async (req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path === '/api' || req.path.startsWith('/uploads/')) {
        return next();
      }
      try {
        const htmlPath = path.resolve(rootDir, 'web', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (err) {
        vite.ssrFixStacktrace(err);
        next(err);
      }
    });
  }

  app.use(errorHandler);

  app.listen(port, '0.0.0.0', () => {
    const mode = isProd ? 'prod' : 'dev';
    console.log(`Server listening on http://0.0.0.0:${port} (${mode})`);
  });
} else {
  app.use(errorHandler);
}
