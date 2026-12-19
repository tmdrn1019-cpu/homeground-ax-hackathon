import { createRoutePreview } from './routePreview.js';
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { openDatabase, seedDemoData } from './db.js';
import { createRouter as createDomainRouter } from './domain/index.js';
import { locateTemplatePath } from './finance/excel.js';
import { createRouter as createFinanceRouter } from './finance/index.js';
import { createRouter as createMediaRouter } from './media/index.js';
import { createActorMiddleware } from './middleware/auth.js';
import { createOcrService } from './ocr.js';
import { createFuelPriceService } from './services/fuelPrices.js';
import { createProviders } from './services/providers.js';
import { errorHandler } from './utils/errors.js';
import { nowKst } from './utils/time.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseAllowedOrigins(raw) {
  if (!raw) return null;
  const list = String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : null;
}

export async function createApp(options = {}) {
  const isProd = options.isProd ?? (process.argv.includes('--prod') || process.env.NODE_ENV === 'production');
  const dbPath = options.dbPath ?? process.env.DB_PATH ?? path.join(ROOT_DIR, 'data', 'app.db');
  const uploadDir = options.uploadDir ?? process.env.UPLOAD_DIR ?? path.join(ROOT_DIR, 'uploads');
  const shouldSeed = options.seedDemo ?? (process.env.SEED_DEMO !== '0');

  const db = options.db || openDatabase(dbPath);
  if (shouldSeed) {
    seedDemoData(db);
  }

  const providers = options.providers || createProviders(db, { erpOptions: options.erpOptions });
  const ocr = options.ocr || createOcrService(options.ocrOptions || {});
  const fuelPrices = options.fuelPrices || createFuelPriceService(options.fuelPriceOptions || {});

  if (providers.erp?.enabled && options.syncErpOnStart !== false) {
    await providers.syncFromErp();
  }

  const app = express();
  app.disable('x-powered-by');

  const allowedOrigins = parseAllowedOrigins(options.allowedOrigins ?? process.env.ALLOWED_ORIGINS);
  if (allowedOrigins) {
    app.use(
      cors({
        origin(origin, cb) {
          if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
            return cb(null, true);
          }
          return cb(null, false);
        },
        credentials: true,
      })
    );
  } else {
    app.use(cors());
  }

  app.use(express.json({ limit: '2mb' }));

  const healthPayload = () => ({
    ok: true,
    status: 'ok',
    db: 'connected',
    ocr: ocr.getConfig(),
    providers: {
      org: providers.org.name,
      projects: providers.projects.name,
      expenseCategories: providers.expenseCategories?.name || 'local-default',
      erp: providers.getSyncState ? providers.getSyncState() : { enabled: false },
      fuelPrices: fuelPrices.getStatus(),
    },
    templates: {
      corporate: Boolean(locateTemplatePath('corporate', options.templatesDir)),
      personal: Boolean(locateTemplatePath('personal', options.templatesDir)),
      syntheticFallback: process.env.ALLOW_SYNTHETIC_TEMPLATE !== 'false',
    },
    time: nowKst(),
  });

  app.get('/health', (_req, res) => res.json(healthPayload()));
  app.get('/api/health', (_req, res) => res.json(healthPayload()));

  // Mount /api with actor middleware and domain/media/finance routers
  const apiRouter = express.Router();
  apiRouter.use(createActorMiddleware(db));
  apiRouter.use(createRoutePreview());
  apiRouter.use(createDomainRouter({ db, providers }));
  apiRouter.use(createMediaRouter({ db, ocr, uploadDir }));
  apiRouter.use(createFinanceRouter({ db, templatesDir: options.templatesDir, fuelPrices, llmConfig: options.ocrOptions }));

  apiRouter.use((_req, res) => {
    res.status(404).json({
      detail: 'NOT_FOUND',
      code: 'NOT_FOUND',
      message: '요청한 API 경로를 찾을 수 없습니다.',
    });
  });

  app.use('/api', apiRouter);
  app.use(errorHandler);

  let vite = null;
  if (!options.disableFrontend) {
    if (!isProd) {
      const { createServer: createViteServer } = await import('vite');
      vite = await createViteServer({
        configFile: path.join(ROOT_DIR, 'vite.config.js'),
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.join(ROOT_DIR, 'dist');
      if (fs.existsSync(distDir)) {
        app.use(express.static(distDir));
        app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
          res.sendFile(path.join(distDir, 'index.html'));
        });
      }
    }
  }

  async function close() {
    if (vite) {
      await vite.close();
    }
    if (!options.db) {
      db.close();
    }
  }

  return { app, db, ocr, providers, close };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const demo = process.argv.includes('--company-demo');
  const port = demo ? 3001 : Number(process.env.PORT || 3000);
  const host = demo ? '127.0.0.1' : process.env.HOST || '0.0.0.0';
  const demoOptions = demo ? {
    allowedOrigins: 'http://localhost:3001,http://127.0.0.1:3001',
    ocrOptions: {
      provider: 'local', companyDemo: true, apiKey: process.env.LLM_KEY?.trim() || '',
      localModel: 'qwen3.5:27b', localBaseUrl: 'http://192.168.51.238/llm/v1',
    },
  } : {};
  if (demo && !demoOptions.ocrOptions.apiKey) console.warn('[Demo] LLM_KEY missing: manual entry only.');

  createApp(demoOptions)
    .then(({ app, close }) => {
      const server = app.listen(port, host, () => {
        console.log(`[Drive Server] listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
        console.log(`[Drive Server] Web: http://localhost:${port} | Mobile: http://localhost:${port}/m | Health: http://localhost:${port}/health`);
      });

      const shutdown = async () => {
        server.close(async () => {
          await close();
          process.exit(0);
        });
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[Drive Server] Startup failed:', err);
      process.exit(1);
    });
}
