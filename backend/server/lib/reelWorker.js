// Background worker for uploaded reels. It picks uploaded reels one at a time,
// runs the ffmpeg editor, stores the finished files in the database in chunks,
// and moves the linked post to the scheduled queue.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { get, run } from './db.js';
import { nowIso } from './util.js';
import { renderReel } from './reelEngine.js';
import { putMedia, deleteReelMedia } from './socialMedia.js';

export function defaultUploadDir() {
  return path.resolve(process.env.SOCIAL_UPLOAD_DIR || path.join(process.cwd(), 'data', 'social-uploads'));
}

export function resolveUploadDir(app) {
  return app?.locals?.socialUploadDir || defaultUploadDir();
}

export function sourcePathFor(reel, uploadDir) {
  return path.join(uploadDir, `${reel.id}.${reel.source_ext || 'mp4'}`);
}

async function markReelError(db, reel, message) {
  const timestamp = nowIso();
  await run(
    db,
    'UPDATE social_reels SET status = ?, progress = NULL, error = ?, updated_at = ? WHERE id = ?',
    'failed', message, timestamp, reel.id
  );
  await run(
    db,
    "UPDATE social_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?",
    `Reel editor: ${message}`, timestamp, reel.post_id
  );
}

/**
 * Edit one uploaded reel. Safe to call directly in tests.
 * Returns { ok, skipped?, error? }.
 */
export async function processReel(db, reelId, { uploadDir = defaultUploadDir() } = {}) {
  const reel = await get(db, 'SELECT * FROM social_reels WHERE id = ?', reelId);
  if (!reel) throw new Error('Reel not found.');
  if (reel.status !== 'uploaded') return { ok: reel.status === 'ready', skipped: true };

  const timestamp = nowIso();
  await run(
    db,
    "UPDATE social_reels SET status = 'processing', progress = ?, error = NULL, updated_at = ? WHERE id = ?",
    'Starting the editor', timestamp, reelId
  );

  const inputPath = sourcePathFor(reel, uploadDir);
  if (!fs.existsSync(inputPath)) {
    const message = 'The uploaded video is no longer on the server. Upload it again.';
    await markReelError(db, { ...reel, status: 'processing' }, message);
    return { ok: false, error: message };
  }

  let workDir;
  try {
    const script = JSON.parse(reel.script || '{}');
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrtiq-reel-'));
    let lastProgressAt = 0;
    const onProgress = async (text) => {
      const now = Date.now();
      if (now - lastProgressAt < 400) return;
      lastProgressAt = now;
      await run(
        db,
        "UPDATE social_reels SET progress = ?, updated_at = ? WHERE id = ? AND status = 'processing'",
        text, nowIso(), reelId
      );
    };

    const result = await renderReel({ inputPath, workDir, script, onProgress });
    const video = fs.readFileSync(result.reelPath);
    const cover = fs.readFileSync(result.coverPath);

    await onProgress('Saving the reel');
    await deleteReelMedia(db, reelId);
    await putMedia(db, reelId, 'reel.mp4', video);
    await putMedia(db, reelId, 'cover.jpg', cover);

    const doneAt = nowIso();
    await run(
      db,
      `UPDATE social_reels
          SET status = 'ready', progress = NULL, error = NULL,
              source_seconds = ?, output_seconds = ?, width = ?, height = ?,
              video_bytes = ?, cover_bytes = ?, updated_at = ?
        WHERE id = ?`,
      result.sourceDuration, result.duration, result.width, result.height,
      video.length, cover.length, doneAt, reelId
    );
    await run(
      db,
      `UPDATE social_posts
          SET status = CASE WHEN scheduled_at IS NOT NULL THEN 'scheduled' ELSE 'draft' END,
              last_error = NULL, updated_at = ?
        WHERE id = ? AND status NOT IN ('published', 'partial')`,
      doneAt, reel.post_id
    );
    try { fs.rmSync(inputPath, { force: true }); } catch { /* the temp file is safe to leave */ }
    return { ok: true, duration: result.duration, trimmed: result.trimmed };
  } catch (error) {
    const message = error?.message || 'The reel editor failed.';
    console.error(`[vrtiq] reel ${reelId} failed: ${message}`);
    await markReelError(db, reel, message);
    return { ok: false, error: message };
  } finally {
    if (workDir) {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore cleanup errors */ }
    }
  }
}

/** Poll for uploaded reels and edit them one at a time. */
export function startReelWorker(db, { uploadDir = defaultUploadDir(), intervalMs = 3000 } = {}) {
  let stopped = false;
  let busy = false;
  let timer = null;

  const recover = async () => {
    try {
      // A restart can leave a reel marked processing. Put it back in the queue.
      await run(
        db,
        "UPDATE social_reels SET status = 'uploaded', progress = ?, updated_at = ? WHERE status = 'processing'",
        'Re-queued after a server restart', nowIso()
      );
    } catch (error) {
      console.error('[vrtiq] reel worker recovery failed:', error.message);
    }
  };

  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const next = await get(db, "SELECT id FROM social_reels WHERE status = 'uploaded' ORDER BY updated_at ASC LIMIT 1");
      if (next) await processReel(db, next.id, { uploadDir });
    } catch (error) {
      console.error('[vrtiq] reel worker error:', error.message);
    } finally {
      busy = false;
    }
  };

  recover().then(() => {
    if (stopped) return;
    tick();
    timer = setInterval(tick, intervalMs);
    timer.unref?.();
  });

  return {
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
    },
  };
}
