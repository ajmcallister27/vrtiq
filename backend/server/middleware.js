// Express middleware for bearer-token users and staff permission checks.

import { get } from './lib/db.js';
import { verifyToken } from './lib/auth.js';
import { accessCapabilities, safeUser, httpError } from './lib/admin.js';

export function attachUser(db) {
  return async (req, res, next) => {
    req.user = null;
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      const token = header.slice(7).trim();
      let payload = null;
      try {
        payload = verifyToken(token, req.app.locals.jwtSecret);
      } catch {
        payload = null;
      }
      if (payload?.sub) {
        try {
          const row = await get(db, 'SELECT * FROM users WHERE id = ?', payload.sub);
          if (row) req.user = safeUser(row);
        } catch (error) {
          next(error);
          return;
        }
      }
    }
    next();
  };
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.', code: 'unauthorized' });
  }
  next();
}

export function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.', code: 'unauthorized' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have access to this resource.', code: 'forbidden' });
    }
    next();
  };
}

export function requireCapability(capability) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.', code: 'unauthorized' });
    }
    const capabilities = accessCapabilities(req.user);
    if (!capabilities[capability]) {
      return res.status(403).json({ error: 'Your admin access level does not allow this action.', code: 'forbidden' });
    }
    next();
  };
}

export function assertResortAccess(user, resortId) {
  if (!user) throw httpError(401, 'Authentication required.');
  if (user.role === 'super_admin') return true;
  if (user.role === 'resort_operator' && user.assigned_resort_id === resortId) return true;
  throw httpError(403, 'You do not have access to that resort.');
}

export function resolveScopedResortId(user, requestedResortId) {
  if (!user) throw httpError(401, 'Authentication required.');
  if (user.role === 'super_admin') return requestedResortId || null;
  if (!user.assigned_resort_id) throw httpError(403, 'No resort is assigned to this operator account.');
  if (requestedResortId && requestedResortId !== user.assigned_resort_id) throw httpError(403, 'You do not have access to that resort.');
  return user.assigned_resort_id;
}
