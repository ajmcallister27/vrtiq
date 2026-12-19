#!/usr/bin/env node
// Content build for vrtIQ.
//
// Source files:
//   content/docs.md          -> backend/private/docs.json (super-admin only)
//   content/blog/*.md        -> landing/blog/<slug>/index.html + index.md
//
// Generated support files:
//   landing/blog/index.html + index.md
//   landing/alpental-lift-wait-times.html, summit-at-snoqualmie-lift-wait-times.html
//   landing/sitemap.xml, robots.txt, feed.xml, 404.html
// Never publish docs.json, the OpenAPI spec, or llms files on the public site.
//
// The script has no dependencies. Run it with `npm run build:content` or as
// part of `npm run build:landing`. Every function is small and named so the
// build is easy to follow from top to bottom.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT_DIR = path.join(ROOT, 'content');
const BLOG_CONTENT_DIR = path.join(CONTENT_DIR, 'blog');
const LANDING_DIR = path.join(ROOT, 'landing');
const BACKEND_PRIVATE_DIR = path.join(ROOT, 'backend', 'private');

const SITE_ORIGIN = 'https://vrtiq.com';
const SITE_NAME = 'vrtIQ';
const SITE_TAGLINE = 'Less waiting. More laps.';
const AUTHOR_NAME = 'vrtIQ Team';
const SITE_DESCRIPTION = 'vrtIQ is a free, pass-agnostic lift-wait app for skiers and snowboarders. It shows live lift waits, forecasts, snow data, and the best reachable next lift.';
const DEFAULT_OG_IMAGE = '/assets/og-default.jpg';
const DEFAULT_OG_WIDTH = 1200;
const DEFAULT_OG_HEIGHT = 630;
const SITE_UPDATED_FALLBACK = '2026-12-17';

// ---------------------------------------------------------------------------
// 1. Small text helpers
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(value) {
  return escapeHtml(value);
}

function absoluteUrl(pathname) {
  if (!pathname) return SITE_ORIGIN;
  if (/^https?:\/\//i.test(pathname)) return pathname;
  return `${SITE_ORIGIN}${pathname.startsWith('/') ? '' : '/'}${pathname}`;
}

function formatDate(isoDate, style = 'short') {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString('en-US', {
    month: style === 'long' ? 'long' : 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function rssDate(isoDate) {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return new Date().toUTCString();
  return date.toUTCString();
}

function plainText(markdown) {
  return String(markdown || '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&[a-z]+;/g, ' ')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-') || 'section';
}

function wordCount(markdown) {
  return plainText(markdown).split(/\s+/).filter(Boolean).length;
}

function readingMinutes(markdown) {
  return Math.max(1, Math.round(wordCount(markdown) / 220));
}

// ---------------------------------------------------------------------------
// 2. Front matter and content loading
// ---------------------------------------------------------------------------

/**
 * Parse a Markdown file that starts with a simple `key: value` front matter
 * block. Lists can be written as `[one, two]`; quoted values are unquoted.
 */
function parseFrontMatter(raw, sourceName) {
  const match = String(raw).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) throw new Error(`Missing front matter in ${sourceName}`);
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    let value = trimmed.slice(colon + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value.slice(1, -1).split(',').map((item) => item.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else {
      data[key] = value;
    }
  }
  return { data, body: match[2].trim() };
}

function loadDocs() {
  const file = path.join(CONTENT_DIR, 'docs.md');
  const { data, body } = parseFrontMatter(fs.readFileSync(file, 'utf8'), 'content/docs.md');
  return {
    ...data,
    title: data.title || 'vrtIQ documentation',
    description: data.description || SITE_DESCRIPTION,
    updated: data.updated || SITE_UPDATED_FALLBACK,
    body,
    wordCount: wordCount(body),
    minutes: readingMinutes(body),
  };
}

function loadPosts() {
  if (!fs.existsSync(BLOG_CONTENT_DIR)) return [];
  const posts = fs.readdirSync(BLOG_CONTENT_DIR)
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const raw = fs.readFileSync(path.join(BLOG_CONTENT_DIR, name), 'utf8');
      const { data, body } = parseFrontMatter(raw, `content/blog/${name}`);
      const slug = data.slug || name.replace(/\.md$/, '');
      for (const required of ['title', 'description', 'date', 'category']) {
        if (!data[required]) throw new Error(`Missing "${required}" in content/blog/${name}`);
      }
      const tags = Array.isArray(data.tags) ? data.tags : String(data.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean);
      return {
        ...data,
        slug,
        tags,
        body,
        updated: data.updated || data.date,
        url: `/blog/${slug}/`,
        cover: data.cover || DEFAULT_OG_IMAGE,
        coverAlt: data.coverAlt || data.title,
        coverWidth: Number(data.coverWidth) || DEFAULT_OG_WIDTH,
        coverHeight: Number(data.coverHeight) || DEFAULT_OG_HEIGHT,
        wordCount: wordCount(body),
        minutes: readingMinutes(body),
      };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.slug.localeCompare(b.slug));
  return posts;
}

// ---------------------------------------------------------------------------
// 3. Markdown renderer
// ---------------------------------------------------------------------------

function safeHref(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (/^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(url)) return url;
  return '#';
}

function renderEmphasis(text) {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
}

/**
 * Render inline Markdown (code spans, links, bold, italic). Code spans and
 * links are swapped for placeholder tokens first so their contents are never
 * changed by the emphasis rules.
 */
function renderInline(source) {
  const tokens = [];
  const stash = (html) => {
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  };
  const restore = (text) => text.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)] ?? '');

  let text = escapeHtml(source);
  text = text.replace(/`([^`]+)`/g, (_, code) => stash(`<code>${code}</code>`));
  text = text.replace(/\[([^\]]+)\]\(([^\s)]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, label, url, title) => {
    const href = safeHref(url);
    if (href === '#') return label;
    const external = /^https?:\/\//i.test(href) && !href.startsWith(SITE_ORIGIN);
    const titleAttr = title ? ` title="${title}"` : '';
    const relAttr = external ? ' rel="noopener"' : '';
    return stash(`<a href="${escapeHtml(href)}"${titleAttr}${relAttr}>${renderEmphasis(label)}</a>`);
  });
  return restore(renderEmphasis(text));
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function startsBlock(lines, index) {
  const line = lines[index];
  if (!line || !line.trim()) return true;
  if (/^```/.test(line)) return true;
  if (/^#{2,4}\s+/.test(line)) return true;
  if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) return true;
  if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) return true;
  return false;
}

/**
 * Render the block Markdown used by the docs and blog. It supports headings,
 * paragraphs, lists, fenced code, tables, blockquotes, links, and emphasis.
 * Headings h2 and h3 are collected in `toc` so pages can show "On this page".
 */
function renderMarkdown(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const toc = [];
  const usedIds = new Map();
  const out = [];
  let i = 0;

  const uniqueId = (text) => {
    const base = slugify(plainText(text));
    const count = usedIds.get(base) || 0;
    usedIds.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  };

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block.
    const fence = line.match(/^```([a-zA-Z0-9-]*)\s*$/);
    if (fence) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      const langClass = fence[1] ? ` class="language-${escapeHtml(fence[1])}"` : '';
      out.push(`<pre><code${langClass}>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    // Headings h2-h4. Only h2 and h3 go in the table of contents.
    const heading = line.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      const rawTitle = heading[2];
      const id = uniqueId(rawTitle);
      const label = plainText(rawTitle);
      if (level <= 3) toc.push({ level, id, label });
      out.push(`<h${level} id="${id}">${renderInline(rawTitle)}<a class="heading-anchor" href="#${id}" aria-label="Link to ${escapeHtml(label)}">#</a></h${level}>`);
      i += 1;
      continue;
    }

    // Horizontal rule.
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push('<hr />');
      i += 1;
      continue;
    }

    // Table.
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const head = headers.map((cell) => `<th scope="col">${renderInline(cell)}</th>`).join('');
      const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`).join('\n');
      out.push(`<div class="table-scroll" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
      continue;
    }

    // Blockquote. Render the inner lines as normal blocks.
    if (/^\s*>\s?/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${renderMarkdown(quoted.join('\n')).html}</blockquote>`);
      continue;
    }

    // Unordered or ordered list.
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      const tag = unordered ? 'ul' : 'ol';
      const pattern = unordered ? /^\s*[-*+]\s+(.+)$/ : /^\s*\d+[.)]\s+(.+)$/;
      const items = [];
      while (i < lines.length) {
        const item = lines[i].match(pattern);
        if (!item) break;
        items.push(`<li>${renderInline(item[1].trim())}</li>`);
        i += 1;
      }
      out.push(`<${tag}>${items.join('\n')}</${tag}>`);
      continue;
    }

    // Paragraph: join wrapped lines until a blank line or another block.
    const paragraph = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    out.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
  }

  return { html: out.join('\n'), toc };
}

function extractFaq(body) {
  const section = String(body).split(/^## FAQ\s*$/m)[1]?.split(/^## /m)[0] || '';
  const faq = [];
  // Questions are h3 headings; each answer runs until the next h3 or the end.
  const matches = section.matchAll(/^### (.+)\r?\n([\s\S]*?)(?=^### |(?![\s\S]))/gm);
  for (const match of matches) {
    const answer = plainText(match[2]);
    if (answer) faq.push({ question: plainText(match[1]), answer });
  }
  return faq;
}

// ---------------------------------------------------------------------------
// 4. Shared layout, navigation, and structured data
// ---------------------------------------------------------------------------

const ORGANIZATION_NODE = {
  '@type': 'Organization',
  '@id': `${SITE_ORIGIN}/#organization`,
  name: SITE_NAME,
  url: `${SITE_ORIGIN}/`,
  logo: {
    '@type': 'ImageObject',
    url: `${SITE_ORIGIN}/pwa-512x512.png`,
    width: 512,
    height: 512,
  },
  description: SITE_DESCRIPTION,
};

