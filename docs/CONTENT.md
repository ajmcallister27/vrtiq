# Content and SEO workflow

The public blog, the two local guide pages, and the private internal docs are generated from Markdown and small data tables. The generator has no dependencies and is easy to read in [`scripts/build-content.mjs`](../scripts/build-content.mjs).

## Where content lives

| Source | Output | URL |
| --- | --- | --- |
| `content/blog/<slug>.md` | `landing/blog/<slug>/index.html`, `index.md` | `https://vrtiq.com/blog/<slug>/` |
| All posts | `landing/blog/index.html`, `index.md` | `https://vrtiq.com/blog/` |
| `LOCAL_GUIDE_PAGES` in `scripts/build-content.mjs` | `landing/alpental-lift-wait-times.html`, `landing/summit-at-snoqualmie-lift-wait-times.html` | `https://vrtiq.com/<file>` |
| `content/docs.md` | `backend/private/docs.json` (Markdown, HTML, OpenAPI) | Super-admin only: `/admin/docs`, `GET /api/v1/admin/docs` |

Supporting files rebuilt from the same sources: `landing/sitemap.xml`, `landing/robots.txt`, `landing/feed.xml`, `landing/404.html`, the blog teaser on the landing page, and the retired-file guard on the API.

**Private docs are not public.** `landing/docs/`, `landing/openapi.json`, `landing/llms.txt`, and `landing/llms-full.txt` were removed. Public requests to `/docs/`, `/openapi.json`, `/llms.txt`, and `/llms-full.txt` get a noindex 404 on both vrtiq.com and vrtiq.onrender.com. Never copy `backend/private/docs.json` into `landing/` or commit issued API keys.

## Add or edit a blog post

1. Create `content/blog/<slug>.md`. The file name becomes the URL slug.
2. Start the file with this front matter:

   ```markdown
   ---
   title: A clear title under 70 characters
   description: One or two sentences that work as a search snippet and card summary.
   date: 2026-12-17
   updated: 2026-12-17
   category: Mountain math
   tags: lift lines, time, skiing
   cover: /assets/blog/example.webp
   coverAlt: A plain description of the cover image
   coverWidth: 1280
   coverHeight: 691
   ---
   ```

3. Write the body in normal Markdown. Start headings at `##`; the title is already the `h1`. Supported blocks: paragraphs, ordered and unordered lists, tables, blockquotes, fenced code, and `###` subheadings. Supported inline marks: links, `**bold**`, `*italic*`, and `` `code` ``.
4. Keep the tone useful and soft. Field notes should teach something about the mountain, the data, or the craft first. Mentioning the app is optional. Do not add calls to action inside the article body; the site header and footer carry links.
5. Run `npm run build:content`.
6. Open `landing/blog/<slug>/index.html` locally or run the browser tests.

Cover images go in `landing/assets/blog/` as WebP, around 1280 pixels wide. Keep files under about 150 KB. Use existing assets when they fit.

## Edit a local guide

The two launch guides focus on Alpental and Summit at Snoqualmie-West only. Their text lives in `LOCAL_GUIDE_PAGES` in `scripts/build-content.mjs`. Each entry has a file name, path, SEO title, meta description, updated date, eyebrow, H1, lede, CTA label, app href, and Markdown body. The generator:

- renders the body with the shared Markdown renderer and `content.css`;
- extracts `## FAQ` and `###` questions into FAQPage structured data;
- adds WebPage and BreadcrumbList JSON-LD, canonical URL, Open Graph tags, and RSS discovery;
- adds the guide to `sitemap.xml`;
- wraps it in the shared header and footer (no blog link in the header; one blog link in the footer).

After editing the guides, run `npm run build:content` and check both pages at phone width. Keep claims honest: label forecasts as forecasts, never show a closed lift as zero minutes, and state that vrtIQ is independent.

To add a new local guide later, add an entry to `LOCAL_GUIDE_PAGES` and link it from the landing page. Do not add a third mountain until the expansion gates in [`marketing/STRATEGY.md`](../marketing/STRATEGY.md) are met.

## Edit the internal docs

