// Staff login, current-user, and logout routes.

import express from 'express';
import { get } from '../lib/db.js';
import { signToken, verifyPassword } from '../lib/auth.js';
import { safeUser } from '../lib/admin.js';
import { requireAuth } from '../middleware.js';

export function createAuthRouter(db) {
  const router = express.Router();

  router.post('/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      return res.status(400).json({ error: 'E-mail and password are required.' });
    }
    const row = await get(db, 'SELECT * FROM users WHERE email = ?', email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid e-mail or password.' });
    }
    const user = safeUser(row);
    const token = signToken(
      { sub: user.id, email: user.email, role: user.role, resort_id: user.assigned_resort_id },
      req.app.locals.jwtSecret
    );
    res.json({ token, user });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  router.post('/logout', (req, res) => {
    res.json({ ok: true });
  });

  return router;
}
