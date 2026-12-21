import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppDatabase } from '../db/database.js';

function signToken(payload: string, secret: string): string {
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyToken(token: string | undefined, expectedPayload: string, secret: string): boolean {
  if (!token) return false;
  const expected = signToken(expectedPayload, secret);
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

export class AuthManager {
  private readonly db: AppDatabase;
  private pinAttempts = new Map<string, number[]>();

  constructor(db: AppDatabase) {
    this.db = db;
  }

  private getSecret(): string {
    return this.db.getSetting('session_secret', 'fallback-secret');
  }

  public isFamilyAuthRequired(): boolean {
    return this.db.getSetting('require_family_password', '0') === '1';
  }

  public isFamilyAuthenticated(req: Request): boolean {
    if (!this.isFamilyAuthRequired()) return true;
    return verifyToken(req.cookies?.family_session, 'family-ok', this.getSecret());
  }

  public isParentAuthenticated(req: Request): boolean {
    return verifyToken(req.cookies?.parent_session, 'parent-ok', this.getSecret());
  }

  public issueFamilyCookie(res: Response): void {
    const token = signToken('family-ok', this.getSecret());
    res.cookie('family_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 180 * 24 * 60 * 60 * 1000
    });
  }

  public issueParentCookie(res: Response): void {
    const token = signToken('parent-ok', this.getSecret());
    res.cookie('parent_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 12 * 60 * 60 * 1000
    });
  }

  public clearParentCookie(res: Response): void {
    res.clearCookie('parent_session');
  }

  public checkPinRateLimit(ip: string): boolean {
    const now = Date.now();
    const recent = (this.pinAttempts.get(ip) ?? []).filter((ts) => now - ts < 60_000);
    this.pinAttempts.set(ip, recent);
    return recent.length < 5;
  }

  public recordPinFailure(ip: string): void {
    const now = Date.now();
    const recent = (this.pinAttempts.get(ip) ?? []).filter((ts) => now - ts < 60_000);
    recent.push(now);
    this.pinAttempts.set(ip, recent);
  }

  public clearPinFailures(ip: string): void {
    this.pinAttempts.delete(ip);
  }

  public requireFamily = (req: Request, res: Response, next: NextFunction): void => {
    if (this.isFamilyAuthenticated(req)) {
      next();
      return;
    }
    res.status(401).json({ error: '请先输入家庭访问口令', code: 'FAMILY_AUTH_REQUIRED' });
  };

  public requireParent = (req: Request, res: Response, next: NextFunction): void => {
    if (!this.isFamilyAuthenticated(req)) {
      res.status(401).json({ error: '请先输入家庭访问口令', code: 'FAMILY_AUTH_REQUIRED' });
      return;
    }
    if (this.isParentAuthenticated(req)) {
      next();
      return;
    }
    res.status(403).json({ error: '需要验证 6 位家长 PIN 码', code: 'PARENT_PIN_REQUIRED' });
  };
}