const WEBSITE_NODE = {
  '@type': 'WebSite',
  '@id': `${SITE_ORIGIN}/#website`,
  name: SITE_NAME,
  url: `${SITE_ORIGIN}/`,
  description: SITE_DESCRIPTION,
  inLanguage: 'en',
  publisher: { '@id': `${SITE_ORIGIN}/#organization` },
};

function softwareApplicationNode() {
  return {
    '@type': 'WebApplication',
    '@id': `${SITE_ORIGIN}/#app`,
    name: 'vrtIQ — Lift Wait Times',
    url: `${SITE_ORIGIN}/app/`,
    description: 'Live lift wait times, arrival forecasts, snow reports, and reachable next-lift suggestions for skiers and snowboarders.',
    applicationCategory: 'SportsApplication',
    applicationSubCategory: 'Ski resort conditions',
    operatingSystem: 'Web, iOS, Android',
    browserRequirements: 'Requires JavaScript. Works as an installable PWA.',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    featureList: [
      'Live lift wait times',
      'Predicted arrival waits',
      'Snow and weather context',
      'Reachable next-lift routing',
      'Offline saved board',
      'Hands-free voice cues with offline neural voices',
      'Dark mode and battery saver',
    ],
    publisher: { '@id': `${SITE_ORIGIN}/#organization` },
  };
}

function breadcrumbNode(items, pageUrl) {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${pageUrl}#breadcrumb`,
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      ...(item.path ? { item: absoluteUrl(item.path) } : {}),
    })),
  };
}

function serializeJsonLd(nodes) {
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes });
  return json.replace(/</g, '\\u003c');
}

function renderBreadcrumbs(items, testId = 'breadcrumbs') {
  const parts = items.map((item, index) => {
    const isLast = index === items.length - 1;
    const label = isLast
      ? `<span aria-current="page">${escapeHtml(item.name)}</span>`
      : `<a href="${escapeHtml(item.path)}">${escapeHtml(item.name)}</a>`;
    return `${label}${isLast ? '' : '<span class="crumb-sep" aria-hidden="true">/</span>'}`;
  });
  return `<nav class="breadcrumbs" aria-label="Breadcrumb" data-testid="${testId}">${parts.join('')}</nav>`;
}

function renderHead({
  seoTitle,
  description,
  canonicalPath,
  markdownPath = '',
  ogType = 'website',
  ogImage = DEFAULT_OG_IMAGE,
  ogImageWidth = DEFAULT_OG_WIDTH,
  ogImageHeight = DEFAULT_OG_HEIGHT,
  ogImageAlt = 'vrtIQ — live lift wait times and snow reports',
  noindex = false,
  publishedTime = '',
  modifiedTime = '',
  section = '',
  tags = [],
  jsonLd = [],
  extraHead = '',
}) {
  const canonical = canonicalPath ? absoluteUrl(canonicalPath) : '';
  const imageUrl = absoluteUrl(ogImage);
  const robots = noindex
    ? 'noindex, follow'
    : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
  const articleMeta = ogType === 'article'
    ? [
        publishedTime ? `<meta property="article:published_time" content="${escapeHtml(publishedTime)}" />` : '',
        modifiedTime ? `<meta property="article:modified_time" content="${escapeHtml(modifiedTime)}" />` : '',
        section ? `<meta property="article:section" content="${escapeHtml(section)}" />` : '',
        ...tags.map((tag) => `<meta property="article:tag" content="${escapeHtml(tag)}" />`),
        `<meta name="author" content="${escapeHtml(AUTHOR_NAME)}" />`,
      ].filter(Boolean).join('\n    ')
    : '';
  return `    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>${escapeHtml(seoTitle)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <meta name="robots" content="${robots}" />
    ${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}" />` : ''}
    <meta name="theme-color" content="#0F172A" />
    <meta name="color-scheme" content="light" />
    <meta property="og:type" content="${escapeHtml(ogType)}" />
    <meta property="og:site_name" content="${SITE_NAME}" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="${escapeHtml(seoTitle)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    ${canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}" />` : ''}
    <meta property="og:image" content="${escapeHtml(imageUrl)}" />
    <meta property="og:image:width" content="${ogImageWidth}" />
    <meta property="og:image:height" content="${ogImageHeight}" />
    <meta property="og:image:alt" content="${escapeHtml(ogImageAlt)}" />
    ${articleMeta}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(seoTitle)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(imageUrl)}" />
    <meta name="twitter:image:alt" content="${escapeHtml(ogImageAlt)}" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/png" sizes="192x192" href="/pwa-192x192.png" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="preload" as="font" type="font/woff2" href="/assets/fonts/inter-latin-var.woff2" crossorigin />
    <link rel="preload" as="font" type="font/woff2" href="/assets/fonts/space-grotesk-latin-var.woff2" crossorigin />
    <link rel="stylesheet" href="/styles.css" />
    <link rel="stylesheet" href="/content.css" />
    <link rel="alternate" type="application/rss+xml" title="vrtIQ Field Notes" href="${SITE_ORIGIN}/feed.xml" />
    ${markdownPath ? `<link rel="alternate" type="text/markdown" href="${escapeHtml(absoluteUrl(markdownPath))}" title="Markdown version" />` : ''}
    ${jsonLd.length ? `<script type="application/ld+json">${serializeJsonLd(jsonLd)}</script>` : ''}
    ${extraHead}`;
}

function renderFooter() {
  return `    <footer class="site-footer">
      <div class="container footer-wrap">
        <div class="footer-brand">
          <a class="brand brand-dark" href="/" aria-label="vrtIQ home">
            <img src="/favicon.svg" alt="" width="32" height="32" />
            <span>vrtIQ</span>
          </a>
          <p>${SITE_TAGLINE}</p>
        </div>
        <nav class="footer-links" aria-label="Footer">
          <a href="/app/">Open the app</a>
          <a href="/blog/">Blog</a>
          <a href="/privacy.html">Privacy</a>
          <a href="/app/admin">Mountain staff</a>
          <a href="/contact.html">Contact</a>
        </nav>
        <p class="footer-copy">© 2026 vrtIQ</p>
      </div>
    </footer>`;
}

function renderHeader() {
  return `    <header class="site-header">
      <div class="container nav-wrap">
        <a class="brand" href="/" aria-label="vrtIQ home">
          <img src="/favicon.svg" alt="" width="36" height="36" />
          <span>vrtIQ</span>
        </a>
        <nav class="content-nav" aria-label="Site">
          <a href="/">Home</a>
          <a class="btn btn-small btn-primary" href="/app/">Open the app</a>
        </nav>
      </div>
    </header>`;
}

function pageShell({ head, bodyTestId, body }) {
  return `<!doctype html>
<html lang="en">
  <head>
${head}
  </head>
  <body data-testid="${escapeHtml(bodyTestId)}">
    <a class="skip-link" href="#main">Skip to content</a>
${renderHeader()}
${body}
${renderFooter()}
  </body>
</html>
`;
}

// ---------------------------------------------------------------------------
// 5. Blog cards, blog index, and blog posts
// ---------------------------------------------------------------------------

function renderPostMeta(post) {
  return `<p class="post-meta">
      <span class="post-category">${escapeHtml(post.category)}</span>
      <span aria-hidden="true">·</span>
      <time datetime="${escapeHtml(post.date)}">${escapeHtml(formatDate(post.date))}</time>
      <span aria-hidden="true">·</span>
      <span>${post.minutes} min read</span>
    </p>`;
}

function renderFeaturedCard(post) {
  return `<article class="featured-post" data-testid="blog-featured-post">
      <a class="featured-post-cover" href="${post.url}" tabindex="-1" aria-hidden="true">
        <img src="${escapeHtml(post.cover)}" alt="" width="${post.coverWidth}" height="${post.coverHeight}" fetchpriority="high" decoding="async" />
      </a>
      <div class="featured-post-body">
        ${renderPostMeta(post)}
        <h2><a href="${post.url}">${escapeHtml(post.title)}</a></h2>
        <p class="featured-post-dek">${escapeHtml(post.description)}</p>
        <a class="post-card-link" href="${post.url}" aria-label="Read ${escapeHtml(post.title)}">Read the note <span aria-hidden="true">→</span></a>
      </div>
    </article>`;
}

function renderPostCard(post, headingLevel = 'h3') {
  return `<article class="post-card" data-testid="blog-post-card">
      <a class="post-card-cover" href="${post.url}" tabindex="-1" aria-hidden="true">
        <img src="${escapeHtml(post.cover)}" alt="" width="${post.coverWidth}" height="${post.coverHeight}" loading="lazy" decoding="async" />
      </a>
      <div class="post-card-body">
        ${renderPostMeta(post)}
        <${headingLevel} class="post-card-title"><a href="${post.url}">${escapeHtml(post.title)}</a></${headingLevel}>
        <p>${escapeHtml(post.description)}</p>
        <a class="post-card-link" href="${post.url}" aria-label="Read ${escapeHtml(post.title)}">Read the note <span aria-hidden="true">→</span></a>
      </div>
    </article>`;
}

function renderBlogIndexMarkdown(posts, latestDate) {
  const lines = [
    '# Field notes from vrtIQ',
    '',
    '> Practical writing about lift lines, snow, cold hands, and the quiet engineering behind a good ski day.',
    '',
    `Canonical: ${SITE_ORIGIN}/blog/`,
    `Updated: ${formatDate(latestDate, 'long')}`,
    '',
  ];
  for (const post of posts) {
    lines.push(`## ${post.title}`, '', `${formatDate(post.date, 'long')} · ${post.category} · ${post.minutes} min read`, '', post.description, '', `Read: ${SITE_ORIGIN}${post.url}`, `Markdown: ${SITE_ORIGIN}${post.url}index.md`, '');
  }
  return `${lines.join('\n').trim()}\n`;
}

