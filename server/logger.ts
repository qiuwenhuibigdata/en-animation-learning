import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { getTodayDateString } from './db/database.js';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'code',
  'key',
  'api_key',
  'secret',
  'secret_key',
  'password',
  'pin'
]);

export function formatLocalTimestamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}.${ms}`;
}

export function sanitizeLogText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(access_token|refresh_token|api_key|secret_key|secret|password|pin|token)=([^&\s"']+)/gi,
      '$1=[REDACTED]'
    );
}

export function sanitizeUrl(originalUrl: string): string {
  const qIndex = originalUrl.indexOf('?');
  if (qIndex === -1) return originalUrl;

  const basePath = originalUrl.slice(0, qIndex);
  const rawQuery = originalUrl.slice(qIndex + 1);
  const params = new URLSearchParams(rawQuery);
  const sanitizedParts: string[] = [];

  for (const [k, v] of params.entries()) {
    const safeValue = SENSITIVE_QUERY_KEYS.has(k.toLowerCase()) ? '[REDACTED]' : v;
    sanitizedParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(safeValue)}`);
  }

  return sanitizedParts.length > 0 ? `${basePath}?${sanitizedParts.join('&')}` : basePath;
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export class ServerLogger {
  public readonly logDir: string;
  private readonly retentionDays: number;
  private processHooksAttached = false;

  constructor(logDir: string, retentionDays = 14) {
    this.logDir = path.resolve(logDir);
    this.retentionDays = retentionDays;
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
    } catch {
      // ignore directory creation failures so startup isn't blocked
    }
    this.pruneOldLogs();
  }

  public getLogFilePaths(date = new Date()): { serverLog: string; errorLog: string } {
    const day = getTodayDateString(date);
    return {
      serverLog: path.join(this.logDir, `server-${day}.log`),
      errorLog: path.join(this.logDir, `error-${day}.log`)
    };
  }

  public write(level: LogLevel, scope: string, message: string, detail?: unknown, date = new Date()): void {
    let line = `[${formatLocalTimestamp(date)}] [${level}] [${scope}] ${sanitizeLogText(message)}`;

    if (detail !== undefined && detail !== null) {
      if (detail instanceof Error) {
        line += `\n  ${sanitizeLogText(detail.stack || detail.message)}`;
      } else {
        const text = typeof detail === 'string' ? detail : safeJsonStringify(detail);
        const cleaned = sanitizeLogText(text).slice(0, 800);
        if (cleaned) {
          line += ` | ${cleaned}`;
        }
      }
    }

    const { serverLog, errorLog } = this.getLogFilePaths(date);
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
      fs.appendFileSync(serverLog, `${line}\n`, 'utf8');
      if (level === 'WARN' || level === 'ERROR') {
        fs.appendFileSync(errorLog, `${line}\n`, 'utf8');
      }
    } catch {
      // never throw from logging
    }
  }

  public info(scope: string, message: string, detail?: unknown): void {
    this.write('INFO', scope, message, detail);
  }

  public warn(scope: string, message: string, detail?: unknown): void {
    this.write('WARN', scope, message, detail);
  }

  public error(scope: string, message: string, detail?: unknown): void {
    this.write('ERROR', scope, message, detail);
  }

  public pruneOldLogs(now = new Date()): void {
    try {
      if (!fs.existsSync(this.logDir)) return;
      const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - this.retentionDays);
      const pattern = /^(?:server|error)-(\d{4}-\d{2}-\d{2})\.log$/;

      for (const name of fs.readdirSync(this.logDir)) {
        const match = pattern.exec(name);
        if (!match) continue;
        const [y, m, d] = match[1].split('-').map(Number);
        const fileDate = new Date(y, m - 1, d);
        if (fileDate < cutoff) {
          try {
            fs.unlinkSync(path.join(this.logDir, name));
          } catch {
            // ignore single-file delete error
          }
        }
      }
    } catch {
      // ignore prune error
    }
  }

  public createRequestLoggerMiddleware(): RequestHandler {
    return (req, res, next) => {
      const startMs = Date.now();
      let capturedErrorDetail: string | undefined;

      const originalJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        if (res.statusCode >= 400 && body && typeof body === 'object') {
          const obj = body as Record<string, unknown>;
          const candidate = obj.error ?? obj.message;
          if (typeof candidate === 'string' && candidate.trim()) {
            capturedErrorDetail = candidate.trim().slice(0, 500);
          }
        }
        return originalJson(body);
      }) as typeof res.json;

      const originalSend = res.send.bind(res);
      res.send = ((body: unknown) => {
        if (!capturedErrorDetail && res.statusCode >= 400 && typeof body === 'string' && body.trim()) {
          capturedErrorDetail = body.trim().slice(0, 500);
        }
        return originalSend(body);
      }) as typeof res.send;

      res.on('finish', () => {
        if (res.statusCode < 400) return;
        const durationMs = Date.now() - startMs;
        const level: LogLevel = res.statusCode >= 500 ? 'ERROR' : 'WARN';
        const message = `${req.method} ${sanitizeUrl(req.originalUrl)} -> ${res.statusCode} (${durationMs}ms)`;
        this.write(level, 'HTTP', message, capturedErrorDetail);
      });

      next();
    };
  }

  public createErrorMiddleware(): ErrorRequestHandler {
    return (err, req, res, _next) => {
      this.error('Express', `${req.method} ${sanitizeUrl(req.originalUrl)} unhandled error`, err);
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : '服务器内部错误'
        });
      }
    };
  }

  public attachProcessHandlers(): void {
    if (this.processHooksAttached) return;
    this.processHooksAttached = true;

    const origWarn = console.warn.bind(console);
    const origError = console.error.bind(console);

    console.warn = (...args: unknown[]) => {
      this.warn('Console', util.format(...args));
      origWarn(...args);
    };

    console.error = (...args: unknown[]) => {
      this.error('Console', util.format(...args));
      origError(...args);
    };

    process.on('unhandledRejection', (reason) => {
      this.error('Process', 'Unhandled promise rejection', reason);
    });

    process.on('uncaughtExceptionMonitor', (err) => {
      this.error('Process', 'Uncaught exception', err);
    });
  }
}
