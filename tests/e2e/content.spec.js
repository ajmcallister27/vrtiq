// Browser and file checks for the blog, docs page, and SEO / agent files.
// The landing server is provided by tests/e2e/landing.spec.js helpers? No:
// this file starts its own static server so it can run alone or in the suite.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const landingRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../landing');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

let server;
let baseUrl;

test.beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      const candidates = pathname.endsWith('/')
        ? [`${pathname}index.html`]
        : [pathname, `${pathname}/index.html`];
      let filePath = null;
      for (const candidate of candidates) {
        const resolved = path.resolve(landingRoot, `.${candidate}`);
        if (!resolved.startsWith(landingRoot)) continue;
        try {
          const stat = await fs.stat(resolved);
          if (stat.isFile()) { filePath = resolved; break; }
        } catch { /* try the next candidate */ }
      }
      if (!filePath) throw new Error('Not found');
      const body = await fs.readFile(filePath);
      res.writeHead(200, { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      try {
        const fallback = await fs.readFile(path.join(landingRoot, '404.html'));
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fallback);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
      }
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function jsonLdTypes(page) {
  return page.locator('script[type="application/ld+json"]').evaluateAll((nodes) => nodes.flatMap((node) => {
    const data = JSON.parse(node.textContent);
    return (data['@graph'] || [data]).map((item) => item['@type']);
  }));
}

test('blog index and articles are clean, static, and linked only from landing and footer', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // Landing page: a blog teaser in the page body and a footer link, no header link.
  await page.route('**/api/v1/widget/summary', (route) => route.fulfill({ json: { generated_at: new Date().toISOString(), best_pick_resort_id: 'alpental', resorts: [] } }));
  await page.goto(`${baseUrl}/`);
  await expect(page.getByTestId('landing-blog-teaser')).toBeVisible();
  await expect(page.getByTestId('landing-blog-card')).toHaveCount(3);
  await expect(page.locator('header a[href="/blog/"]')).toHaveCount(0);
  await expect(page.locator('footer a[href="/blog/"]')).toHaveCount(1);
  await expect(page.locator('footer a[href="/docs/"]')).toHaveCount(1);
  await expect(page.getByTestId('landing-blog-card').first().locator('a').first()).toHaveAttribute('href', /\/blog\/.+\//);

  // Blog index.
  await page.goto(`${baseUrl}/blog/`);
  await expect(page.getByTestId('blog-page')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Notes from the mountain');
  await expect(page.getByTestId('blog-featured-post')).toBeVisible();
  await expect(page.getByTestId('blog-post-card')).toHaveCount(4);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://vrtiq.com/blog/');
  await expect(page.locator('link[rel="alternate"][type="text/markdown"]')).toHaveAttribute('href', 'https://vrtiq.com/blog/index.md');
  await expect(page.locator('header a[href="/blog/"]')).toHaveCount(0);
  expect(await jsonLdTypes(page)).toEqual(expect.arrayContaining(['Organization', 'WebSite', 'CollectionPage', 'Blog', 'BreadcrumbList']));
  const indexTitles = await page.getByTestId('blog-post-card').locator('h3').allTextContents();
  expect(new Set(indexTitles).size).toBeGreaterThanOrEqual(4);

  // Article page.
  await page.getByTestId('blog-featured-post').locator('h2 a').click();
  await expect(page.getByTestId('blog-post-page')).toBeVisible();
  await expect(page).toHaveURL(/\/blog\/cost-of-a-lift-line\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('article [itemprop="articleBody"] p').first()).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://vrtiq.com/blog/cost-of-a-lift-line/');
  await expect(page.locator('link[rel="alternate"][type="text/markdown"]')).toHaveAttribute('href', 'https://vrtiq.com/blog/cost-of-a-lift-line/index.md');
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'article');
  await expect(page.locator('meta[property="article:published_time"]')).toHaveAttribute('content', '2026-12-17');
  await expect(page.locator('link[rel="alternate"][type="application/rss+xml"]')).toHaveCount(1);
  expect(await jsonLdTypes(page)).toEqual(expect.arrayContaining(['Organization', 'WebSite', 'WebPage', 'BlogPosting', 'BreadcrumbList']));
  expect(pageErrors).toEqual([]);

  // Every article has prose, an author note, and three related cards.
  const article = page.locator('article');
  await expect(article.locator('.post-body h2').first()).toBeVisible();
  await expect(article.locator('.author-note')).toContainText('vrtIQ team');
  await expect(article.locator('.related-posts .post-card')).toHaveCount(3);
  const bodyText = await article.locator('.post-body').innerText();
  expect(bodyText).not.toContain('**');
  expect(bodyText).not.toContain('](');
});

test('docs page renders Markdown, contents, FAQ schema, and agent links', async ({ page }) => {
  await page.goto(`${baseUrl}/docs/`);
  await expect(page.getByTestId('docs-page')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('vrtIQ documentation');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://vrtiq.com/docs/');
  await expect(page.locator('link[rel="alternate"][type="text/markdown"]')).toHaveAttribute('href', 'https://vrtiq.com/docs/index.md');
  await expect(page.locator('.doc-sidebar .doc-toc a').first()).toBeVisible();
  await expect(page.locator('.doc-body table').first()).toBeVisible();
  await expect(page.locator('.doc-body h2#faq')).toBeVisible();
  await expect(page.locator('.doc-agent-box a[href="/openapi.json"]')).toBeVisible();
  // The docs body does not link to the blog; only the shared footer does.
  await expect(page.locator('main a[href^="/blog"]')).toHaveCount(0);
  await expect(page.locator('footer a[href="/blog/"]')).toHaveCount(1);
  expect(await jsonLdTypes(page)).toEqual(expect.arrayContaining(['Organization', 'WebSite', 'WebPage', 'TechArticle', 'FAQPage', 'BreadcrumbList']));
  const markdown = await (await page.request.get(`${baseUrl}/docs/index.md`)).text();
  expect(markdown).toContain('# vrtIQ documentation');
  expect(markdown).toContain('## Quick start');
});

test('SEO and agent files are valid and complete', async ({ request }) => {
  const robots = await (await request.get(`${baseUrl}/robots.txt`)).text();
  expect(robots).toContain('Sitemap: https://vrtiq.com/sitemap.xml');
  expect(robots).toContain('User-agent: GPTBot');
  expect(robots).toContain('Disallow: /app/admin');

  const sitemap = await (await request.get(`${baseUrl}/sitemap.xml`)).text();
  for (const url of [
    'https://vrtiq.com/',
    'https://vrtiq.com/app/',
    'https://vrtiq.com/docs/',
    'https://vrtiq.com/blog/',
    'https://vrtiq.com/blog/cost-of-a-lift-line/',
    'https://vrtiq.com/privacy.html',
    'https://vrtiq.com/contact.html',
  ]) {
    expect(sitemap).toContain(`<loc>${url}</loc>`);
  }
  expect(sitemap).not.toContain('/app/admin');

  const feed = await (await request.get(`${baseUrl}/feed.xml`)).text();
  expect(feed).toContain('<rss version="2.0"');
  expect((feed.match(/<item>/g) || []).length).toBe(5);
  expect(feed).toContain('https://vrtiq.com/feed.xml');

  const spec = await (await request.get(`${baseUrl}/openapi.json`)).json();
  expect(spec.openapi).toBe('3.1.0');
  for (const route of ['/api/v1/board', '/api/v1/routing/recommend', '/api/v1/observations/batch', '/api/v1/app/presence', '/api/v1/contact']) {
    expect(spec.paths[route]).toBeTruthy();
  }
  expect(spec.components.schemas.BoardResponse).toBeTruthy();

  const llms = await (await request.get(`${baseUrl}/llms.txt`)).text();
  expect(llms).toContain('https://vrtiq.com/docs/');
  expect(llms).toContain('https://vrtiq.com/docs/index.md');
  expect(llms).toContain('https://vrtiq.com/blog/');
  expect(llms).toContain('https://vrtiq.com/openapi.json');
  expect(llms).toContain('https://vrtiq.com/feed.xml');

  const llmsFull = await (await request.get(`${baseUrl}/llms-full.txt`)).text();
  expect(llmsFull).toContain('# vrtIQ documentation');
  expect(llmsFull).toContain('## Why lift lines move in waves');
  expect(llmsFull.length).toBeGreaterThan(10000);

  const markdown = await (await request.get(`${baseUrl}/blog/when-a-chairlift-stops/index.md`)).text();
  expect(markdown).toContain('# What a phone can tell you when a chairlift stops');
  expect(markdown).toContain('Canonical: https://vrtiq.com/blog/when-a-chairlift-stops/');

  const social = await request.get(`${baseUrl}/assets/og-default.jpg`);
  expect(social.ok()).toBe(true);
  expect((await social.body()).byteLength).toBeGreaterThan(10000);
});

test('unknown paths return a real noindex 404 page and key pages fit phones', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const response = await page.goto(`${baseUrl}/this-page-is-not-real`);
  expect(response.status()).toBe(404);
  await expect(page.getByTestId('not-found-page')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  await expect(page.locator('main a[href^="/blog"]')).toHaveCount(0);
  await expect(page.locator('footer a[href="/blog/"]')).toHaveCount(1);

  for (const url of ['/blog/', '/blog/ski-day-no-signal/', '/docs/']) {
    await page.goto(`${baseUrl}${url}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `horizontal overflow on ${url}`).toBeLessThanOrEqual(1);
    const title = await page.title();
    expect(title.length).toBeLessThanOrEqual(75);
    const description = await page.locator('meta[name="description"]').getAttribute('content');
    expect(description.length).toBeGreaterThan(50);
    expect(description.length).toBeLessThanOrEqual(170);
  }

  // The docs mobile contents block opens and links to a section.
  await page.goto(`${baseUrl}/docs/`);
  await page.locator('.doc-toc-mobile summary').click();
  await page.locator('.doc-toc-mobile a[href="#quick-start"]').click();
  await expect(page).toHaveURL(/#quick-start$/);
  await context.close();
});