function buildBlogIndex(posts) {
  const latestDate = posts[0]?.updated || SITE_UPDATED_FALLBACK;
  const pageUrl = `${SITE_ORIGIN}/blog/`;
  const seoTitle = 'Field notes — practical writing about ski days | vrtIQ';
  const description = 'Practical notes from vrtIQ about lift lines, snow, cold-weather days with no signal, chairlift sensors, and reading mountain data without being fooled.';
  const [featured, ...rest] = posts;
  const markdown = renderBlogIndexMarkdown(posts, latestDate);

  const jsonLd = [
    ORGANIZATION_NODE,
    WEBSITE_NODE,
    {
      '@type': 'CollectionPage',
      '@id': `${pageUrl}#webpage`,
      url: pageUrl,
      name: 'Field notes from vrtIQ',
      description,
      isPartOf: { '@id': `${SITE_ORIGIN}/#website` },
      about: { '@id': `${SITE_ORIGIN}/#app` },
      inLanguage: 'en',
      dateModified: latestDate,
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
    },
    {
      '@type': 'Blog',
      '@id': `${pageUrl}#blog`,
      name: 'vrtIQ Field Notes',
      description,
      url: pageUrl,
      publisher: { '@id': `${SITE_ORIGIN}/#organization` },
      blogPost: posts.map((post) => ({
        '@type': 'BlogPosting',
        '@id': `${SITE_ORIGIN}${post.url}#article`,
        headline: post.title,
        url: `${SITE_ORIGIN}${post.url}`,
        datePublished: post.date,
        dateModified: post.updated,
      })),
    },
    breadcrumbNode([
      { name: 'Home', path: '/' },
      { name: 'Field notes', path: '/blog/' },
    ], pageUrl),
  ];

  const head = renderHead({
    seoTitle,
    description,
    canonicalPath: '/blog/',
    markdownPath: '/blog/index.md',
    ogImage: featured?.cover || DEFAULT_OG_IMAGE,
    ogImageWidth: featured?.coverWidth || DEFAULT_OG_WIDTH,
    ogImageHeight: featured?.coverHeight || DEFAULT_OG_HEIGHT,
    ogImageAlt: featured?.coverAlt || 'vrtIQ Field Notes',
    modifiedTime: latestDate,
    jsonLd,
  });

  const body = `    <main id="main">
      <section class="journal-hero">
        <div class="container">
          ${renderBreadcrumbs([{ name: 'Home', path: '/' }, { name: 'Field notes' }])}
          <p class="eyebrow">Field notes</p>
          <h1>Notes from the mountain.</h1>
          <p class="journal-lede">Practical writing about lift lines, snow, cold hands, and the quiet engineering behind a good ski day. No hype, no hard sell, and nothing that wastes your time in line.</p>
          <p class="journal-count">${posts.length} article${posts.length === 1 ? '' : 's'} · Updated <time datetime="${escapeHtml(latestDate)}">${escapeHtml(formatDate(latestDate, 'long'))}</time></p>
        </div>
      </section>

      <section class="journal-list" aria-label="Articles">
        <div class="container">
          ${featured ? renderFeaturedCard(featured) : '<p class="journal-empty">The first field notes are on their way.</p>'}
          ${rest.length ? `<div class="post-grid">\n${rest.map((post) => renderPostCard(post)).join('\n')}\n</div>` : ''}
          <div class="journal-foot">
            <p>New notes are published every week or so. Follow along with the <a href="/feed.xml">RSS feed</a>.</p>
            <a class="btn btn-dark" href="/app/">Open the live board</a>
          </div>
        </div>
      </section>
    </main>`;

  const html = pageShell({ head, bodyTestId: 'blog-page', body });
  return { html, markdown, head };
}

function buildBlogPost(post, allPosts) {
  const pageUrl = `${SITE_ORIGIN}${post.url}`;
  const imageUrl = absoluteUrl(post.cover);
  const seoTitle = `${post.title} | vrtIQ Field Notes`;
  const rendered = renderMarkdown(post.body);
  const related = allPosts.filter((item) => item.slug !== post.slug).slice(0, 3);
  const keywords = [post.category, ...post.tags].join(', ');

  const articleNode = {
    '@type': 'BlogPosting',
    '@id': `${pageUrl}#article`,
    headline: post.title,
    description: post.description,
    image: {
      '@type': 'ImageObject',
      url: imageUrl,
      width: post.coverWidth,
      height: post.coverHeight,
    },
    datePublished: post.date,
    dateModified: post.updated,
    author: { '@type': 'Organization', name: AUTHOR_NAME, url: `${SITE_ORIGIN}/` },
    publisher: { '@id': `${SITE_ORIGIN}/#organization` },
    mainEntityOfPage: { '@id': `${pageUrl}#webpage` },
    url: pageUrl,
    articleSection: post.category,
    keywords,
    wordCount: post.wordCount,
    timeRequired: `PT${post.minutes}M`,
    inLanguage: 'en',
    isAccessibleForFree: true,
  };

  const jsonLd = [
    ORGANIZATION_NODE,
    WEBSITE_NODE,
    {
      '@type': 'WebPage',
      '@id': `${pageUrl}#webpage`,
      url: pageUrl,
      name: post.title,
      description: post.description,
      isPartOf: { '@id': `${SITE_ORIGIN}/#website` },
      primaryImageOfPage: imageUrl,
      datePublished: post.date,
      dateModified: post.updated,
      inLanguage: 'en',
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
    },
    articleNode,
    breadcrumbNode([
      { name: 'Home', path: '/' },
      { name: 'Field notes', path: '/blog/' },
      { name: post.title, path: post.url },
    ], pageUrl),
  ];

  const head = renderHead({
    seoTitle,
    description: post.description,
    canonicalPath: post.url,
    markdownPath: `${post.url}index.md`,
    ogType: 'article',
    ogImage: post.cover,
    ogImageWidth: post.coverWidth,
    ogImageHeight: post.coverHeight,
    ogImageAlt: post.coverAlt,
    publishedTime: post.date,
    modifiedTime: post.updated,
    section: post.category,
    tags: post.tags,
    jsonLd,
  });

  const markdownLines = [
    `# ${post.title}`,
    '',
    `> ${post.description}`,
    '',
    `Canonical: ${pageUrl}`,
    `Published: ${formatDate(post.date, 'long')} · Updated: ${formatDate(post.updated, 'long')}`,
    `Author: ${AUTHOR_NAME} · Category: ${post.category} · ${post.minutes} min read`,
    '',
    post.body,
    '',
  ];

  const tocHtml = rendered.toc.length > 0
    ? `<details class="post-toc-mobile">
          <summary>In this note</summary>
          <ol>${rendered.toc.filter((item) => item.level === 2).map((item) => `<li><a href="#${item.id}">${escapeHtml(item.label)}</a></li>`).join('')}</ol>
        </details>`
    : '';

  const body = `    <main id="main" class="journal-post">
      <article itemscope itemtype="https://schema.org/BlogPosting">
        <header class="container post-header">
          ${renderBreadcrumbs([{ name: 'Home', path: '/' }, { name: 'Field notes', path: '/blog/' }, { name: post.title }])}
          ${renderPostMeta(post)}
          <h1 itemprop="headline">${escapeHtml(post.title)}</h1>
          <p class="post-dek" itemprop="description">${escapeHtml(post.description)}</p>
          <p class="post-byline">By <span itemprop="author">${AUTHOR_NAME}</span> · Published <time datetime="${escapeHtml(post.date)}" itemprop="datePublished">${escapeHtml(formatDate(post.date, 'long'))}</time>${post.updated !== post.date ? ` · Updated <time datetime="${escapeHtml(post.updated)}" itemprop="dateModified">${escapeHtml(formatDate(post.updated, 'long'))}</time>` : ''}</p>
          ${tocHtml}
        </header>
        <figure class="container post-cover">
          <img src="${escapeHtml(post.cover)}" alt="${escapeHtml(post.coverAlt)}" width="${post.coverWidth}" height="${post.coverHeight}" fetchpriority="high" decoding="async" itemprop="image" />
        </figure>
        <div class="container">
          <div class="post-body" itemprop="articleBody">
${rendered.html}
          </div>
          <footer class="post-footer">
            <div class="author-note">
              <img src="/favicon.svg" alt="" width="36" height="36" />
              <p><strong>Written by the vrtIQ team.</strong> We build a free lift-wait app for skiers and snowboarders. Field notes are about the mountain first: what we learn, what we get wrong, and what is worth knowing before the next run.</p>
            </div>
            ${related.length ? `<section class="related-posts" aria-labelledby="related-title">
              <div class="related-head">
                <h2 id="related-title">More field notes</h2>
                <a class="text-link" href="/blog/">All articles <span aria-hidden="true">→</span></a>
              </div>
              <div class="post-grid post-grid-compact">
${related.map((item) => renderPostCard(item, 'h3')).join('\n')}
              </div>
            </section>` : ''}
          </footer>
        </div>
      </article>
    </main>`;

  const html = pageShell({ head, bodyTestId: 'blog-post-page', body });
  return { html, markdown: `${markdownLines.join('\n')}\n`, head };
}

// ---------------------------------------------------------------------------
// 6. Private documentation bundle and local guide pages
// ---------------------------------------------------------------------------

function buildPrivateDocs(docs) {
  const rendered = renderMarkdown(docs.body);
  const faq = extractFaq(docs.body);
  const markdown = [
    '# ' + docs.title,
    '',
    '> ' + docs.description,
    '',
    'Updated: ' + formatDate(docs.updated, 'long'),
    'Visibility: Internal. Super-admin access only. Do not publish.',
    '',
    docs.body,
    '',
  ].join('\n');

  return {
    title: docs.title,
    description: docs.description,
    updated: docs.updated,
    visibility: 'internal',
    html: '<h1>' + escapeHtml(docs.title) + '</h1>\n' + rendered.html,
    toc: rendered.toc,
    faq,
    markdown,
    openapi: JSON.parse(buildOpenApi()),
    generated_at: new Date().toISOString(),
  };
}

