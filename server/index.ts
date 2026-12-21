import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import { seedDemoMediaIfEmpty } from './media/demoSeeder.js';

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(nets)) {
    for (const info of entries ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

export async function startServer(isProd = process.env.NODE_ENV === 'production'): Promise<void> {
  const port = Number(process.env.PORT || 3210);
  const ctx = createApp();
  ctx.logger.attachProcessHandlers();

  // Seed sample demo videos on first run in local mode so iPad testing works out of the box
  if (ctx.db.getSetting('storage_mode', 'local') === 'local') {
    const localRoot = ctx.db.getSetting('local_media_root');
    try {
      const seeded = await seedDemoMediaIfEmpty(localRoot);
      if (seeded) {
        console.log(`[DemoSeeder] 已自动生成多分级与 MKV 双音轨演示动画到 ${localRoot}`);
      }
      const syncRes = await ctx.syncService.syncLibrary('local');
      ctx.quests.ensureDailyQuests(undefined, true);
      console.log(`[LibrarySync] 本地片库已就绪：${syncRes.seriesCount} 部系列，${syncRes.episodeCount} 集`);
    } catch (err) {
      console.warn('[Startup] 本地示例初始化跳过：', err instanceof Error ? err.message : err);
    }
  }

  // Periodic maintenance: refresh Baidu token proactively & pre-cache daily quests
  setInterval(() => {
    if (ctx.db.getSetting('storage_mode') === 'baidu' && ctx.baidu.isConnected()) {
      void ctx.baidu.ensureValidAccessToken().catch(() => undefined);
    }
    ctx.quests.ensureDailyQuests(undefined, true);
  }, 60 * 60 * 1000).unref();

  if (isProd) {
    const distClientDir = path.resolve(process.cwd(), 'dist/client');
    ctx.app.use(express.static(distClientDir));
    ctx.app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distClientDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Frontend build not found. Run `npm run build` first.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    ctx.app.use(vite.middlewares);
  }

  ctx.app.listen(port, '0.0.0.0', () => {
    ctx.logger.info('Startup', `KidEnglish Cinema started (${isProd ? 'Production' : 'Dev'}) on port ${port}`);
    console.log('\n=======================================================');
    console.log(`🎬 KidEnglish Cinema 已启动 (${isProd ? 'Production' : 'Dev'})`);
    console.log(`   本机访问: http://localhost:${port}`);
    for (const ip of getLanAddresses()) {
      console.log(`   iPad/手机局域网访问: http://${ip}:${port}`);
    }
    console.log(`   家长手机远程后台: http://localhost:${port}/parent  (默认PIN: ${process.env.INITIAL_PARENT_PIN || '886699'})`);
    console.log(`   错误日志目录: ${ctx.logger.logDir}`);
    console.log('=======================================================\n');
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('index.ts')) {
  void startServer(process.env.NODE_ENV === 'production');
}
