# vrtIQ marketing

This folder holds the local growth strategy and the social posting system for **Alpental** and **Summit at Snoqualmie-West** only. Read [STRATEGY.md](STRATEGY.md) for the full plan, [META_SETUP.md](META_SETUP.md) for the one-time Meta login, [OUTREACH.md](OUTREACH.md) for partner and local pitches, and [ASO.md](ASO.md) for store listing copy.

## What runs automatically

- The **schedule lives in the admin page** at `/admin/social` (super admin only). It shows every upcoming Facebook and Instagram post. You can edit captions, change the date and time, pick platforms, add an image post, delete a draft, publish now, or retry a failed post.
- On first use the backend seeds 14 image posts from the 14-post cycle in `marketing/config.json` (built into `backend/private/social-defaults.json`) at 15:10 UTC (7:10 a.m. PST / 8:10 a.m. PDT), one per day. Seeding happens once; edit existing posts on the admin page.
- The Gramming facts image is a pre-built 1080×1350 JPEG in `landing/social/`, served from `https://vrtiq.com/social/`.
- **Reel studio:** upload a video of you following one of the scripts in `marketing/reel-scripts.json` (or your own lines). The background editor cuts long pauses and dead air, trims the clip to 3–90 seconds, frames it at 1080×1920 (centre crop for vertical clips, blurred fill for wide clips), and adds the hook title, word-by-word caption chunks, a call to action, and the vrtIQ watermark. The finished reel joins the schedule and shows a preview on the admin page.
- Processed reel files are stored in the database in chunks and served to Meta from unguessable public links under `/api/v1/social/media/`. This keeps reels working when Render restarts. Raw uploads are temporary and deleted after editing.
- The GitHub Actions workflow `.github/workflows/social-daily.yml` runs **every 15 minutes** (`node scripts/social.mjs --due`). It asks the backend for posts that are due, publishes them through the Meta Graph API (Page photos, Page reels, Instagram feed and Reels), and reports each result back to the backend.
- If Meta secrets are missing, nothing is posted and the post stays scheduled. A failed publish gets up to 3 attempts with a 10-minute delay; after that the post is marked **Failed** and gets a **Retry** button on `/admin/social`. A successful post moves to **Published** with its Facebook and Instagram links.
- Runs outside the ski season dates are skipped by the seeding cycle in `config.json`. You can still schedule a reel or image post for any date.

## One-time setup (about 15 minutes)

You log in once. After that, scheduled posting needs no action.

1. Confirm your Instagram account is a professional (Business) account and is linked to the vrtIQ Facebook Page. See [META_SETUP.md](META_SETUP.md).
2. Create the Meta app and add `META_APP_ID` and `META_APP_SECRET` to `.env.social`.
3. Run `npm run social:connect`. A browser opens Facebook Login once. Approve the Page and Instagram permissions and pick the vrtIQ Page. The helper writes `.env.social` with the Page id, Page access token, and Instagram business account id.
4. In the app admin, open **Admin accounts** and create an API key with scope **read + social**. Copy it into `.env.social` as `MARKETING_API_KEY`.
5. Run `npm run social:dry` to check the connection and print due posts without publishing.
6. Run `npm run social:secrets` to push the posting secrets to GitHub Actions (`gh` CLI required), or add them by hand in GitHub → repo **Settings → Secrets and variables → Actions**:
   - `MARKETING_API_KEY` (required: `read` + `social` scopes; `read` adds the live board line, `social` reads the due queue and posts results)
   - `FACEBOOK_PAGE_ID`
   - `FACEBOOK_PAGE_ACCESS_TOKEN`
   - `INSTAGRAM_USER_ID`
   - optional: `GRAPH_API_VERSION`, `MARKETING_API_URL` (defaults to `https://vrtiq.onrender.com/api/v1`)
7. Open the repo on GitHub → **Actions** → **Daily social posts (Alpental + Snoqualmie West)** → **Run workflow**. First run with `dry_run` checked to read captions in the log, then run it with `dry_run` off to confirm live posting.
8. Set the Instagram bio link to `https://vrtiq.com/app/?utm_source=instagram&utm_medium=profile_bio` and the Facebook Page website to `https://vrtiq.com/app/?utm_source=facebook&utm_medium=page_website`.

The Render backend needs the `ffmpeg-static` and `ffprobe-static` packages from `backend/package-lock.json` (`npm ci` in `backend/`). Reel uploads need a temporary directory, which defaults to `data/social-uploads`; set `SOCIAL_UPLOAD_DIR` if you want another path. Set `SOCIAL_WORKER_DISABLED=true` to turn off the background editor worker.

## Commands

