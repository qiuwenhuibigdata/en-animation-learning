import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { getTodayDateString } from '../server/db/database.js';
import { ServerLogger, sanitizeLogText, sanitizeUrl } from '../server/logger.js';

describe('ServerLogger & HTTP error logging', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('writes info to server log only, warn/error to both logs, and redacts secrets', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-log-'));
    tempDirs.push(tmpDir);

    const logger = new ServerLogger(tmpDir, 14);
    const fixedDate = new Date(2026, 11, 21, 21, 30, 0, 123);
    const { serverLog, errorLog } = logger.getLogFilePaths(fixedDate);

    logger.write('INFO', 'Startup', 'Server boot ok', undefined, fixedDate);
    expect(fs.existsSync(serverLog)).toBe(true);
    expect(fs.existsSync(errorLog)).toBe(false);

    logger.write('WARN', 'Auth', 'Invalid token Bearer sk-secret123', 'access_token=abc123&text=hello', fixedDate);
    logger.write('ERROR', 'Sync', 'Failed request', new Error('boom with pin=886699'), fixedDate);

    const serverText = fs.readFileSync(serverLog, 'utf8');
    const errorText = fs.readFileSync(errorLog, 'utf8');

    expect(serverText).toContain('[INFO] [Startup] Server boot ok');
    expect(serverText).toContain('[WARN] [Auth]');
    expect(serverText).toContain('[ERROR] [Sync]');

    expect(errorText).not.toContain('[INFO] [Startup]');
    expect(errorText).toContain('Bearer [REDACTED]');
    expect(errorText).not.toContain('sk-secret123');
    expect(errorText).toContain('access_token=[REDACTED]&text=hello');
    expect(errorText).not.toContain('abc123');
    expect(errorText).toContain('pin=[REDACTED]');
    expect(errorText).not.toContain('886699');

    expect(sanitizeLogText('Authorization: Bearer xyz.123')).toBe('Authorization: Bearer [REDACTED]');
    expect(sanitizeUrl('/api/kid/tts?token=secret&text=hello')).toBe('/api/kid/tts?token=%5BREDACTED%5D&text=hello');
  });

  it('prunes log files older than retentionDays while keeping recent logs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-log-prune-'));
    tempDirs.push(tmpDir);

    const oldServer = path.join(tmpDir, 'server-2026-12-01.log');
    const oldError = path.join(tmpDir, 'error-2026-12-01.log');
    const recentServer = path.join(tmpDir, 'server-2026-12-19.log');
    const recentError = path.join(tmpDir, 'error-2026-12-19.log');

    fs.writeFileSync(oldServer, 'old\n', 'utf8');
    fs.writeFileSync(oldError, 'old\n', 'utf8');
    fs.writeFileSync(recentServer, 'recent\n', 'utf8');
    fs.writeFileSync(recentError, 'recent\n', 'utf8');

    const logger = new ServerLogger(tmpDir, 14);
    logger.pruneOldLogs(new Date(2026, 11, 21));

    expect(fs.existsSync(oldServer)).toBe(false);
    expect(fs.existsSync(oldError)).toBe(false);
    expect(fs.existsSync(recentServer)).toBe(true);
    expect(fs.existsSync(recentError)).toBe(true);
  });

  it('logs HTTP 4xx/5xx API responses and error messages into error log file', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidenglish-log-http-'));
    tempDirs.push(tmpDir);

    const ctx = createApp({
      dbPath: path.join(tmpDir, 'app.sqlite'),
      cacheDir: path.join(tmpDir, 'cache')
    });

    try {
      const res400 = await request(ctx.app).get('/api/kid/tts?text=');
      expect(res400.status).toBe(400);

      const res404 = await request(ctx.app).get('/api/kid/episodes/999999');
      expect(res404.status).toBe(404);

      const errorLog = path.join(tmpDir, 'logs', `error-${getTodayDateString()}.log`);
      expect(fs.existsSync(errorLog)).toBe(true);

      const content = fs.readFileSync(errorLog, 'utf8');
      expect(content).toContain('GET /api/kid/tts?text= -> 400');
      expect(content).toContain('缺少朗读文本');
      expect(content).toContain('GET /api/kid/episodes/999999 -> 404');
      expect(content).toContain('剧集不存在');
    } finally {
      ctx.cacheWorker.stop();
      ctx.db.close();
    }
  });
});
