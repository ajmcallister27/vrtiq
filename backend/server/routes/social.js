// Scheduler and media routes for social publishing.
//
// GET  /api/v1/social/due                 posts due to publish (social scope API key or staff)
// POST /api/v1/social/posts/:id/results   record publish results from the runner
// GET  /api/v1/social/media/:token/:file  public, unguessable reel media for Meta
//
// The media route is intentionally public because Meta fetches the file URL
// itself. Tokens are random and only exist for finished reels. No app or
// resort data is served here, and the route sends noindex headers.

import express from 'express';
import { get } from '../lib/db.js';
import { requireDataAccess } from '../lib/apiAccess.js';
import { getDueSocialPosts, recordSocialPostResults } from '../lib/socialPosts.js';
import { getMediaSize, readMediaRange, REEL_MEDIA_FILES } from '../lib/socialMedia.js';
import { nowIso } from '../lib/util.js';

export function createSocialPublicRouter(db) {
  const router = express.Router();
  const socialAccess = requireDataAccess(db, 'social');

  router.get('/social/due', socialAccess, async (req, res, next) => {
    try {
      const posts = await getDueSocialPosts(db, { req, now: new Date() });
      res.json({ now: nowIso(), posts });
    } catch (error) {
      next(error);
    }
  });

  router.post('/social/posts/:id/results', socialAccess, async (req, res, next) => {
    try {
      const post = await recordSocialPostResults(db, req.params.id, req.body?.results);
      res.json({ post });
    } catch (error) {
      next(error);
    }
  });

  router.get('/social/media/:token/:file', async (req, res, next) => {
    try {
      const media = REEL_MEDIA_FILES[req.params.file];
      if (!media) return res.status(404).json({ error: 'Media not found.' });
      const token = String(req.params.token || '');
      if (!/^[a-f0-9]{16,64}$/.test(token)) return res.status(404).json({ error: 'Media not found.' });
      const reel = await get(db, "SELECT * FROM social_reels WHERE public_token = ? AND status = 'ready'", token);
      if (!reel) return res.status(404).json({ error: 'Media not found.' });
      const size = await getMediaSize(db, reel.id, media.file);
      if (size <= 0) return res.status(404).json({ error: 'Media not found.' });

      res.set('Content-Type', media.contentType);
      res.set('Accept-Ranges', 'bytes');
      res.set('Cache-Control', 'public, max-age=3600');
      res.set('X-Robots-Tag', 'noindex, nofollow');

      const match = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
      if (match && (match[1] !== '' || match[2] !== '')) {
        let start;
        let end;
        if (match[1] === '') {
          const suffix = Number(match[2]);
          if (!Number.isFinite(suffix) || suffix <= 0) {
            res.set('Content-Range', `bytes */${size}`);
            return res.status(416).end();
          }
          start = Math.max(0, size - suffix);
          end = size - 1;
        } else {
          start = Number(match[1]);
          end = match[2] === '' ? size - 1 : Math.min(size - 1, Number(match[2]));
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
          res.set('Content-Range', `bytes */${size}`);
          return res.status(416).end();
        }
        const data = await readMediaRange(db, reel.id, media.file, start, end);
        if (!data) return res.status(404).json({ error: 'Media not found.' });
        res.status(206);
        res.set('Content-Range', `bytes ${start}-${end}/${size}`);
        res.set('Content-Length', String(data.buffer.length));
        return res.end(data.buffer);
      }

      const data = await readMediaRange(db, reel.id, media.file, 0, size - 1);
      if (!data) return res.status(404).json({ error: 'Media not found.' });
      res.set('Content-Length', String(data.buffer.length));
      return res.end(data.buffer);
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