| Command | What it does |
| --- | --- |
| `npm run social:plan` | List the next 14 template-cycle dates from `marketing/config.json` with images. Add `-- --days 30` for more. |
| `npm run social:dry` | Ask the API for due posts and print their captions and media links. Publishes nothing and reports nothing. |
| `npm run social:post` | Publish everything due now to the enabled platforms. Used by the workflow; needs `MARKETING_API_KEY` and Meta secrets. |
| `node scripts/social.mjs --due --dry-run` | Same as the workflow dry run. |
| `npm run social:connect -- --no-open` | Reconnect Meta login and rewrite `.env.social`. Use when a token is revoked or expired. |
| `npm run social:secrets` | Push secrets from `.env.social` to GitHub with `gh`. Add `-- --dry-run` to list names only. |
| `npm run social:images` | Rebuild the 14 JPEGs in `landing/social/` after editing `marketing/config.json`. Needs Chromium (`npx playwright install chromium`). |
| `npm run build:content` | Rebuild `backend/private/social-defaults.json` from `marketing/config.json` and `marketing/reel-scripts.json`. |

## Files

| File | Purpose |
| --- | --- |
| `marketing/config.json` | Focus resorts, hashtags, season dates, schedule time, and the 14 image-post templates (image, headline, caption, tip). |
| `marketing/reel-scripts.json` | Reel script templates (hook title, spoken lines, call to action, style, caption) shown in the admin reel studio. |
| `marketing/STRATEGY.md` | Full marketing strategy, calendar, KPIs, paid plan, other channels, and status. |
| `marketing/META_SETUP.md` | Meta app setup, permissions, and troubleshooting. |
| `marketing/OUTREACH.md` | Partner, resort, club, and local media pitch templates. |
| `marketing/ASO.md` | App Store and Google Play listing copy for the native builds. |
| `scripts/social.mjs` | Due-post publisher: live caption line, Facebook and Instagram photo/Reel publishing, dry run, results reporting. |
| `scripts/social-connect.mjs` | One-time Facebook Login helper that writes `.env.social`. |
| `scripts/social-secrets.mjs` | Copies posting secrets to GitHub Actions with `gh`. |
| `scripts/social-images.mjs` | Renders the social images from HTML with Playwright. |
| `scripts/social-env.mjs` | Small `.env` reader shared by the social scripts. |
| `.github/workflows/social-daily.yml` | 15-minute schedule and manual trigger with a `dry_run` input. |
| `landing/social/*.jpg` | Public images used by the image posts. |

The admin page is `src/pages/AdminSocial.jsx`. The backend schedule, publishing, and reel editor live in `backend/server/lib/socialPosts.js`, `reelPlan.js`, `reelEngine.js`, `reelWorker.js`, `socialMedia.js`, `backend/server/routes/social.js`, and the `/social/*` routes in `backend/server/routes/admin.js`.

## Environment variables

| Name | Where | Notes |
| --- | --- | --- |
| `MARKETING_API_KEY` | `.env.social`, GitHub secret | Required. vrtIQ API key with `read` + `social` scopes. `read` adds the live board line; `social` reads `/api/v1/social/due` and posts results. |
| `FACEBOOK_PAGE_ID` | `.env.social`, GitHub secret | Page that receives the Facebook photo and Reel posts. |
| `FACEBOOK_PAGE_ACCESS_TOKEN` | `.env.social`, GitHub secret | Page token from `social:connect`. Also used for Instagram publishing. |
| `INSTAGRAM_USER_ID` | `.env.social`, GitHub secret | Linked Instagram business account id. |
| `GRAPH_API_VERSION` | optional | Defaults to `v27.0` from `config.json`. |
| `MARKETING_API_URL` | optional | Defaults to `https://vrtiq.onrender.com/api/v1`. |
| `PUBLIC_SITE_URL` | optional | Defaults to `https://vrtiq.com`; used for image and UTM links. |
| `DRY_RUN` | optional | `true` forces a dry run. |
| `MARKETING_SKIP_LIVE` | optional | `1` skips the live board call. |
| `SOCIAL_UPLOAD_DIR` | Render env (optional) | Temporary folder for raw reel uploads. Defaults to `data/social-uploads`. |
| `SOCIAL_WORKER_DISABLED` | Render env (optional) | `true` turns off the background reel editor worker. |

`.env.social` is gitignored. Never commit or paste token values.

## Limits

- Live posting needs a Meta app owned by you, with your Facebook user in an app role, and a Facebook Page linked to an Instagram professional account. Meta does not need full App Review for accounts with a role on the app while the app is in Development mode.
- Reels must be 3–90 seconds after pause cuts (Facebook Reels limit). Uploads can be up to 250 MB and 420 seconds, in MP4, MOV, M4V, WebM, or MKV. The source video is temporary and is removed after editing.
- Processed reels are stored in the database (chunked BLOBs in Turso). Large reels use more database storage and upload time, so keep source clips short and steady.
- The Page token is long-lived but can be revoked by a password change, permission removal, or a Page role change. If posting fails with a token error, run `npm run social:connect` and `npm run social:secrets` again.
- GitHub disables scheduled workflows after 60 days without repository activity, and scheduled runs can start a few minutes after the 15-minute mark. Push a commit or run the workflow by hand to keep it active.
- This system posts only. It does not auto-like, auto-comment, auto-follow, or send DMs. Those actions break platform rules and look like spam.
- Nothing in this repository posts on its own until you complete the Meta login and add the GitHub secrets. That part needs your accounts.
