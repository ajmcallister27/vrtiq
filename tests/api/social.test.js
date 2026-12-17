// Tests: admin social schedule, scheduler API, publish results, and the reel studio.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs } from './helpers.js';
import { hasVideoTooling, resolveVideoTools } from '../../backend/server/lib/reelEngine.js';
import { processReel } from '../../backend/server/lib/reelWorker.js';
import { getMediaSize } from '../../backend/server/lib/socialMedia.js';
import { run } from '../../backend/server/lib/db.js';

const toolingAvailable = await hasVideoTooling();

describe('social schedule, publishing API, and reel studio', () => {
  let fixture;
  let app;
  let superToken;
  let operatorToken;
  let uploadDir;
  let socialKey;
  let readKey;
  let firstPost;
  let templateId;

  beforeAll(async () => {
    fixture = await createFixture();
    app = fixture.app;
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrtiq-social-test-'));
    app.locals.socialUploadDir = uploadDir;
    superToken = await loginAs(app, SEED_ACCOUNTS.superAdmin);
    operatorToken = await loginAs(app, SEED_ACCOUNTS.alpentalOperator);
  });

  afterAll(async () => {
    await fixture.close();
    if (uploadDir) fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('keeps the social schedule behind super-admin auth and seeds the 14-post cycle once', async () => {
    expect((await request(app).get('/api/v1/admin/social/posts')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/social/posts').set(auth(operatorToken))).status).toBe(403);

    const first = await request(app).get('/api/v1/admin/social/posts').set(auth(superToken));
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toContain('no-store');
    expect(first.body.posts).toHaveLength(14);
    expect(first.body.defaults.templates).toHaveLength(14);
    expect(first.body.defaults.reelScripts.length).toBeGreaterThanOrEqual(3);
    expect(first.body.defaults.styles.length).toBeGreaterThanOrEqual(3);
    expect(first.body.defaults.maxReelSeconds).toBe(90);
    for (const post of first.body.posts) {
      expect(post.kind).toBe('image');
      expect(post.status).toBe('scheduled');
      expect(post.scheduled_at).toBeTruthy();
      expect(new Date(post.scheduled_at).getTime()).toBeGreaterThan(Date.now() - 60_000);
      expect(post.image_url).toMatch(/^https:\/\/vrtiq\.com\/social\//);
      expect(post.platforms).toEqual({ facebook: true, instagram: true });
    }
    const again = await request(app).get('/api/v1/admin/social/posts').set(auth(superToken));
    expect(again.body.posts).toHaveLength(14);

    firstPost = first.body.posts[0];
    templateId = first.body.defaults.templates[1].id;

    const readOnly = await request(app)
      .post('/api/v1/admin/api-keys')
      .set(auth(superToken))
      .send({ name: 'Read only', scopes: ['read'] });
    expect(readOnly.status).toBe(201);
    readKey = readOnly.body.api_key;

    const social = await request(app)
      .post('/api/v1/admin/api-keys')
      .set(auth(superToken))
      .send({ name: 'Social scheduler', scopes: ['read', 'social'] });
    expect(social.status).toBe(201);
    expect(social.body.client.scopes).toEqual(['read', 'social']);
    socialKey = social.body.api_key;
  });

  it('lets the admin edit captions and times, create image posts, and delete non-published posts', async () => {
    const future = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const updated = await request(app)
      .put(`/api/v1/admin/social/posts/${firstPost.id}`)
      .set(auth(superToken))
      .send({
        caption: 'Updated caption from the admin page.',
        scheduled_at: future,
        platforms: { facebook: true, instagram: false },
        add_live_line: false,
      });
    expect(updated.status).toBe(200);
    expect(updated.body.post.caption).toBe('Updated caption from the admin page.');
    expect(updated.body.post.scheduled_at).toBe(future);
    expect(updated.body.post.platforms).toEqual({ facebook: true, instagram: false });
    expect(updated.body.post.add_live_line).toBe(false);

    const rejected = await request(app)
      .put(`/api/v1/admin/social/posts/${firstPost.id}`)
      .set(auth(superToken))
      .send({ platforms: { facebook: false, instagram: false } });
    expect(rejected.status).toBe(400);

    const created = await request(app)
      .post('/api/v1/admin/social/posts')
      .set(auth(superToken))
      .send({ template_id: templateId, caption: 'Draft caption for the new post.', scheduled_at: null });
    expect(created.status).toBe(201);
    expect(created.body.post.status).toBe('draft');
    expect(created.body.post.scheduled_at).toBeNull();
    expect(created.body.post.template_id).toBe(templateId);

    const scheduled = await request(app)
      .put(`/api/v1/admin/social/posts/${created.body.post.id}`)
      .set(auth(superToken))
      .send({ scheduled_at: future });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.post.status).toBe('scheduled');

    const removed = await request(app)
      .delete(`/api/v1/admin/social/posts/${created.body.post.id}`)
      .set(auth(superToken));
    expect(removed.status).toBe(200);
    expect((await request(app).delete(`/api/v1/admin/social/posts/${created.body.post.id}`).set(auth(superToken))).status).toBe(404);
  });

  it('enforces API key scope on the scheduler endpoints and tracks publish results with retries', async () => {
    expect((await request(app).get('/api/v1/social/due')).status).toBe(401);
    const denied = await request(app).get('/api/v1/social/due').set('X-API-Key', readKey);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('api_scope_denied');

    // Queue the edited post now. It is Facebook-only.
    const queued = await request(app)
      .post(`/api/v1/admin/social/posts/${firstPost.id}/publish-now`)
      .set(auth(superToken));
    expect(queued.status).toBe(200);

    const due = await request(app).get('/api/v1/social/due').set('X-API-Key', socialKey);
    expect(due.status).toBe(200);
    expect(due.headers['cache-control']).toContain('no-store');
    const duePost = due.body.posts.find((post) => post.id === firstPost.id);
    expect(duePost).toBeTruthy();
    expect(duePost.kind).toBe('image');
    expect(duePost.add_live_line).toBe(false);
    expect(duePost.platforms).toEqual({ facebook: true, instagram: false });
    expect(duePost.caption).toBe('Updated caption from the admin page.');
    expect(duePost.image_url).toMatch(/^https:\/\/vrtiq\.com\/social\//);

    const badResults = await request(app)
      .post(`/api/v1/social/posts/${firstPost.id}/results`)
      .set('X-API-Key', socialKey)
      .send({ results: { facebook: { status: 'weird' } } });
    expect(badResults.status).toBe(400);

    // A failed publish schedules a retry in about 10 minutes.
    const failed = await request(app)
      .post(`/api/v1/social/posts/${firstPost.id}/results`)
      .set('X-API-Key', socialKey)
      .send({ results: { facebook: { status: 'failed', error: 'Meta API error 190: token expired' } } });
    expect(failed.status).toBe(200);
    expect(failed.body.post.status).toBe('scheduled');
    expect(failed.body.post.attempts).toBe(1);
    expect(failed.body.post.last_error).toContain('token expired');
    expect(failed.body.post.results.facebook.status).toBe('failed');
    expect(new Date(failed.body.post.scheduled_at).getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);

    const notDue = await request(app).get('/api/v1/social/due').set('X-API-Key', socialKey);
    expect(notDue.body.posts.some((post) => post.id === firstPost.id)).toBe(false);

    // Admin retry clears the failed result and queues it immediately.
    expect((await request(app).post(`/api/v1/admin/social/posts/${firstPost.id}/retry`).set(auth(superToken))).status).toBe(200);
    const dueAgain = await request(app).get('/api/v1/social/due').set('X-API-Key', socialKey);
    const retried = dueAgain.body.posts.find((post) => post.id === firstPost.id);
    expect(retried).toBeTruthy();
    expect(retried.results.facebook).toBeUndefined();

    const published = await request(app)
      .post(`/api/v1/social/posts/${firstPost.id}/results`)
      .set('X-API-Key', socialKey)
      .send({ results: { facebook: { status: 'published', id: '123_456' } } });
    expect(published.status).toBe(200);
    expect(published.body.post.status).toBe('published');
    expect(published.body.post.published_at).toBeTruthy();
    expect(published.body.post.results.facebook).toMatchObject({ status: 'published', id: '123_456' });

    expect((await request(app).put(`/api/v1/admin/social/posts/${firstPost.id}`).set(auth(superToken)).send({ caption: 'Nope' })).status).toBe(400);
    expect((await request(app).delete(`/api/v1/admin/social/posts/${firstPost.id}`).set(auth(superToken))).status).toBe(400);
    const afterPublish = await request(app).get('/api/v1/social/due').set('X-API-Key', socialKey);
    expect(afterPublish.body.posts.some((post) => post.id === firstPost.id)).toBe(false);
  });

  it.skipIf(!toolingAvailable)('edits an uploaded video into a scheduled reel, serves its media, and publishes it', async () => {
    const { ffmpeg } = await resolveVideoTools();
    const sourcePath = path.join(uploadDir, 'source-test.mp4');
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=7',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=7',
      '-filter_complex', "[1:a]volume=enable='between(t,2.0,2.9)':volume=0[a]",
      '-map', '0:v', '-map', '[a]', '-shortest',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      sourcePath,
    ], { timeout: 60_000 });
    const videoBuffer = fs.readFileSync(sourcePath);

    const created = await request(app)
      .post('/api/v1/admin/social/reels')
      .set(auth(superToken))
      .send({
        script: {
          title: 'TEST REEL HOOK',
          lines: ['First script line for the test reel.', 'Second script line for the test reel.'],
          cta: 'Open vrtIQ free at vrtiq dot com slash app.',
          style: 'ice',
          hookSeconds: 2,
        },
        caption: 'Reel caption from the studio.',
        scheduled_at: new Date(Date.now() - 60_000).toISOString(),
        platforms: { facebook: true, instagram: true },
        add_live_line: false,
      });
    expect(created.status).toBe(201);
    expect(created.body.reel.status).toBe('awaiting_upload');
    expect(created.body.post.status).toBe('processing');
    expect(created.body.post.kind).toBe('reel');
    const reelId = created.body.reel.id;
    const postId = created.body.post.id;

    const badType = await request(app)
      .put(`/api/v1/admin/social/reels/${reelId}/video`)
      .set(auth(superToken))
      .set('Content-Type', 'text/plain')
      .set('Content-Length', '10')
      .send('0123456789');
    expect(badType.status).toBe(415);

    const uploaded = await request(app)
      .put(`/api/v1/admin/social/reels/${reelId}/video`)
      .set(auth(superToken))
      .set('Content-Type', 'video/mp4')
      .set('X-File-Name', 'phone-clip.mp4')
      .set('Content-Length', String(videoBuffer.length))
      .send(videoBuffer);
    expect(uploaded.status).toBe(202);
    expect(uploaded.body.reel.status).toBe('uploaded');

    const edited = await processReel(fixture.db, reelId, { uploadDir });
    expect(edited.ok).toBe(true);
    expect(edited.duration).toBeGreaterThan(3);
    expect(edited.duration).toBeLessThanOrEqual(90);

    const state = await request(app).get(`/api/v1/admin/social/reels/${reelId}`).set(auth(superToken));
    expect(state.status).toBe(200);
    expect(state.body.reel.status).toBe('ready');
    expect(state.body.reel.error).toBeNull();
    expect(state.body.reel.progress).toBeNull();
    expect(state.body.reel.width).toBe(1080);
    expect(state.body.reel.height).toBe(1920);
    expect(state.body.reel.video_url).toMatch(/\/api\/v1\/social\/media\/[a-f0-9]+\/reel\.mp4$/);
    expect(state.body.reel.cover_url).toMatch(/\/cover\.jpg$/);
    expect(state.body.post.status).toBe('scheduled');
    expect(state.body.post.reel_id).toBe(reelId);

    const videoPath = new URL(state.body.reel.video_url).pathname;
    const coverPath = new URL(state.body.reel.cover_url).pathname;

    const video = await request(app).get(videoPath);
    expect(video.status).toBe(200);
    expect(video.headers['content-type']).toContain('video/mp4');
    expect(video.headers['accept-ranges']).toBe('bytes');
    expect(video.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(Number(video.headers['content-length'])).toBe(state.body.reel.video_bytes);

    const partial = await request(app).get(videoPath).set('Range', 'bytes=0-1023');
    expect(partial.status).toBe(206);
    expect(partial.headers['content-range']).toBe(`bytes 0-1023/${state.body.reel.video_bytes}`);
    expect(Number(partial.headers['content-length'])).toBe(1024);

    const badRange = await request(app).get(videoPath).set('Range', `bytes=${state.body.reel.video_bytes + 10}-`);
    expect(badRange.status).toBe(416);

    const cover = await request(app).get(coverPath);
    expect(cover.status).toBe(200);
    expect(cover.headers['content-type']).toContain('image/jpeg');

    expect((await request(app).get('/api/v1/social/media/0123456789abcdef/nope.mp4')).status).toBe(404);

    // The ready reel is due and carries public media URLs for Meta.
    const due = await request(app).get('/api/v1/social/due').set('X-API-Key', socialKey);
    const duePost = due.body.posts.find((post) => post.id === postId);
    expect(duePost).toBeTruthy();
    expect(duePost.kind).toBe('reel');
    expect(new URL(duePost.video_url).pathname).toBe(new URL(state.body.reel.video_url).pathname);
    expect(new URL(duePost.cover_url).pathname).toBe(new URL(state.body.reel.cover_url).pathname);
    expect(duePost.video_url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1\/social\/media\//);
    expect(duePost.caption).toBe('Reel caption from the studio.');

    // Partly published: Facebook done, Instagram fails once, then succeeds on retry.
    const partialFail = await request(app)
      .post(`/api/v1/social/posts/${postId}/results`)
      .set('X-API-Key', socialKey)
      .send({ results: { facebook: { status: 'published', id: 'fb_reel_1' }, instagram: { status: 'failed', error: 'Instagram media container failed' } } });
    expect(partialFail.status).toBe(200);
    expect(partialFail.body.post.status).toBe('scheduled');
    expect(partialFail.body.post.results.facebook.status).toBe('published');
    expect(partialFail.body.post.results.instagram.status).toBe('failed');

    expect((await request(app).put(`/api/v1/admin/social/posts/${postId}`).set(auth(superToken)).send({ caption: 'Changed after partial publish' })).status).toBe(400);
    expect((await request(app).post(`/api/v1/admin/social/posts/${postId}/retry`).set(auth(superToken))).status).toBe(200);
    const dueRetry = await request(app).get('/api/v1/social/due').set('X-API-Key', socialKey);
    const retryPost = dueRetry.body.posts.find((post) => post.id === postId);
    expect(retryPost.results.facebook.status).toBe('published');
    expect(retryPost.results.instagram).toBeUndefined();

    const done = await request(app)
      .post(`/api/v1/social/posts/${postId}/results`)
      .set('X-API-Key', socialKey)
      .send({ results: { instagram: { status: 'published', id: 'ig_reel_1', permalink: 'https://www.instagram.com/reel/abc/' } } });
    expect(done.status).toBe(200);
    expect(done.body.post.status).toBe('published');
    expect(done.body.post.results.facebook.status).toBe('published');
    expect(done.body.post.results.instagram.permalink).toBe('https://www.instagram.com/reel/abc/');

    // Media stays public after publishing, and the source upload was removed.
    expect((await request(app).get(videoPath)).status).toBe(200);
    expect(fs.existsSync(path.join(uploadDir, `${reelId}.mp4`))).toBe(false);
  }, 240_000);

  it('marks failed edits clearly, keeps the post out of the queue, and cleans media on delete', async () => {
    const created = await request(app)
      .post('/api/v1/admin/social/reels')
      .set(auth(superToken))
      .send({
        script: { title: 'BROKEN CLIP TEST', lines: ['One line for the failed clip.'], cta: '', style: 'alpine' },
        caption: 'This clip will not render.',
        scheduled_at: new Date(Date.now() - 60_000).toISOString(),
      });
    expect(created.status).toBe(201);
    const reelId = created.body.reel.id;
    const postId = created.body.post.id;

    const dummy = Buffer.alloc(4096, 7);
    const uploaded = await request(app)
      .put(`/api/v1/admin/social/reels/${reelId}/video`)
      .set(auth(superToken))
      .set('Content-Type', 'video/mp4')
      .set('X-File-Name', 'broken.mp4')
      .set('Content-Length', String(dummy.length))
      .send(dummy);
    expect(uploaded.status).toBe(202);

    const result = await processReel(fixture.db, reelId, { uploadDir });
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();

    const reel = await request(app).get(`/api/v1/admin/social/reels/${reelId}`).set(auth(superToken));
    expect(reel.body.reel.status).toBe('failed');
    expect(reel.body.reel.error).toMatch(/not a video|no video track|could not be read/i);
    expect(reel.body.post.status).toBe('failed');
    expect(reel.body.post.last_error).toMatch(/Reel editor:/);

    // Failed reels never appear in the due list.
    const due = await request(app).get('/api/v1/social/due').set('X-API-Key', socialKey);
    expect(due.body.posts.some((post) => post.id === postId)).toBe(false);

    // Publishing or retrying a failed edit through the post endpoint is refused.
    expect((await request(app).post(`/api/v1/admin/social/posts/${postId}/retry`).set(auth(superToken))).status).toBe(400);

    // The saved source can be re-queued for the editor.
    const retryEditor = await request(app).post(`/api/v1/admin/social/reels/${reelId}/retry`).set(auth(superToken));
    expect(retryEditor.status).toBe(200);
    expect(retryEditor.body.reel.status).toBe('uploaded');

    // Deleting the post removes the reel and its stored media chunks.
    await run(fixture.db, "UPDATE social_reels SET status = 'ready' WHERE id = ?", reelId);
    const removed = await request(app).delete(`/api/v1/admin/social/posts/${postId}`).set(auth(superToken));
    expect(removed.status).toBe(200);
    expect(await getMediaSize(fixture.db, reelId, 'reel.mp4')).toBe(0);
    expect(fs.existsSync(path.join(uploadDir, `${reelId}.mp4`))).toBe(false);

    // Missing script fields are rejected before any upload.
    const invalid = await request(app)
      .post('/api/v1/admin/social/reels')
      .set(auth(superToken))
      .send({ script: { title: '', lines: [] }, caption: 'x' });
    expect(invalid.status).toBe(400);
  });
});
