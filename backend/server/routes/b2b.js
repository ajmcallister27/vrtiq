import express from 'express';
import { all, get } from '../lib/db.js';
import { buildB2BOverview } from '../lib/b2b.js';
import { resolveScopedResortId, requireAuth, requireRoles } from '../middleware.js';
import { httpError } from '../lib/admin.js';

export function createB2BRouter(db) {
  const router = express.Router();
  router.use(requireAuth, requireRoles('super_admin', 'resort_operator'));

  router.get('/resorts', async (req, res) => {
    let rows = await all(db, 'SELECT id, name, region, is_active FROM resorts ORDER BY name');
    if (req.user.role === 'resort_operator') rows = rows.filter((row) => row.id === req.user.assigned_resort_id);
    res.json({ resorts: rows.map((row) => ({ ...row, is_active: Boolean(row.is_active) })) });
  });

  router.get('/overview', async (req, res, next) => {
    try {
      const requested = req.query.resort_id ? String(req.query.resort_id) : null;
      let resortId = resolveScopedResortId(req.user, requested);
      if (!resortId) {
        const first = await get(db, 'SELECT id FROM resorts WHERE is_active = 1 ORDER BY name LIMIT 1');
        if (!first) throw httpError(404, 'No active resort is available.');
        resortId = first.id;
      }
      const overview = await buildB2BOverview(db, { resortId });
      res.json(overview);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
