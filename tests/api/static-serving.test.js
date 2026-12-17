// Tests: Express app shell serving, HEAD replies, canonical content redirects, and alternate-host robots headers.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createFixture } from './helpers.js';

describe('Express static app serving', () => {
  let fixture;
  let distDir;

  beforeEach(async () => {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrtiq-dist-'));
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><head><title>vrtIQ app</title></head><body><div id="root"></div></body></html>');
    fs.mkdirSync(path.join(distDir, 'assets'));
    fs.writeFileSync(path.join(distDir, 'assets', 'app-test.js'), 'console.log("app");');
    fixture = await createFixture({ serveStatic: true, distDir });
  });

  afterEach(async () => {
    if (fixture) await fixture.close();
    if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
  });

  it('serves the app shell for GET and HEAD requests', async () => {
    const get = await request(fixture.app).get('/');
    expect(get.status).toBe(200);
    expect(get.headers['content-type']).toMatch(/text\/html/);
    expect(get.text).toContain('<title>vrtIQ app</title>');

    const head = await request(fixture.app).head('/lifts');
    expect(head.status).toBe(200);
    expect(head.headers['content-type']).toMatch(/text\/html/);

    const asset = await request(fixture.app).get('/assets/app-test.js');
    expect(asset.status).toBe(200);
    expect(asset.text).toContain('console.log("app")');
  });

  it('redirects public docs, blog, and crawler files to vrtiq.com', async () => {
    for (const [from, to] of [
      ['/robots.txt', 'https://vrtiq.com/robots.txt'],
      ['/sitemap.xml', 'https://vrtiq.com/sitemap.xml'],
      ['/llms.txt', 'https://vrtiq.com/llms.txt'],
      ['/openapi.json', 'https://vrtiq.com/openapi.json'],
      ['/privacy.html', 'https://vrtiq.com/privacy.html'],
      ['/contact.html', 'https://vrtiq.com/contact.html'],
      ['/docs/', 'https://vrtiq.com/docs/'],
      ['/docs/index.md', 'https://vrtiq.com/docs/index.md'],
      ['/blog/?ref=app', 'https://vrtiq.com/blog/?ref=app'],
      ['/blog/reading-a-wait-board/', 'https://vrtiq.com/blog/reading-a-wait-board/'],
      ['/assets/og-default.jpg', 'https://vrtiq.com/assets/og-default.jpg'],
    ]) {
      const response = await request(fixture.app).get(from).redirects(0);
      expect(response.status, from).toBe(301);
      expect(response.headers.location, from).toBe(to);
    }
  });

  it('marks alternate-host app shells noindex and keeps private routes nofollow', async () => {
    const publicPage = await request(fixture.app).get('/glance').set('Host', 'vrtiq.onrender.com');
    expect(publicPage.status).toBe(200);
    expect(publicPage.headers['x-robots-tag']).toBe('noindex, follow');

    const adminPage = await request(fixture.app).get('/admin').set('Host', 'vrtiq.onrender.com');
    expect(adminPage.status).toBe(200);
    expect(adminPage.headers['x-robots-tag']).toBe('noindex, nofollow');

    const loginPage = await request(fixture.app).get('/login').set('Host', 'vrtiq.onrender.com');
    expect(loginPage.headers['x-robots-tag']).toBe('noindex, nofollow');

    const canonicalHost = await request(fixture.app).get('/glance').set('Host', 'vrtiq.com');
    expect(canonicalHost.headers['x-robots-tag']).toBeUndefined();
  });

  it('keeps API 404 replies as JSON', async () => {
    const response = await request(fixture.app).get('/api/v1/not-a-route');
    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body).toEqual({ error: 'API route not found.' });
  });
});
