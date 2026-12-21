import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import { AppDatabase } from './db/database.js';
import { ServerLogger } from './logger.js';
import { AiStudyPackService } from './media/aiStudyPackService.js';
import { MediaCacheWorker } from './media/cacheWorker.js';
import { EdgeTtsService } from './media/edgeTtsService.js';
import { MediaStreamProxy } from './media/streamProxy.js';
import { WhisperSubtitleService } from './media/whisperSubtitleService.js';
import { AuthManager } from './middleware/auth.js';
import { BaiduNetdiskProvider } from './providers/baiduNetdiskProvider.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createKidRoutes } from './routes/kidRoutes.js';
import { createMediaRoutes } from './routes/mediaRoutes.js';
import { createParentRoutes } from './routes/parentRoutes.js';
import { ImmersionPlanService } from './services/immersionPlanService.js';
import { LibrarySyncService } from './services/librarySyncService.js';
import { QuestService } from './services/questService.js';

export interface AppContext {
  app: Express;
  db: AppDatabase;
  logger: ServerLogger;
  baidu: BaiduNetdiskProvider;
  cacheWorker: MediaCacheWorker;
  syncService: LibrarySyncService;
  quests: QuestService;
  aiPacks: AiStudyPackService;
  immersionPlan: ImmersionPlanService;
  edgeTts: EdgeTtsService;
  auth: AuthManager;
}

export function createApp(options: { dbPath?: string; cacheDir?: string; logDir?: string } = {}): AppContext {
  const db = new AppDatabase(options.dbPath);
  const resolvedLogDir =
    options.logDir ??
    (db.dbPath === ':memory:'
      ? path.resolve(process.cwd(), 'data/logs')
      : path.join(path.dirname(db.dbPath), 'logs'));
  const logger = new ServerLogger(resolvedLogDir);
  const baidu = new BaiduNetdiskProvider(db);
  const cacheWorker = new MediaCacheWorker(db, baidu, options.cacheDir, logger);
  const syncService = new LibrarySyncService(db, baidu, cacheWorker);
  const quests = new QuestService(db, cacheWorker);
  const streamProxy = new MediaStreamProxy(db, baidu, cacheWorker);
  const whisper = new WhisperSubtitleService(db, cacheWorker);
  const aiPacks = new AiStudyPackService(db, whisper);
  const immersionPlan = new ImmersionPlanService(db, quests, cacheWorker);
  const edgeTts = new EdgeTtsService(db, cacheWorker.cacheDir);
  const auth = new AuthManager(db);

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(logger.createRequestLoggerMiddleware());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  app.use('/api/auth', createAuthRoutes(db, auth));
  app.use('/api/kid', auth.requireFamily, createKidRoutes(db, quests, cacheWorker, aiPacks, immersionPlan, edgeTts));
  app.use('/api/media', auth.requireFamily, createMediaRoutes(db, quests, streamProxy));
  app.use('/api/parent', auth.requireParent, createParentRoutes(db, quests, syncService, baidu, cacheWorker, whisper, aiPacks));
  app.use(logger.createErrorMiddleware());

  return { app, db, logger, baidu, cacheWorker, syncService, quests, aiPacks, immersionPlan, edgeTts, auth };
}
