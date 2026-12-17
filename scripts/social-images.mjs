// Builds static 1080x1350 social images from marketing/config.json.
// Run with: npm run social:images
// Uses Playwright Chromium (already a dev dependency). Install it once with:
//   npx playwright install chromium
//
// The daily workflow never runs this script. It posts the committed JPEGs in
// landing/social/, so scheduled posts stay fast and need no browser.
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(path.join(root, 'marketing', 'config.json'), 'utf8'));
const outDir = path.join(root, 'landing', 'social');
const fontDir = path.join(root, 'landing', 'assets', 'fonts');

const inter = readFileSync(path.join(fontDir, 'inter-latin-var.woff2')).toString('base64');
const spaceGrotesk = readFileSync(path.join(fontDir, 'space-grotesk-latin-var.woff2')).toString('base64');

const TONES = {
  night: { bg: 'linear-gradient(155deg, #070f1d 0%, #0d2238 52%, #0b3a5a 100%)', ink: '#f8fafc', muted: '#cbd5e1', accent: '#38bdf8', card: 'rgba(255,255,255,0.085)', line: 'rgba(255,255,255,0.18)', pill: 'rgba(56,189,248,0.16)' },
  dawn: { bg: 'linear-gradient(155deg, #1a1020 0%, #4a2334 42%, #b8532d 100%)', ink: '#fff7ed', muted: '#fed7aa', accent: '#fdba74', card: 'rgba(255,247,237,0.11)', line: 'rgba(255,247,237,0.2)', pill: 'rgba(253,186,116,0.2)' },
  ice: { bg: 'linear-gradient(155deg, #dbeafe 0%, #f8fafc 52%, #e0f2fe 100%)', ink: '#0f172a', muted: '#334155', accent: '#0369a1', card: 'rgba(255,255,255,0.78)', line: 'rgba(15,23,42,0.14)', pill: 'rgba(3,105,161,0.12)' },
  forest: { bg: 'linear-gradient(155deg, #041a17 0%, #0a332d 52%, #0f4c42 100%)', ink: '#ecfdf5', muted: '#a7f3d0', accent: '#6ee7b7', card: 'rgba(236,253,245,0.08)', line: 'rgba(236,253,245,0.18)', pill: 'rgba(110,231,183,0.16)' },
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resortLabel(resortId) {
  if (resortId === 'alpental') return 'ALPENTAL';
  if (resortId === 'snoqualmie-west') return 'SUMMIT AT SNOQUALMIE · WEST';
  return 'ALPENTAL + SNOQUALMIE WEST';
}

function ridgeSvg(tone, index) {
  const flip = index % 2 === 0;
  const transform = flip ? 'translate(1080 0) scale(-1 1)' : '';
  return `
    <svg class="ridge" viewBox="0 0 1080 430" preserveAspectRatio="none" aria-hidden="true">
      <g transform="${transform}" fill="none" stroke="${tone.accent}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M-20 350 L120 235 L215 292 L336 150 L452 266 L560 185 L670 300 L790 205 L910 300 L1030 230 L1100 310" stroke-width="5" opacity="0.75"/>
        <path d="M-20 390 L140 300 L260 340 L400 250 L530 330 L660 270 L790 350 L910 300 L1100 370" stroke-width="3" opacity="0.35"/>
        <path d="M60 170 L955 95" stroke-width="3" opacity="0.55"/>
        <path d="M60 170 L60 340 M190 161 L190 318 M330 150 L330 296 M470 139 L470 275 M610 127 L610 255 M750 116 L750 234 M890 105 L890 214" stroke-width="2" opacity="0.3"/>
      </g>
      <g fill="${tone.ink}" opacity="0.85">
        <rect x="184" y="163" width="18" height="12" rx="3"/>
        <rect x="324" y="152" width="18" height="12" rx="3"/>
        <rect x="464" y="141" width="18" height="12" rx="3"/>
        <rect x="604" y="129" width="18" height="12" rx="3"/>
        <rect x="744" y="118" width="18" height="12" rx="3"/>
      </g>
    </svg>
  `;
}

function postHtml(post, index) {
  const tone = TONES[post.tone] || TONES.night;
  const label = resortLabel(post.resortId);
  const headlineSize = post.headline.length > 30 ? 86 : post.headline.length > 22 ? 96 : 108;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @font-face { font-family: "Inter"; src: url(data:font/woff2;base64,${inter}) format("woff2"); font-weight: 400 800; font-style: normal; }
  @font-face { font-family: "Space Grotesk"; src: url(data:font/woff2;base64,${spaceGrotesk}) format("woff2"); font-weight: 500 700; font-style: normal; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1080px; height: 1350px; overflow: hidden; }
  body {
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 64px 68px 58px;
    background: ${tone.bg};
    color: ${tone.ink};
    font-family: "Inter", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .grain {
    position: absolute; inset: 0; pointer-events: none; opacity: 0.35;
    background-image: radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px);
    background-size: 26px 26px;
    ${post.tone === 'ice' ? 'background-image: radial-gradient(rgba(15,23,42,0.08) 1px, transparent 1px); opacity: 0.5;' : ''}
  }
  .glow {
    position: absolute; width: 760px; height: 760px; right: -260px; top: -280px; border-radius: 50%;
    background: radial-gradient(circle, ${tone.accent}44 0%, transparent 66%);
    pointer-events: none;
  }
  .top { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 20px; }
  .brand { display: flex; align-items: center; gap: 16px; }
  .mark { width: 62px; height: 62px; border-radius: 18px; background: ${post.tone === 'ice' ? '#0f172a' : 'rgba(255,255,255,0.12)'}; display: flex; align-items: center; justify-content: center; border: 1px solid ${tone.line}; }
  .wordmark { font-family: "Space Grotesk", sans-serif; font-weight: 700; font-size: 44px; letter-spacing: -0.04em; }
  .resort {
    font-size: 23px; font-weight: 800; letter-spacing: 0.13em; line-height: 1.25;
    padding: 14px 22px; border-radius: 999px; background: ${tone.pill}; border: 1px solid ${tone.line};
    text-align: right; max-width: 520px;
  }
  .hero { position: relative; margin-top: 118px; max-width: 900px; }
  .kicker { display: inline-flex; align-items: center; gap: 12px; font-size: 25px; font-weight: 800; letter-spacing: 0.17em; color: ${tone.accent}; }
  .kicker::before { content: ""; width: 44px; height: 4px; border-radius: 999px; background: ${tone.accent}; }
  h1 { margin-top: 26px; font-family: "Space Grotesk", sans-serif; font-weight: 700; font-size: ${headlineSize}px; line-height: 0.96; letter-spacing: -0.045em; text-wrap: balance; }
  .sub { margin-top: 32px; max-width: 840px; font-size: 35px; line-height: 1.32; font-weight: 500; color: ${tone.muted}; letter-spacing: -0.012em; text-wrap: pretty; }
  .ridge { position: absolute; left: 0; right: 0; bottom: 128px; width: 100%; height: 430px; opacity: ${post.tone === 'ice' ? '0.55' : '0.9'}; }
  .bottom { position: relative; margin-top: auto; display: flex; flex-direction: column; gap: 22px; }
  .note {
    display: flex; gap: 22px; align-items: flex-start;
    padding: 28px 30px; border-radius: 28px; background: ${tone.card};
    border: 1px solid ${tone.line}; backdrop-filter: blur(8px);
  }
  .note-icon { flex: none; width: 48px; height: 48px; border-radius: 15px; background: ${tone.accent}; color: ${post.tone === 'ice' ? '#ffffff' : '#07111f'}; display: flex; align-items: center; justify-content: center; font-family: "Space Grotesk", sans-serif; font-weight: 700; font-size: 28px; }
  .note p { font-size: 27px; line-height: 1.4; font-weight: 500; color: ${tone.ink}; opacity: 0.93; }
  .footer { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding-top: 6px; }
  .cta { font-family: "Space Grotesk", sans-serif; font-weight: 700; font-size: 30px; letter-spacing: -0.02em; }
  .cta span { color: ${tone.accent}; }
  .meta { font-size: 23px; font-weight: 700; letter-spacing: 0.06em; color: ${tone.muted}; text-align: right; white-space: nowrap; }
</style>
</head>
<body>
  <div class="grain"></div>
  <div class="glow"></div>
  <header class="top">
    <div class="brand">
      <div class="mark">
        <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
          <path d="M4 27 L13.5 11 L19.5 21 L23.5 15 L32 27" stroke="${post.tone === 'ice' ? '#f8fafc' : tone.accent}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="26" cy="9" r="3.2" fill="${post.tone === 'ice' ? '#38bdf8' : tone.accent}"/>
        </svg>
      </div>
      <div class="wordmark">vrtIQ</div>
    </div>
    <div class="resort">${escapeHtml(label)}</div>
  </header>

  <section class="hero">
    <div class="kicker">${escapeHtml(post.kicker)}</div>
    <h1>${escapeHtml(post.headline)}</h1>
    <p class="sub">${escapeHtml(post.subline)}</p>
  </section>

  ${ridgeSvg(tone, index)}

  <div class="bottom">
    <div class="note">
      <div class="note-icon">i</div>
      <p>${escapeHtml(post.tip)}</p>
    </div>
    <div class="footer">
      <div class="cta">Live waits + forecasts <span>→</span> vrtiq.com/app</div>
      <div class="meta">FREE · NO ACCOUNT</div>
    </div>
  </div>
</body>
</html>`;
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
  try {
    let built = 0;
    for (const [index, post] of config.posts.entries()) {
      await page.setContent(postHtml(post, index), { waitUntil: 'load' });
      // Explicitly load every weight used in the template before the screenshot.
      // Waiting on document.fonts.ready alone can resolve before a face is used.
      await page.evaluate(async () => {
        await Promise.all([
          document.fonts.load('500 35px "Inter"'),
          document.fonts.load('700 23px "Inter"'),
          document.fonts.load('800 25px "Inter"'),
          document.fonts.load('700 96px "Space Grotesk"'),
        ]);
        await document.fonts.ready;
      });
      await page.waitForFunction(() => document.fonts.status === 'loaded');
      const file = path.join(outDir, post.image);
      await page.screenshot({ path: file, type: 'jpeg', quality: 88 });
      built += 1;
      console.log(`Built landing/social/${post.image} (${post.id})`);
    }
    console.log(`Built ${built} social images in landing/social.`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