// The launch guides cover Alpental and Summit at Snoqualmie-West. These
// static guides add local search coverage without exposing live API data.
const LOCAL_GUIDE_PAGES = [
  {
    file: 'alpental-lift-wait-times.html',
    path: '/alpental-lift-wait-times.html',
    seoTitle: 'Alpental lift wait times and snow guide | vrtIQ',
    description: 'Plan a better Alpental ski day. See which chairs to check, how to read lift waits and snow, and when to move to the next lift.',
    updated: '2026-12-19',
    eyebrow: 'Local guide · Alpental',
    title: 'Alpental lift wait times without the guesswork',
    lede: 'Alpental packs steep terrain and a busy base area into a small footprint. A few minutes of planning at the car or the top of the chair can save a long wait.',
    cta: 'Open the live Alpental board',
    appHref: '/app/',
    body: [
      'Alpental has five chairlifts and one magic carpet: Armstrong Express, Chair 2 (Edelweiss), International, Sessel, St. Bernard, and Alpental Magic. Lift status, snow, and waits can change fast, so check the board before you commit to a base area.',
      '',
      '## What to check before you ride',
      '',
      '- **Open chairs and status:** the Lifts tab lists open lifts first and folds closed lifts at the bottom. A closed or held lift is never shown as a zero-minute wait.',
      '- **Live readings vs. forecasts:** each lift card labels a live rider reading or a forecast. A live reading shows when it was updated and a confidence score; a forecast says it is a forecast.',
      '- **Wait and arrival time:** every open lift card shows the wait estimate and a line for the wait expected when you reach the bottom.',
      '- **Snow and wind:** new snow brings people up. Wind can put exposed chairs on hold. Each lift card shows new snow, base depth, surface conditions, and wind.',
      '- **Ride time:** each lift card shows the published ride time and, when riders have timed that lift in the last 30 days, the current median from app rides.',
      '- **Your next chair:** routing follows open connections. At a glance shows one big best lift; tap the card to change the goal from best overall and most vertical to green, blue, black, double-black, terrain park, or shortest lines.',
      '- **Voice and offline:** voice cues read the next-lift call at the top of the chair with Heart or Michael neural voices that work offline. If service drops, At a glance shows an Offline pill with the time the board was saved.',
      '',
      '## The lifts at Alpental',
      '',
      '| Lift | Type | Vertical | Published ride time | Why it matters |',
      '| --- | --- | --- | --- | --- |',
      '| Armstrong Express | High-speed quad (4 seats) | 1,260 ft | 4.7 min | The main upper-mountain workhorse on busy days; 2,400 riders per hour |',
      '| Chair 2 (Edelweiss) | Fixed-grip triple (3 seats) | 1,100 ft | 6.0 min | A quieter step up when the main line grows; 1,395 riders per hour |',
      '| International | Fixed-grip triple (3 seats) | 1,345 ft | 7.8 min | Direct access to expert terrain and the back bowls; 1,356 riders per hour |',
      '| Sessel | Fixed-grip triple (3 seats) | 590 ft | 4.5 min | Short access lift near International; 1,800 riders per hour |',
      '| St. Bernard | Fixed-grip double (2 seats) | 212 ft | 1.8 min | Short beginner option near the base; 1,200 riders per hour |',
      '| Alpental Magic | Magic carpet | 33 ft | 1.0 min | Beginner learning area; 600 riders per hour |',
      '',
      'Published ride times come from resort lift facts. The current time, when shown, is the median of the latest app rides on that lift in the last 30 days.',
      '',
      '## A simple Alpental plan',
      '',
      '1. Check the live board before you leave the lot. Lifts shows every chair and its status; Resorts compares Alpental with Summit at Snoqualmie-West.',
      '2. Open At a glance for one big recommendation. Tap the best-lift card to pick the goal that fits the day: best overall, most vertical, green runs, blue runs, black diamonds, double black diamonds, terrain park, or shortest lines.',
      '3. If the main base line is long, look at the next reachable chair instead of waiting. Pin the lifts you care about so they stay together and can send an alert when a wait spikes.',
      '4. Recheck after lunch. Crowds move in waves, and a line that was 20 minutes at 10 a.m. can be gone by 1 p.m.',
      '',
      '## FAQ',
      '',
      '### Does vrtIQ show live lift waits at Alpental?',
      '',
      'vrtIQ shows measured waits when fresh app readings are available and labels forecasts as forecasts. It never treats a closed lift as a zero-minute wait.',
      '',
      '### How does vrtIQ show lift ride times?',
      '',
      'Each lift card lists the published ride time, such as 4.7 minutes for Armstrong Express and 7.8 minutes for International. When riders have timed that lift in the last 30 days, the card also shows the current median from app rides and the sample count.',
      '',
      '### Do I need an account to check Alpental waits?',
      '',
      'No. The rider app is free, has no sign-up and no ads, and works in a browser or installed on your phone. The last saved board stays available offline, with the time it was saved.',
      '',
      '### Is vrtIQ an official Alpental or Summit at Snoqualmie service?',
      '',
      'No. vrtIQ is an independent guide. Always follow resort signs, patrol instructions, and lift operator directions.',
      '',
      '### Where can I see the other local guide?',
      '',
      'Read the [Summit at Snoqualmie lift wait guide](/summit-at-snoqualmie-lift-wait-times.html).',
    ].join('\n'),
  },
  {
    file: 'summit-at-snoqualmie-lift-wait-times.html',
    path: '/summit-at-snoqualmie-lift-wait-times.html',
    seoTitle: 'Summit at Snoqualmie lift wait times | vrtIQ',
    description: 'Plan a Summit at Snoqualmie ski day at West. See lifts to watch, how to read waits and snow, and when to cross to Central.',
    updated: '2026-12-19',
    eyebrow: 'Local guide · Summit at Snoqualmie-West',
    title: 'Summit at Snoqualmie lift wait times, West first',
    lede: 'Summit at Snoqualmie-West has five chairlifts, three magic carpets, and an easy crossover to Central. Know which line to check before you pick a base.',
    cta: 'Open the live Summit at Snoqualmie board',
    appHref: '/app/',
    body: [
      'The West area has five chairlifts and three magic carpets. The chairs are Dodge Ridge, Julie\'s, Wildside, Pacific Crest, and Little Thunder. The magic carpets are West Lower Carpet, West Middle Carpet, and West Upper Carpet. Each chair serves a different part of the hill, and the Wildside crossover can connect you to Central when it is open.',
      '',
      '## What to check before you ride',
      '',
      '- **Open chairs and status:** the Lifts tab shows open lifts first and folds closed lifts at the bottom. Holds are labeled, including wind holds, and a held or closed lift is never shown as a zero-minute wait.',
      '- **Live readings vs. forecasts:** each lift card labels a live rider reading or a forecast, with the update time and a confidence score on live readings.',
      '- **Wait and arrival time:** each open lift card shows the wait estimate and the wait expected when you reach the bottom.',
      '- **New snow and wind:** the Lifts and Resorts tabs show new snow, base depth, surface conditions, and wind. Wind can put exposed chairs on hold.',
      '- **Ride time:** each lift card lists the published ride time and, when riders have timed that lift in the last 30 days, the current median from app rides.',
      '- **Connections:** from Wildside, the app only suggests Central lifts when the West-to-Central crossover is open.',
      '- **Goals, voice, and offline:** tap the best-lift card on At a glance to change the routing goal. Voice cues read the next-lift call with offline Heart or Michael neural voices. If service drops, the last saved board stays available with the time it was saved.',
      '',
      '## The lifts at Summit at Snoqualmie-West',
      '',
      '| Lift | Type | Vertical | Published ride time | Why it matters |',
      '| --- | --- | --- | --- | --- |',
      '| Dodge Ridge | Fixed-grip double (2 seats) | 575 ft | 8.3 min | A quiet West chair and a good first check in the morning; 1,400 riders per hour |',
      '| Julie\'s | Fixed-grip double (2 seats) | 287 ft | 3.5 min | A central West chair with a wide spread of terrain; 1,400 riders per hour |',
      '| Wildside | Fixed-grip quad (4 seats) | 660 ft | 5.3 min | New for 2024-25 with easier access and less traversing; gateway to the West-to-Central crossover when open; 1,943 riders per hour |',
      '| Pacific Crest | Fixed-grip quad (4 seats) | 695 ft | 7.7 min | A long West lap with strong snow exposure; 2,400 riders per hour |',
      '| Little Thunder | Fixed-grip quad (4 seats) | 230 ft | 4.2 min | Short beginner chair near the base; 2,000 riders per hour |',
      '| West Lower Carpet | Magic carpet | 23 ft | 1.0 min | Beginner learning area; 600 riders per hour |',
      '| West Middle Carpet | Magic carpet | 16 ft | 1.0 min | Beginner learning area; 600 riders per hour |',
      '| West Upper Carpet | Magic carpet | 16 ft | 1.0 min | Beginner learning area; 600 riders per hour |',
      '',
      'Published ride times come from resort lift facts. The current time, when shown, is the median of the latest app rides on that lift in the last 30 days.',
      '',
      '## A simple West plan',
      '',
      '1. Check the live board before you park. Resorts compares West and Alpental side by side; Lifts shows every chair and its status.',
      '2. Open At a glance for one big recommendation. Tap the best-lift card to switch goals, from best overall and most vertical to terrain-park or shortest-lines picks.',
      '3. Look at wait plus ride time, not wait alone. A longer chair can still be the faster route.',
      '4. If Wildside is crowded and you want Central, check that the crossover is open first. After lunch, recheck the board; lines often shorten as morning riders leave.',
      '',
      '## FAQ',
      '',
      '### Does vrtIQ cover Summit at Snoqualmie-West?',
      '',
      'Yes. vrtIQ covers Summit at Snoqualmie-West and Alpental first, with lift waits, forecasts, snow, status, and reachable next-lift routing.',
      '',
      '### Can vrtIQ suggest Central lifts from West?',
      '',
      'Only when the Wildside crossover is open. If the connection is closed, the app keeps suggestions within West.',
      '',
      '### How many lifts does vrtIQ track at West?',
      '',
      'Eight: five chairlifts (Dodge Ridge, Julie\'s, Wildside, Pacific Crest, and Little Thunder) and three magic carpets (West Lower, West Middle, and West Upper).',
      '',
      '### Do I need an account or a pass?',
      '',
      'No. vrtIQ is free and pass-agnostic. Riders never need an account, and the last board works offline.',
      '',
      '### Where can I see the Alpental guide?',
      '',
      'Read the [Alpental lift wait guide](/alpental-lift-wait-times.html).',
    ].join('\n'),
  },
];

