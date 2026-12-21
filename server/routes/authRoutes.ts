import { Router } from 'express';
import { hashSecret, type AppDatabase } from '../db/database.js';
import type { AuthManager } from '../middleware/auth.js';

export function createAuthRoutes(db: AppDatabase, auth: AuthManager): Router {
  const router = Router();

  router.get('/status', (req, res) => {
    res.json({
      familyAuthRequired: auth.isFamilyAuthRequired(),
      familyAuthenticated: auth.isFamilyAuthenticated(req),
      parentAuthenticated: auth.isParentAuthenticated(req)
    });
  });

  router.post('/family-login', (req, res) => {
    const { password } = (req.body ?? {}) as { password?: string };
    if (!password) {
      res.status(400).json({ error: '请输入家庭访问口令' });
      return;
    }
    const storedHash = db.getSetting('family_password_hash');
    if (hashSecret(password) !== storedHash) {
      res.status(401).json({ error: '家庭访问口令不正确' });
      return;
    }
    auth.issueFamilyCookie(res);
    res.json({ ok: true });
  });

  router.post('/parent-login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!auth.checkPinRateLimit(ip)) {
      res.status(429).json({ error: 'PIN 码尝试次数过多，请 1 分钟后再试' });
      return;
    }
    const { pin } = (req.body ?? {}) as { pin?: string };
    if (!pin || !/^\d{6}$/.test(pin)) {
      res.status(400).json({ error: '请输入 6 位数字家长 PIN 码' });
      return;
    }
    const storedHash = db.getSetting('parent_pin_hash');
    if (hashSecret(pin) !== storedHash) {
      auth.recordPinFailure(ip);
      res.status(401).json({ error: '家长 PIN 码错误' });
      return;
    }
    auth.clearPinFailures(ip);
    auth.issueParentCookie(res);
    res.json({ ok: true });
  });

  router.post('/parent-logout', (_req, res) => {
    auth.clearParentCookie(res);
    res.json({ ok: true });
  });

  return router;
}
