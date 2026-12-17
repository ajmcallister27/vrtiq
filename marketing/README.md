# vrtIQ marketing

This folder holds the local growth strategy and the daily social posting system for **Alpental** and **Summit at Snoqualmie-West** only. Read [STRATEGY.md](STRATEGY.md) for the full plan, [META_SETUP.md](META_SETUP.md) for the one-time Meta login, [OUTREACH.md](OUTREACH.md) for partner and local pitches, and [ASO.md](ASO.md) for store listing copy.

## What runs automatically

- One post per day to the Facebook Page and the linked Instagram business account. Each post is the same idea tuned for each platform.
- The daily topic comes from `marketing/config.json` (14-post cycle). The caption adds a live line from the vrtIQ board when lifts are open, then falls back to evergreen copy.
- The image is a pre-built 1080×1350 JPEG in `landing/social/`, served from `https://vrtiq.com/social/`.
- The GitHub Actions workflow `.github/workflows/social-daily.yml` runs every day at **15:10 UTC** (7:10 a.m. PST / 8:10 a.m. PDT).
- Runs pause automatically outside the ski season dates in `config.json`.
- If the posting secrets are missing, the script does a **dry run**: it prints both captions, writes `.social-outbox/YYYY-MM-DD.json`, and uploads it as a workflow artifact. Nothing is posted.
- Each run is logged in the artifact. A rerun on the same day does not post twice if the outbox file is still there on that machine. A fresh GitHub runner starts empty, so do not rerun a successful daily workflow by hand unless you want a second post.

## One-time setup (about 15 minutes)

You log in once. After that, daily posting needs no action.

1. Confirm your Instagram account is a professional (Business) account and is linked to the vrtIQ Facebook Page. See [META_SETUP.md](META_SETUP.md).
2. Create the Meta app and add `META_APP_ID` and `META_APP_SECRET` to `.env.social`.
3. Run `npm run social:connect`. A browser opens Facebook Login once. Approve the Page and Instagram permissions and pick the vrtIQ Page. The helper writes `.env.social` with the Page id, Page access token, and Instagram business account id.
4. Run `npm run social:dry` to preview today's captions.
5. Run `npm run social:secrets` to push the posting secrets to GitHub Actions (`gh` CLI required), or add them by hand in GitHub → repo **Settings → Secrets and variables → Actions**:
   - `FACEBOOK_PAGE_ID`
   - `FACEBOOK_PAGE_ACCESS_TOKEN`
   - `INSTAGRAM_USER_ID`
   - optional: `GRAPH_API_VERSION`, `MARKETING_API_KEY`
6. Open the repo on GitHub → **Actions** → **Daily social posts (Alpental + Snoqualmie West)** → **Run workflow**. First run with `dry_run` checked, then run it once with `dry_run` off to confirm live posting.
7. Set the Instagram bio link to `https://vrtiq.com/app/?utm_source=instagram&utm_medium=profile_bio` and the Facebook Page website to `https://vrtiq.com/app/?utm_source=facebook&utm_medium=page_website`.

To make the live line in captions, `scripts/social.mjs` needs read access to the locked API. Without `MARKETING_API_KEY`, it asks for a short-lived app session with the `https://vrtiq.com` Origin. This works while the API allows first-party sessions. For a durable server-to-server setup, create a read-scope key on `/admin/accounts` and add it as the `MARKETING_API_KEY` secret. That key can be revoked at any time.

## Commands

| Command | What it does |
| --- | --- |
| `npm run social:plan` | List the next 14 daily posts with dates and images. Add `-- --days 30` for more. |
| `npm run social:dry` | Preview today's Facebook and Instagram captions. Publishes nothing. |
| `npm run social:post` | Publish today's post to both platforms (needs `.env.social` or env vars). |
| `npm run social:post -- --date 2026-12-20 --post both-snow --platform instagram` | Post one chosen post on one date or platform. |
| `npm run social:connect -- --no-open` | Reconnect Meta login and rewrite `.env.social`. Use when a token is revoked or expired. |
| `npm run social:secrets` | Push secrets from `.env.social` to GitHub with `gh`. Add `-- --dry-run` to list names only. |
| `npm run social:images` | Rebuild the 14 JPEGs in `landing/social/` after editing `marketing/config.json`. Needs Chromium (`npx playwright install chromium`). |

## Files

| File | Purpose |
| --- | --- |
| `marketing/config.json` | Focus resorts, hashtags, season dates, and the 14 posts (image, headline, caption, tip). Edit copy here. |
| `marketing/STRATEGY.md` | Full marketing strategy, calendar, KPIs, paid plan, other channels, and status. |
| `marketing/META_SETUP.md` | Meta app setup, permissions, and troubleshooting. |
| `marketing/OUTREACH.md` | Partner, resort, club, and local media pitch templates. |
| `marketing/ASO.md` | App Store and Google Play listing copy for the native builds. |
| `scripts/social.mjs` | Daily selection, live caption line, Meta publishing, dry run, outbox. |
| `scripts/social-connect.mjs` | One-time Facebook Login helper that writes `.env.social`. |
| `scripts/social-secrets.mjs` | Copies posting secrets to GitHub Actions with `gh`. |
| `scripts/social-images.mjs` | Renders the social images from HTML with Playwright. |
| `scripts/social-env.mjs` | Small `.env` reader shared by the social scripts. |
| `.github/workflows/social-daily.yml` | Daily schedule, manual trigger with dry-run/date/post inputs, outbox artifact. |
| `landing/social/*.jpg` | Public images used by the posts. |

## Environment variables

| Name | Where | Notes |
| --- | --- | --- |
| `FACEBOOK_PAGE_ID` | `.env.social`, GitHub secret | Page that receives the Facebook photo post. |
| `FACEBOOK_PAGE_ACCESS_TOKEN` | `.env.social`, GitHub secret | Page token from `social:connect`. Also used for Instagram publishing. |
| `INSTAGRAM_USER_ID` | `.env.social`, GitHub secret | Linked Instagram business account id. |
| `GRAPH_API_VERSION` | optional | Defaults to `v27.0` from `config.json`. |
| `MARKETING_API_KEY` | optional | Read-scope vrtIQ API key for the live caption line. |
| `PUBLIC_SITE_URL` | optional | Defaults to `https://vrtiq.com`; used for image and UTM links. |
| `DRY_RUN` | optional | `true` forces a dry run. |
| `MARKETING_SKIP_LIVE` | optional | `1` skips the live board call. |

`.env.social` and `.social-outbox/` are gitignored. Never commit or paste token values.

## Limits

- Live posting needs a Meta app owned by you, with your Facebook user in an app role, and a Facebook Page linked to an Instagram professional account. Meta does not need full App Review for accounts with a role on the app while the app is in Development mode.
- The Page token is long-lived but can be revoked by a password change, permission removal, or a Page role change. If posting fails with a token error, run `npm run social:connect` and `npm run social:secrets` again.
- GitHub disables scheduled workflows after 60 days without repository activity. Push a commit or run the workflow by hand to keep it active.
- This system posts only. It does not auto-like, auto-comment, auto-follow, or send DMs. Those actions break platform rules and look like spam.
- Nothing in this repository posts on its own until you complete the Meta login and add the GitHub secrets. That part needs your accounts.