function buildLocalGuidePage(guide) {
  const pageUrl = absoluteUrl(guide.path);
  const rendered = renderMarkdown(guide.body);
  const faq = extractFaq(guide.body);
  const jsonLd = [
    ORGANIZATION_NODE,
    WEBSITE_NODE,
    {
      '@type': 'WebPage',
      '@id': pageUrl + '#webpage',
      url: pageUrl,
      name: guide.title,
      description: guide.description,
      isPartOf: { '@id': SITE_ORIGIN + '/#website' },
      about: { '@id': SITE_ORIGIN + '/#app' },
      dateModified: guide.updated,
      inLanguage: 'en',
      breadcrumb: { '@id': pageUrl + '#breadcrumb' },
    },
    breadcrumbNode([
      { name: 'Home', path: '/' },
      { name: guide.title, path: guide.path },
    ], pageUrl),
  ];
  if (faq.length > 0) {
    jsonLd.push({
      '@type': 'FAQPage',
      '@id': pageUrl + '#faq',
      mainEntity: faq.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: { '@type': 'Answer', text: item.answer },
      })),
    });
  }
  const head = renderHead({
    seoTitle: guide.seoTitle,
    description: guide.description,
    canonicalPath: guide.path,
    modifiedTime: guide.updated,
    jsonLd,
  });
  const body = [
    '    <main id="main">',
    '      <header class="doc-header">',
    '        <div class="container">',
    '          ' + renderBreadcrumbs([{ name: 'Home', path: '/' }, { name: guide.seoTitle.split(' | ')[0] }]),
    '          <p class="eyebrow">' + escapeHtml(guide.eyebrow) + '</p>',
    '          <h1>' + escapeHtml(guide.title) + '</h1>',
    '          <p class="doc-lede">' + escapeHtml(guide.lede) + '</p>',
    '        </div>',
    '      </header>',
    '      <div class="container">',
    '        <article class="doc-body local-guide-body">',
    rendered.html,
    '          <p class="local-guide-cta"><a class="btn btn-primary" href="' + escapeHtml(guide.appHref) + '">' + escapeHtml(guide.cta) + '</a></p>',
    '        </article>',
    '      </div>',
    '    </main>',
  ].join('\n');
  return pageShell({ head, bodyTestId: 'local-guide-page', body });
}

// ---------------------------------------------------------------------------
// 7. Landing page blog teaser
// ---------------------------------------------------------------------------

function renderLandingTeaser(posts) {
  const picks = posts.slice(0, 3);
  const cards = picks.map((post) => `        <article class="journal-teaser-card" data-testid="landing-blog-card">
          <a class="journal-teaser-cover" href="${post.url}" tabindex="-1" aria-hidden="true">
            <img src="${escapeHtml(post.cover)}" alt="" width="${post.coverWidth}" height="${post.coverHeight}" loading="lazy" decoding="async" />
          </a>
          <div class="journal-teaser-body">
            <p class="journal-teaser-meta"><span>${escapeHtml(post.category)}</span><span aria-hidden="true">·</span><time datetime="${escapeHtml(post.date)}">${escapeHtml(formatDate(post.date))}</time><span aria-hidden="true">·</span><span>${post.minutes} min read</span></p>
            <h3><a href="${post.url}">${escapeHtml(post.title)}</a></h3>
            <p>${escapeHtml(post.description)}</p>
            <span class="journal-teaser-more" aria-hidden="true">Read the note <span aria-hidden="true">→</span></span>
          </div>
        </article>`).join('\n');

  return `<!-- journal:start -->
      <section class="journal-band section" id="journal" aria-labelledby="journal-title" data-testid="landing-blog-teaser">
        <div class="container">
          <div class="journal-band-head">
            <div>
              <p class="eyebrow">Field notes</p>
              <h2 id="journal-title">Good reading for the lift line.</h2>
            </div>
            <div class="journal-band-copy">
              <p>Practical notes on lift lines, snow, cold hands, and the days when the bars drop. Written by the people who build vrtIQ, without the sales pitch.</p>
              <a class="text-link" href="/blog/">Browse all field notes <span aria-hidden="true">→</span></a>
            </div>
          </div>
          <div class="journal-teaser-grid">
${cards}
          </div>
        </div>
      </section>
      <!-- journal:end -->`;
}

function updateLandingTeaser(posts) {
  const file = path.join(LANDING_DIR, 'index.html');
  if (!fs.existsSync(file)) return false;
  const html = fs.readFileSync(file, 'utf8');
  if (!/<!-- journal:start -->[\s\S]*?<!-- journal:end -->/.test(html)) {
    console.warn('Landing teaser markers not found; skipped landing blog section.');
    return false;
  }
  const next = html.replace(/<!-- journal:start -->[\s\S]*?<!-- journal:end -->/, renderLandingTeaser(posts));
  fs.writeFileSync(file, next);
  return true;
}

// ---------------------------------------------------------------------------
// 8. Sitemap, robots.txt, RSS feed, and the 404 page
// ---------------------------------------------------------------------------

