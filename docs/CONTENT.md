# Content and SEO workflow

The public docs page and the blog are generated from Markdown. The generator has no dependencies and is easy to read in [`scripts/build-content.mjs`](../scripts/build-content.mjs).

## Where content lives

| Source | Output | Public URL |
| --- | --- | --- |
| `content/docs.md` | `landing/docs/index.html`, `landing/docs/index.md` | `https://vrtiq.com/docs/` |
| `content/blog/<slug>.md` | `landing/blog/<slug>/index.html`, `index.md` | `https://vrtiq.com/blog/<slug>/` |
| All posts | `landing/blog/index.html`, `index.md` | `https://vrtiq.com/blog/` |

Supporting files are rebuilt from the same sources: `sitemap.xml`, `robots.txt`, `feed.xml`, `llms.txt`, `llms-full.txt`, `openapi.json`, `404.html`, and the blog teaser on the landing page.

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

## Edit the docs page

Edit `content/docs.md`. Update the `description` and `updated` fields in front matter when the change is substantial. The page builds a sticky table of contents from `##` and `###` headings in order. The FAQ section (`## FAQ`) is also turned into FAQPage structured data automatically.

The docs page includes sections for riders, mountain staff, developers, and AI agents. Keep tables about the public API in sync with `buildOpenApi()` at the bottom of the generator and with `backend/server/routes/public.js`.

## Where the blog is linked

The blog is deliberately quiet:

- A "Field notes" band on the landing page, updated by the generator from the latest three posts.
- A `Blog` link in the site footer on landing, privacy, contact, blog, docs, and 404 pages.
- A `Blog` link in the app footer on vrtiq.com and in the native shells.
- Machine-readable files: sitemap, RSS feed, and `llms.txt`.

Do not add a blog link to the header navigation or to the app's top bar.

## SEO checklist the build already covers

Each generated page includes:

- One `h1`, a unique title, and a unique meta description.
- A self-referencing canonical URL on `https://vrtiq.com`.
- Open Graph and Twitter card tags with image dimensions and alt text.
- `robots` rules. Staff, sign-in, and utility routes are `noindex`.
- Breadcrumb navigation and BreadcrumbList structured data.
- JSON-LD for Organization and WebSite on every page, plus:
  - WebApplication and WebPage on the landing page and app shell
  - BlogPosting and WebPage on articles
  - Blog and CollectionPage on the blog index
  - TechArticle, WebPage, and FAQPage on the docs page
- RSS autodiscovery and a Markdown alternate link.
- A semantic `article`, `time`, and heading structure with no JavaScript needed to read the content.

Site-wide files:

- `robots.txt` allows public pages and AI search crawlers and blocks staff paths.
- `sitemap.xml` lists every indexable URL with a last-modified date.
- `feed.xml` is a valid RSS 2.0 feed.
- `llms.txt` is a short map for AI tools; `llms-full.txt` holds the docs and every article as Markdown.
- `openapi.json` is an OpenAPI 3.1 description of the public API.
- `landing/404.html` is a real 404 page with `noindex`. It still redirects old app paths such as `/admin` to `/app/admin`.

## App metadata

`index.html` holds the default `/app/` metadata so previews work before JavaScript loads. `src/lib/seo.js` updates the title, description, robots rule, social titles, and canonical URL as the rider moves between routes. `scripts/build-landing.mjs` writes separate static HTML copies for direct visits to `/app/lifts`, `/app/privacy`, `/app/contact`, `/app/admin/*`, and `/app/login`. Keep the route metadata in `build-landing.mjs` and `src/lib/seo.js` in sync.

## Shared landing metadata

`landing/index.html`, `landing/privacy.html`, and `landing/contact.html` are hand-written. If you add or rename a top-level public page, update:

1. Its own title, description, canonical, and social tags.
2. `landing/sitemap.xml` (or add it to `buildSitemap` in the generator).
3. `landing/llms.txt` (or `buildLlmsTxt`).
4. Footer links in all static pages and in `renderFooter()`.