Edit `content/docs.md`. Update `description` and `updated` in front matter when the change is substantial. The generator builds:

- Markdown for the raw source and `GET /api/v1/admin/docs`;
- rendered HTML for the super-admin `/admin/docs` page;
- the OpenAPI 3.1 spec from `buildOpenApi()` at the bottom of the generator.

Keep the API tables and OpenAPI paths in sync with `backend/server/routes/public.js`, `backend/server/routes/admin.js`, and the access rules in `backend/server/lib/apiAccess.js`. The API is locked: data and ingest routes need a first-party app token, an issued `X-API-Key` with the right scope, or a staff bearer token. Do not describe it as a public API.

## Where the blog is linked

The blog is deliberately quiet:

- A "Field notes" band on the landing page, updated by the generator from the latest three posts.
- A `Blog` link in the site footer on landing, privacy, contact, blog, local guide, and 404 pages.
- A `Blog` link in the app footer on vrtiq.com and in the native shells.
- `feed.xml` and the sitemap. `llms.txt` is retired and no longer lists it.

Do not add a blog link to the header navigation or to the app's top bar. Do not add a blog link to the local guide body.

## SEO checklist the build covers

Each generated blog and local guide page includes:

- One `h1`, a unique title, and a unique meta description.
- A self-referencing canonical URL on `https://vrtiq.com`.
- Open Graph and Twitter card tags with image dimensions and alt text.
- `robots` rules. Staff, sign-in, and utility routes are `noindex`.
- Breadcrumb navigation and BreadcrumbList structured data.
- JSON-LD for Organization and WebSite on every page, plus:
  - WebApplication and WebPage on the landing page and app shell
  - BlogPosting and WebPage on articles
  - Blog and CollectionPage on the blog index
  - WebPage and FAQPage on local guides

Article pages also have RSS autodiscovery, a Markdown alternate link, a semantic `article`, `time`, and heading structure with no JavaScript needed to read the content.

Site-wide files:

- `landing/robots.txt` allows public pages and AI search crawlers on public content only. It disallows `/api/`, `/docs`, `/openapi.json`, `/llms.txt`, `/llms-full.txt`, `/app/admin`, `/app/login`, `/app/glance`, `/admin`, and `/login`.
- `landing/sitemap.xml` lists every indexable URL with a last-modified date. It excludes docs, admin, API paths, and private files.
- `landing/feed.xml` is a valid RSS 2.0 feed for the blog.
- `landing/404.html` is a real 404 page with `noindex`. It still redirects old app paths such as `/admin` to `/app/admin`.
- API responses carry `X-Robots-Tag: noindex, nofollow`.

## App metadata

`index.html` holds the default `/app/` metadata so previews work before JavaScript loads. `src/lib/seo.js` updates the title, description, robots rule, social titles, and canonical URL as the rider moves between routes. `scripts/build-landing.mjs` writes separate static HTML copies for direct visits to `/app/lifts`, `/app/privacy`, `/app/contact`, `/app/admin/*` (including `/app/admin/docs`), and `/app/login`. Keep the route metadata in `build-landing.mjs` and `src/lib/seo.js` in sync, and add noindex and `Disallow` rules for any new staff page.

## Shared landing metadata

`landing/index.html`, `landing/privacy.html`, and `landing/contact.html` are hand-written. If you add or rename a top-level public page, update:

1. Its own title, description, canonical, and social tags.
2. `buildSitemap` in `scripts/build-content.mjs`.
3. `buildContentSecurity` / the retired-path list in `backend/server/app.js` if it replaces a retired path.
4. Footer links in all static pages and in `renderFooter()`.

## Social images and posts

`marketing/config.json` holds the 14 social post templates and their images, and `marketing/reel-scripts.json` holds the reel studio scripts. `npm run build:content` writes `backend/private/social-defaults.json`, which seeds the initial schedule and fills the reel studio menus, so run it after editing those files. Existing scheduled posts are edited on `/admin/social` and are not overwritten by the seed. `npm run social:images` renders `landing/social/*.jpg` at 1080×1350; commit those JPEGs so the publishing workflow does not need a browser. See [`marketing/README.md`](../marketing/README.md).