function sitemapEntry(pathname, lastmod, changefreq, priority) {
  return `  <url>
    <loc>${escapeXml(absoluteUrl(pathname))}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}

function buildSitemap(posts, docs, siteUpdated) {
  const latestPost = posts[0]?.updated || siteUpdated;
  const entries = [
    sitemapEntry('/', siteUpdated, 'weekly', '1.0'),
    sitemapEntry('/app/', siteUpdated, 'weekly', '0.9'),
    ...LOCAL_GUIDE_PAGES.map((guide) => sitemapEntry(guide.path, guide.updated, 'weekly', '0.8')),
    sitemapEntry('/blog/', latestPost, 'weekly', '0.8'),
    ...posts.map((post) => sitemapEntry(post.url, post.updated, 'monthly', '0.7')),
    sitemapEntry('/privacy.html', siteUpdated, 'yearly', '0.3'),
    sitemapEntry('/contact.html', siteUpdated, 'yearly', '0.3'),
  ];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + entries.join('\n') + '\n</urlset>\n';
}

function buildRobots() {
  const aiBots = [
    'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot',
    'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'CCBot',
  ];
  const privateRules = [
    'Disallow: /api/',
    'Disallow: /docs',
    'Disallow: /openapi.json',
    'Disallow: /llms.txt',
    'Disallow: /llms-full.txt',
    'Disallow: /app/admin',
    'Disallow: /app/login',
    'Disallow: /app/glance',
    'Disallow: /admin',
    'Disallow: /login',
  ];
  const groups = [
    '# vrtIQ robots.txt',
    '# Landing page, local guides, and Field notes are open to crawlers.',
    '# APIs, internal docs, and staff screens are closed to access and indexing.',
    '',
    'User-agent: *',
    'Allow: /',
    ...privateRules,
    '',
    '# AI search and assistant crawlers are welcome on public content only.',
    ...aiBots.flatMap((bot) => [
      'User-agent: ' + bot,
      'Allow: /',
      ...privateRules,
      '',
    ]),
    'Sitemap: ' + SITE_ORIGIN + '/sitemap.xml',
    '',
  ];
  return groups.join('\n');
}

function buildFeed(posts) {
  const latestDate = posts[0]?.updated || SITE_UPDATED_FALLBACK;
  const items = posts.map((post) => `    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${escapeXml(absoluteUrl(post.url))}</link>
      <guid isPermaLink="true">${escapeXml(absoluteUrl(post.url))}</guid>
      <pubDate>${escapeXml(rssDate(post.date))}</pubDate>
      <dc:creator>${escapeXml(AUTHOR_NAME)}</dc:creator>
      <category>${escapeXml(post.category)}</category>
      <description>${escapeXml(post.description)}</description>
    </item>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>vrtIQ Field Notes</title>
    <link>${SITE_ORIGIN}/blog/</link>
    <atom:link href="${SITE_ORIGIN}/feed.xml" rel="self" type="application/rss+xml" />
    <description>Practical writing about lift lines, snow, cold hands, and the quiet engineering behind a good ski day.</description>
    <language>en-us</language>
    <lastBuildDate>${escapeXml(rssDate(latestDate))}</lastBuildDate>
    <image>
      <url>${SITE_ORIGIN}/pwa-192x192.png</url>
      <title>vrtIQ Field Notes</title>
      <link>${SITE_ORIGIN}/blog/</link>
    </image>
${items}
  </channel>
</rss>
`;
}

// ---------------------------------------------------------------------------
// 9. 404 page
// ---------------------------------------------------------------------------

function buildNotFoundPage() {
  const head = renderHead({
    seoTitle: 'Page not found | vrtIQ',
    description: 'The page you asked for does not exist. Go back to vrtIQ, open the live lift board, or read the Field notes blog.',
    canonicalPath: '',
    noindex: true,
  });
  const redirectScript = [
    '    <script>',
    '      // Old app bookmarks from when vrtIQ lived at the site root still redirect.',
    '      (function () {',
    '        var p = window.location.pathname;',
    "        var old = ['/admin', '/glance', '/login', '/lifts', '/privacy'];",
    '        for (var i = 0; i < old.length; i += 1) {',
    "          if (p === old[i] || p.indexOf(old[i] + '/') === 0) {",
    "            window.location.replace('/app' + p + window.location.search + window.location.hash);",
    '            return;',
    '          }',
    '        }',
    "        if (p === '/app' || p.indexOf('/app/') === 0) {",
    "          window.location.replace('/app/' + window.location.search + window.location.hash);",
    '        }',
    '      })();',
    '    </script>',
  ].join('\n');
  const body = [
    '    <main id="main" class="error-page">',
    '      <div class="container error-wrap">',
    '        <p class="eyebrow">404</p>',
    '        <h1>This trail does not exist.</h1>',
    '        <p>The page may have moved, or the link has a small typo. Pick a marked route below.</p>',
    '        <div class="error-actions">',
    '          <a class="btn btn-primary" href="/">Back to vrtIQ</a>',
    '          <a class="btn btn-outline-dark" href="/app/">Open the app</a>',
    '        </div>',
    '      </div>',
    '    </main>',
  ].join('\n');
  return pageShell({
    head: head + '\n' + redirectScript,
    bodyTestId: 'not-found-page',
    body,
  });
}

// ---------------------------------------------------------------------------
// 10. OpenAPI 3.1 description of the locked API (super-admin docs only)
// ---------------------------------------------------------------------------

function buildOpenApi() {
  const json = (schema) => ({ 'application/json': { schema } });
  const errorResponse = (description) => ({
    description,
    content: json({ $ref: '#/components/schemas/Error' }),
  });
  const ok = (description, schema) => ({
    description,
    content: json(schema),
  });

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'vrtIQ Internal API',
      version: '2.1.0',
      summary: 'Restricted lift wait, snow, routing, and tracking-zone data for vrtIQ.',
      description: 'Private API description for super admins and approved clients. Data and ingest routes require a first-party app session token or an issued API key. Contact stays public and rate limited. Do not publish this spec.',
      contact: { name: 'vrtIQ team', url: `${SITE_ORIGIN}/contact.html` },
    },
    servers: [
      { url: 'https://vrtiq.onrender.com', description: 'Production API and app origin' },
    ],
    tags: [
      { name: 'Session', description: 'First-party app session tokens.' },
      { name: 'Board', description: 'Resorts, lift waits, forecasts, and snow.' },
      { name: 'Routing', description: 'Reachable next-lift recommendations.' },
      { name: 'Reporting', description: 'Anonymous observations, presence, and signed RFID throughput.' },
      { name: 'Tracking', description: 'Resort perimeters and lift-zone geofences.' },
      { name: 'Contact', description: 'Contact form.' },
      { name: 'Admin', description: 'Super-admin docs and API client management.' },
      { name: 'Health', description: 'Service readiness.' },
    ],
    paths: {
      '/api/v1/app/session': {
        post: {
          tags: ['Session'],
          operationId: 'createAppSession',
          summary: 'Issue a short-lived first-party app token',
          description: 'Allowed only for vrtiq.com, vrtiq.onrender.com, localhost, and Capacitor origins. The token is sent as X-Vrtiq-App-Token on data and ingest routes.',
          security: [],
          responses: {
            200: ok('App token and lifetime in seconds.', {
              type: 'object',
              properties: {
                token: { type: 'string' },
                token_type: { type: 'string', enum: ['app'] },
                expires_in: { type: 'integer' },
                header: { type: 'string' },
              },
              required: ['token', 'token_type', 'expires_in'],
            }),
            403: errorResponse('Origin is not a first-party vrtIQ client.'),
            429: errorResponse('Too many session requests.'),
          },
        },
      },
      '/api/v1/resorts': {
        get: {
          tags: ['Board'],
          operationId: 'listResorts',
          security: [{ AppToken: [] }, { ApiKey: [] }],
          summary: 'List active mountains with current summary and snow',
          responses: {
            200: {
              description: 'Active resorts and generation time.',
              content: json({
                type: 'object',
                properties: {
                  resorts: { type: 'array', items: { $ref: '#/components/schemas/ResortListItem' } },
                  generated_at: { type: 'string', format: 'date-time' },
                },
                required: ['resorts', 'generated_at'],
              }),
            },
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/board': {
        get: {
          tags: ['Board'],
          operationId: 'getBoard',
          security: [{ AppToken: [] }, { ApiKey: [] }],
          summary: 'Get the full lift board for one or more mountains',
          description: 'Returns resort summaries, lift cards, live waits, arrival forecasts, snow, open runs from the resort website, and operating status. With no resorts parameter, returns every active mountain. Closed lifts are never counted as a zero-minute wait.',
          parameters: [
            {
              name: 'resorts',
              in: 'query',
              required: false,
              description: 'Comma-separated resort IDs, for example alpental,snoqualmie-west. Alias: resort.',
              schema: { type: 'string' },
            },
          ],
          responses: {
            200: {
              description: 'Board payload.',
              content: json({ $ref: '#/components/schemas/BoardResponse' }),
            },
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/widget/summary': {
        get: {
          tags: ['Board'],
          operationId: 'getWidgetSummary',
          security: [{ AppToken: [] }, { ApiKey: [] }],
          summary: 'Get compact resort cards for the landing page',
          parameters: [
            {
              name: 'resorts',
              in: 'query',
              required: false,
              description: 'Optional comma-separated resort IDs.',
              schema: { type: 'string' },
            },
          ],
          responses: {
            200: {
              description: 'Compact summary cards.',
              content: json({
                type: 'object',
                properties: {
                  generated_at: { type: 'string', format: 'date-time' },
                  best_pick_resort_id: { type: ['string', 'null'] },
                  resorts: { type: 'array', items: { $ref: '#/components/schemas/WidgetResort' } },
                },
                required: ['generated_at', 'best_pick_resort_id', 'resorts'],
              }),
            },
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/tracking/zones': {
        get: {
          tags: ['Tracking'],
          operationId: 'getTrackingZones',
          security: [{ AppToken: [] }, { ApiKey: [] }],
          summary: 'Get resort perimeters, lift-area geofences, and lift connections',
          responses: {
            200: {
              description: 'Geofence data for passive lift timing.',
              content: json({
                type: 'object',
                properties: {
                  resorts: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  lifts: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  connections: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  generated_at: { type: 'string', format: 'date-time' },
                },
                required: ['resorts', 'lifts', 'connections'],
              }),
            },
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/routing/recommend': {
        post: {
          tags: ['Routing'],
          operationId: 'recommendRoute',
          security: [{ AppToken: [] }, { ApiKey: [] }],
          summary: 'Recommend a reachable next lift for a goal',
          description: 'Provide resort_id or from_lift_id. With from_lift_id, only lifts reachable through the connection map are considered. If the best goal lift needs a bridge, primary.via_lift_name names the first lift and primary.final_goal is true. For lifts with two queue lines, each line is routed as a half-capacity candidate; primary.queue_side names the faster line when its effective wait leads by at least one minute, and is null when both lines look even. Left and right are from the skier view going down toward the bottom of the lift.',
          requestBody: {
            required: true,
            content: json({ $ref: '#/components/schemas/RoutingRequest' }),
          },
          responses: {
            200: {
              description: 'Primary recommendation, rider distribution, and qualifying lifts.',
              content: json({ $ref: '#/components/schemas/RoutingResponse' }),
            },
            400: errorResponse('Missing resort_id/from_lift_id or unknown goal.'),
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/observations/batch': {
        post: {
          tags: ['Reporting'],
          operationId: 'submitObservationBatch',
          security: [{ AppToken: [] }, { ApiKey: [] }],
          summary: 'Submit anonymous wait observations',
                      description: 'Accepts 1 to 500 observations. Public submissions must use source passive_geofence and waits from 15 to 7200 seconds. client_observation_id makes retries idempotent. Personal fields and raw location are stripped at the boundary. queue_side may be left or right only for a lift with queue_mode dual; otherwise the item is rejected with queue_side_requires_dual_queue. Left and right are from the skier view going down toward the bottom of the lift.',
          requestBody: {
            required: true,
            content: json({
              type: 'object',
              required: ['observations'],
              properties: {
                observations: {
                  type: 'array',
                  minItems: 1,
                  maxItems: 500,
                  items: { $ref: '#/components/schemas/Observation' },
                },
              },
            }),
          },
          responses: {
            200: {
              description: 'Batch summary with accepted and rejected index lists.',
              content: json({
                type: 'object',
                properties: {
                  received: { type: 'integer' },
                  accepted: { type: 'integer' },
                  rejected: { type: 'integer' },
                  queue_observations_accepted: { type: 'integer' },
                  arrivals_accepted: { type: 'integer' },
                  accepted_indexes: { type: 'array', items: { type: 'integer' } },
                  rejected_indexes: { type: 'array', items: { type: 'integer' } },
                  rejected_details: { type: 'array', items: { type: 'object', additionalProperties: true } },
                  duplicates_skipped: { type: 'integer' },
                  recalculated_lifts: { type: 'array', items: { type: 'string' } },
                },
              }),
            },
            400: errorResponse('observations must be a non-empty array.'),
            413: errorResponse('More than 500 observations in one batch.'),
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/app/presence': {
        post: {
          tags: ['Reporting'],
          operationId: 'sendPresence',
          security: [{ AppToken: [] }, { ApiKey: [] }],
          summary: 'Send an anonymous presence heartbeat',
          description: 'The server stores a daily rotating HMAC hash of visitor_key, never the raw key. While riding, the phone may include derived chair motion (moving or stopped), its source, and its duration. Raw sensor readings are not accepted.',
          requestBody: {
            required: true,
            content: json({ $ref: '#/components/schemas/PresenceRequest' }),
          },
          responses: {
            200: {
              description: 'Presence recorded.',
              content: json({ type: 'object', additionalProperties: true }),
            },
            400: errorResponse('Invalid visitor key, state, motion, resort, or lift.'),
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/contact': {
        post: {
          tags: ['Contact'],
          operationId: 'sendContactMessage',
          summary: 'Send a contact form message',
          security: [],
          description: 'Saves the message for the vrtIQ team and forwards it by email when configured. Rate limited. The optional website field is a honeypot and should stay empty.',
          requestBody: {
            required: true,
            content: json({ $ref: '#/components/schemas/ContactRequest' }),
          },
          responses: {
            201: {
              description: 'Message received.',
              content: json({
                type: 'object',
                properties: {
                  ok: { type: 'boolean' },
                  message: { type: 'string' },
                },
              }),
            },
            400: errorResponse('Invalid name, email, or message.'),
            429: errorResponse('Too many messages.'),
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/integrations/rfid-throughput': {
        post: {
          tags: ['Reporting'],
          operationId: 'submitRfidThroughput',
          summary: 'Submit RFID scan throughput for a lift',
          description: 'Requires the resort RFID API key in x-rfid-api-key or as a Bearer token. Converts scans_per_minute into a derived wait observation using the lift capacity.',
          parameters: [
            {
              name: 'x-rfid-api-key',
              in: 'header',
              required: false,
              description: 'Resort RFID API key. Authorization: Bearer <key> also works.',
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: json({
              type: 'object',
              required: ['lift_id', 'scans_per_minute'],
              properties: {
                lift_id: { type: 'string' },
                resort_id: { type: 'string', description: 'Optional; must match the lift resort when present.' },
                scans_per_minute: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
              },
            }),
          },
          responses: {
            200: {
              description: 'Derived wait and current lift state.',
              content: json({ type: 'object', additionalProperties: true }),
            },
            400: errorResponse('Invalid lift, resort, or scans_per_minute.'),
            401: errorResponse('Integration not enabled or invalid API key.'),
            404: errorResponse('Lift not found.'),
            500: errorResponse('Server error.'),
          },
        },
      },
      '/api/v1/admin/docs': {
        get: {
          tags: ['Admin'],
          operationId: 'getInternalDocs',
          summary: 'Read internal docs and the OpenAPI spec (super admin only)',
          security: [{ BearerAuth: [] }],
          responses: {
            200: ok('Internal docs bundle.', { type: 'object', additionalProperties: true }),
            401: errorResponse('Authentication required.'),
            403: errorResponse('Super admin access required.'),
          },
        },
      },
      '/api/v1/admin/api-keys': {
        get: {
          tags: ['Admin'],
          operationId: 'listApiKeys',
          summary: 'List issued API clients (super admin only)',
          security: [{ BearerAuth: [] }],
          responses: { 200: ok('API clients with no secret material.', { type: 'object', additionalProperties: true }) },
        },
        post: {
          tags: ['Admin'],
          operationId: 'createApiKey',
          summary: 'Create a scoped API key (super admin only)',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: json({
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string' },
                plan: { type: 'string', enum: ['partner', 'internal', 'paid'] },
                scopes: { type: 'array', items: { type: 'string', enum: ['read', 'ingest'] } },
                rate_limit_per_minute: { type: 'integer', minimum: 1, maximum: 600 },
                expires_in_days: { type: 'integer', minimum: 1, maximum: 3650 },
              },
            }),
          },
          responses: { 201: ok('Client and one-time API key.', { type: 'object', additionalProperties: true }) },
        },
      },
      '/health': {
        get: {
          tags: ['Health'],
          operationId: 'getHealth',
          summary: 'Service and database summary',
          responses: { 200: ok('Service is up.', { type: 'object', additionalProperties: true }) },
        },
      },
      '/health/ready': {
        get: {
          tags: ['Health'],
          operationId: 'getReadiness',
          summary: 'Readiness check including the database',
          responses: {
            200: ok('Service is ready.', { type: 'object', additionalProperties: true }),
            503: ok('Database is unavailable.', { type: 'object', additionalProperties: true }),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        AppToken: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Vrtiq-App-Token',
          description: 'Short-lived token from POST /api/v1/app/session.',
        },
        ApiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Approved client key. Stored as a hash and revocable by a super admin.',
        },
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Staff login token for admin routes.',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: { error: { type: 'string' }, code: { type: 'string' } },
          required: ['error'],
        },
        Run: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            kind: { type: 'string', enum: ['trail', 'non_designated_trail', 'terrain_park', 'pipe'] },
            status: { type: 'string', description: 'Normalized resort status, for example open or closed.' },
            difficulty: { type: ['string', 'null'], enum: ['green', 'blue', 'black', 'double_black', 'terrain_park', 'gate', null] },
            difficulty_label: { type: ['string', 'null'] },
            groomed: { type: ['boolean', 'null'] },
            night_status: { type: ['string', 'null'] },
            snow_making: { type: ['string', 'null'] },
            uphill: { type: ['string', 'null'] },
            run_type: { type: ['string', 'null'] },
            length: { type: ['string', 'null'] },
            comment: { type: ['string', 'null'] },
            features: { type: 'array', items: { type: 'string' } },
            details: { type: 'object', additionalProperties: true, description: 'Other fields the resort publishes for this run.' },
            area_name: { type: ['string', 'null'] },
            source_updated_at: { type: ['string', 'null'] },
            served_lift_keys: { type: 'array', items: { type: 'string' }, description: 'Resort website lift keys that serve this run.' },
          },
          required: ['id', 'name', 'status'],
          additionalProperties: true,
        },
        RunsReport: {
          type: 'object',
          properties: {
            source_type: { type: 'string', enum: ['manual', 'reportpal'] },
            source_name: { type: ['string', 'null'] },
            source_url: { type: ['string', 'null'] },
            area: { type: ['string', 'null'] },
            status: { type: 'string', enum: ['not_configured', 'pending', 'ok', 'stale', 'error'] },
            synced_at: { type: ['string', 'null'], format: 'date-time' },
            source_updated_at: { type: ['string', 'null'] },
            summary: {
              type: 'object',
              properties: {
                total: { type: 'integer' },
                open: { type: 'integer' },
                closed: { type: 'integer' },
                groomed: { type: 'integer' },
              },
              additionalProperties: true,
            },
            items: { type: 'array', items: { $ref: '#/components/schemas/Run' } },
          },
          required: ['source_type', 'status', 'summary', 'items'],
          additionalProperties: true,
        },
        Snow: {
          type: 'object',
          properties: {
            recorded_date: { type: ['string', 'null'] },
            new_snow_24h_inches: { type: 'number' },
            base_depth_inches: { type: 'number' },
            surface_condition: { type: 'string' },
            wind_mph: { type: 'number' },
            temperature_f: { type: ['number', 'null'] },
            source: { type: ['string', 'null'] },
            fetched_at: { type: ['string', 'null'], format: 'date-time' },
            forecast: { type: 'array', items: { type: 'object', additionalProperties: true } },
          },
          additionalProperties: true,
        },
        ResortSummary: {
          type: 'object',
          properties: {
            avg_wait_minutes: { type: ['number', 'null'], description: 'Average wait across open lifts only.' },
            avg_predicted_wait_minutes: { type: ['number', 'null'] },
            open_lifts_count: { type: 'integer' },
            total_lifts_count: { type: 'integer' },
            new_snow_24h_inches: { type: 'number' },
            base_depth_inches: { type: 'number' },
            wind_mph: { type: 'number' },
            open_runs_count: { type: 'integer', description: 'Open runs from the resort website trail report.' },
            total_runs_count: { type: 'integer' },
            runs_updated_at: { type: ['string', 'null'] },
          },
          required: ['avg_wait_minutes', 'open_lifts_count', 'total_lifts_count', 'new_snow_24h_inches'],
        },
        ResortListItem: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            region: { type: 'string' },
            timezone: { type: 'string' },
            pass_tier: { type: ['string', 'null'] },
            base_elevation_ft: { type: ['number', 'null'] },
            summit_elevation_ft: { type: ['number', 'null'] },
            summary: { $ref: '#/components/schemas/ResortSummary' },
            snow: { $ref: '#/components/schemas/Snow' },
            is_best_pick: { type: 'boolean' },
          },
          required: ['id', 'name', 'summary'],
        },
        WaitState: {
          type: 'object',
          properties: {
            lift_id: { type: 'string' },
            displayed_wait_minutes: { type: 'number' },
            predicted_arrival_wait_minutes: { type: 'number' },
            data_mode: { type: 'string' },
            last_live_reading_at: { type: ['string', 'null'], format: 'date-time' },
            confidence_score: { type: 'number' },
            provenance_label: { type: 'string' },
            updated_at: { type: 'string', format: 'date-time' },
            updated_ago_minutes: { type: 'integer' },
            forecast: {
              type: 'object',
              properties: {
                wait_minutes: { type: 'number' },
                wait_without_snow_minutes: { type: 'number' },
                snow_impact_minutes: { type: 'number' },
                snow_multiplier: { type: 'number' },
                snow_basis: { type: 'string', enum: ['measured', 'none'] },
                snow_samples: { type: 'integer' },
              },
            },
          },
          additionalProperties: true,
        },
        QueueSideWait: {
          type: 'object',
          properties: {
            side: { type: 'string', enum: ['left', 'right'] },
            label: { type: 'string', enum: ['Left line', 'Right line'] },
            displayed_wait_minutes: { type: 'number' },
            predicted_arrival_wait_minutes: { type: 'number' },
            data_mode: { type: 'string', enum: ['live', 'blended', 'predictive_forecast'] },
            confidence_score: { type: 'number' },
            samples: { type: 'integer' },
            last_live_reading_at: { type: ['string', 'null'], format: 'date-time' },
          },
          additionalProperties: true,
        },
        QueueLines: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['single', 'dual'] },
            side_view: { type: 'string', enum: ['skiing_toward_lift'], description: 'Left and right are from the skier view going down toward the bottom of the lift.' },
            side_hint: { type: 'string', example: 'Left and right are as you ski toward the bottom of the lift.' },
            sides: {
              type: ['object', 'null'],
              properties: {
                left: { $ref: '#/components/schemas/QueueSideWait' },
                right: { $ref: '#/components/schemas/QueueSideWait' },
              },
            },
          },
          required: ['mode', 'sides'],
          additionalProperties: true,
        },
        Lift: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            resort_id: { type: 'string' },
            name: { type: 'string' },
            lift_type: { type: 'string', enum: ['high_speed_quad', 'six_pack', 'fixed_grip', 'gondola', 'surface', 'magic_carpet'] },
            status: { type: 'string', enum: ['open', 'closed', 'hold', 'wind_hold'] },
            queue_mode: { type: 'string', enum: ['single', 'dual'], description: 'dual means the lift has a left line and a right line. Left and right are from the skier view going down toward the bottom of the lift.' },
            terrain_difficulty: { type: 'array', items: { type: 'string' } },
            vertical_feet: { type: 'number' },
            ride_time_minutes: { type: 'number' },
            uphill_capacity_per_hour: { type: 'number' },
            runs_served: {
              type: 'array',
              description: 'Runs served by this lift, with difficulty and grooming from the resort website.',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  kind: { type: 'string' },
                  status: { type: 'string' },
                  difficulty: { type: ['string', 'null'] },
                  difficulty_label: { type: ['string', 'null'] },
                  groomed: { type: ['boolean', 'null'] },
                },
                required: ['id', 'name', 'status'],
                additionalProperties: true,
              },
            },
            report_lift: {
              type: ['object', 'null'],
              description: 'Lift fields from the resort website, including capacity and type.',
              additionalProperties: true,
            },
            state: { $ref: '#/components/schemas/WaitState' },
            queue: { $ref: '#/components/schemas/QueueLines' },
          },
          additionalProperties: true,
        },
        ResortBoard: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            region: { type: 'string' },
            timezone: { type: 'string' },
            pass_tier: { type: ['string', 'null'] },
            local_hour: { type: 'integer' },
            day_type: { type: 'string' },
            is_best_pick: { type: 'boolean' },
            snow: { $ref: '#/components/schemas/Snow' },
            runs: { $ref: '#/components/schemas/RunsReport' },
            summary: { $ref: '#/components/schemas/ResortSummary' },
            lifts: { type: 'array', items: { $ref: '#/components/schemas/Lift' } },
          },
          required: ['id', 'name', 'summary', 'lifts'],
        },
        BoardResponse: {
          type: 'object',
          properties: {
            generated_at: { type: 'string', format: 'date-time' },
            best_pick_resort_id: { type: ['string', 'null'] },
            resorts: { type: 'array', items: { $ref: '#/components/schemas/ResortBoard' } },
          },
          required: ['generated_at', 'best_pick_resort_id', 'resorts'],
        },
        WidgetResort: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            avg_wait_minutes: { type: ['number', 'null'] },
            open_lifts_count: { type: 'integer' },
            total_lifts_count: { type: 'integer' },
            new_snow_24h_inches: { type: 'number' },
            best_lift: {
              type: ['object', 'null'],
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                wait_minutes: { type: 'number' },
                data_mode: { type: 'string' },
              },
            },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['id', 'name', 'open_lifts_count', 'total_lifts_count', 'new_snow_24h_inches'],
        },
        RoutingRequest: {
          type: 'object',
          properties: {
            resort_id: { type: 'string', description: 'Resort to route from. Required unless from_lift_id is present.' },
            from_lift_id: { type: 'string', description: 'Lift just ridden. Limits suggestions to reachable lifts.' },
            goal: { type: 'string', enum: ['balanced', 'most_vert', 'green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park', 'shortest_lines'], default: 'balanced' },
            count: { type: 'integer', minimum: 1, maximum: 500, default: 1 },
            preview: { type: 'boolean', default: false, description: 'When true, returns a recommendation without saving rider counts.' },
          },
        },
        RoutingResponse: {
          type: 'object',
          properties: {
            resort_id: { type: ['string', 'null'] },
            resort_name: { type: ['string', 'null'] },
            from_lift: { type: ['object', 'null'], additionalProperties: true },
            accessible_lifts: { type: 'array', items: { type: 'object', additionalProperties: true } },
            goal: { type: 'string' },
            count: { type: 'integer' },
            persisted: { type: 'boolean' },
            preview: { type: 'boolean' },
            generated_at: { type: 'string', format: 'date-time' },
            window_minutes: { type: 'integer' },
            primary: {
              type: ['object', 'null'],
              properties: {
                lift_id: { type: 'string' },
                lift_name: { type: 'string' },
                resort_id: { type: 'string' },
                resort_name: { type: 'string' },
                predicted_arrival_wait_minutes: { type: 'number' },
                displayed_wait_minutes: { type: 'number' },
                effective_wait_minutes: { type: 'number' },
                queue_mode: { type: 'string', enum: ['single', 'dual'] },
                queue_side: { type: ['string', 'null'], enum: ['left', 'right', null], description: 'Recommended line for a dual-line lift when one line is at least one minute faster; null for single-line lifts or an even tie. Left and right are from the skier view going down toward the bottom of the lift.' },
                queue_side_label: { type: ['string', 'null'] },
                queue_side_wait_minutes: { type: ['number', 'null'] },
                queue_side_view: { type: ['string', 'null'], enum: ['skiing_toward_lift', null] },
                queue_side_hint: { type: ['string', 'null'] },
                queue_lines: { $ref: '#/components/schemas/QueueLines' },
                via_lift_id: { type: ['string', 'null'] },
                via_lift_name: { type: ['string', 'null'] },
                final_goal: { type: 'boolean' },
                route: { type: ['array', 'null'], items: { type: 'object', additionalProperties: true } },
                reason: { type: 'string' },
              },
              additionalProperties: true,
            },
            distribution: { type: 'array', items: { type: 'object', additionalProperties: true } },
            qualifying_lifts: { type: 'array', items: { type: 'object', additionalProperties: true } },
            message: { type: 'string' },
          },
          required: ['goal', 'count', 'primary', 'message'],
        },
        Observation: {
          type: 'object',
          required: ['lift_id', 'observed_at_utc', 'wait_seconds'],
          properties: {
            lift_id: { type: 'string' },
            observed_at_utc: { type: 'string', format: 'date-time' },
            wait_seconds: { type: 'integer', minimum: 15, maximum: 7200 },
            source: { type: 'string', enum: ['passive_geofence'], default: 'passive_geofence' },
            queue_side: { type: ['string', 'null'], enum: ['left', 'right', null], description: 'Line used for dual-line lifts. Must be null or omitted for single-line lifts.' },
            kind: { type: 'string', enum: ['queue_wait', 'downhill_arrival'], default: 'queue_wait' },
            is_offline_backfill: { type: 'boolean', default: false },
            client_observation_id: { type: 'string', pattern: '^[A-Za-z0-9._:-]{8,80}$' },
          },
        },
        PresenceRequest: {
          type: 'object',
          required: ['visitor_key'],
          properties: {
            visitor_key: { type: 'string', pattern: '^[A-Za-z0-9._:-]{8,128}$', description: 'Random anonymous key generated on the device.' },
            state: { type: 'string', enum: ['browsing', 'in_resort', 'in_queue', 'riding', 'skiing'], default: 'browsing' },
            mode: { type: 'string', enum: ['location', 'fallback', 'browser'], default: 'browser' },
            resort_id: { type: 'string' },
            lift_id: { type: 'string', description: 'Required for in_queue and riding.' },
            wait_seconds: { type: 'integer', minimum: 0, maximum: 7200 },
            queue_entered_at: { type: 'string', format: 'date-time' },
            loaded_at: { type: 'string', format: 'date-time' },
            motion_state: { type: 'string', enum: ['moving', 'stopped'] },
            motion_source: { type: 'string', enum: ['barometer', 'gps'] },
            motion_seconds: { type: 'integer', minimum: 0, maximum: 7200 },
          },
        },
        ContactRequest: {
          type: 'object',
          required: ['name', 'email', 'message'],
          properties: {
            name: { type: 'string', maxLength: 100 },
            email: { type: 'string', format: 'email', maxLength: 254 },
            message: { type: 'string', maxLength: 4000 },
            website: { type: 'string', description: 'Honeypot field. Leave empty.' },
          },
        },
      },
    },
  };
  return `${JSON.stringify(spec, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// 11. Build entry point
// ---------------------------------------------------------------------------

function writeFile(relativePath, contents) {
  const target = path.join(LANDING_DIR, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return relativePath;
}

function writePrivateFile(relativePath, contents) {
  const target = path.join(BACKEND_PRIVATE_DIR, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return 'backend/private/' + relativePath;
}

export function buildContent() {
  const docs = loadDocs();
  const posts = loadPosts();
  const latestPostDate = posts[0]?.updated || SITE_UPDATED_FALLBACK;
  const siteUpdated = [SITE_UPDATED_FALLBACK, docs.updated, latestPostDate].sort().at(-1);

  const written = [];
  // Internal docs live outside the landing folder and are served only by the
  // super-admin API route. They never appear in the static site artifact.
  const privateDocs = buildPrivateDocs(docs);
  written.push(writePrivateFile('docs.json', JSON.stringify(privateDocs, null, 2) + '\n'));

  for (const guide of LOCAL_GUIDE_PAGES) {
    written.push(writeFile(guide.file, buildLocalGuidePage(guide)));
  }

  const blogIndex = buildBlogIndex(posts);
  written.push(writeFile('blog/index.html', blogIndex.html));
  written.push(writeFile('blog/index.md', blogIndex.markdown));

  for (const post of posts) {
    const page = buildBlogPost(post, posts);
    written.push(writeFile('blog/' + post.slug + '/index.html', page.html));
    written.push(writeFile('blog/' + post.slug + '/index.md', page.markdown));
  }

  written.push(writeFile('sitemap.xml', buildSitemap(posts, docs, siteUpdated)));
  written.push(writeFile('robots.txt', buildRobots()));
  written.push(writeFile('feed.xml', buildFeed(posts)));
  written.push(writeFile('404.html', buildNotFoundPage()));

  if (updateLandingTeaser(posts)) written.push('index.html (blog teaser)');

  // Remove old public docs and agent files if they still exist in the folder.
  for (const retired of ['docs/index.html', 'docs/index.md', 'openapi.json', 'llms.txt', 'llms-full.txt']) {
    const target = path.join(LANDING_DIR, retired);
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
  }
  const retiredDocsDir = path.join(LANDING_DIR, 'docs');
  if (fs.existsSync(retiredDocsDir)) fs.rmSync(retiredDocsDir, { recursive: true, force: true });

  console.log(`Built ${posts.length} blog posts, ${LOCAL_GUIDE_PAGES.length} local guides, private docs, sitemap, robots, RSS, and 404.`);
  return { docs, posts, written };
}


if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildContent();
}
