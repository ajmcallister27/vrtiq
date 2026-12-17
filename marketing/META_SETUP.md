# Meta setup — one login for Facebook and Instagram posting

This is the one-time setup for the daily poster. You log in to Facebook once. The same login grants access to the linked Instagram business account, so there is no separate Instagram password step. Meta's screen labels shift from time to time; if a label differs, follow the same kind of setting in the current dashboard.

## Before you start

You need:

- A **Facebook Page** for vrtIQ and a Facebook personal account that can manage it.
- An **Instagram professional (Business) account** for vrtIQ. Publishing through the Graph API needs a business account linked to the Page.
- Access to the repo's Actions secrets (you are the repo owner).

## Step 1 — Link Instagram to the Facebook Page

1. In the Instagram app: **Settings and activity → Account type and tools → Switch to professional account**. Choose **Business**.
2. In the Facebook app or Meta Business Suite: open the vrtIQ Page → **Settings → Linked accounts → Instagram** (or **Business settings → Accounts → Instagram accounts**) and connect the vrtIQ Instagram account.
3. Confirm the link in Meta Business Suite → **Settings → Business assets**: select the Instagram account, then **Connected assets** and confirm the Facebook Page is listed. If it is not, add the Page.
4. Optional: give the Page and Instagram account to the same Business portfolio, if you use one. Keep your Facebook user as an admin on both.

Check: open the Facebook Page as a visitor. The Instagram username should appear in the Page header or About section if it is linked. If you cannot find a link option, try from a desktop browser; mobile menus differ.

## Step 2 — Create the Meta app

1. Go to <https://developers.facebook.com/apps/> and log in with the Facebook account that manages the Page.
2. Click **Create app**. If asked for a use case, choose **Other**, then app type **Business**. Name it `vrtIQ Social Poster`, add your email, and choose or create a Business portfolio when asked. You can keep the app in **Development** mode.
3. On the app dashboard, add the **Facebook Login** product (not "Facebook Login for Business"). When asked for a platform, choose **Website**.
4. Go to **Facebook Login → Settings**:
   - Add this exact URI to **Valid OAuth Redirect URIs**: `http://localhost:8787/callback`
   - Enable **Client OAuth Login**, **Web OAuth Login**, and **Enforce HTTPS** only if you use an HTTPS redirect (the local helper uses HTTP on localhost, so leave it off for now if Meta allows it; a plain localhost redirect works in Development mode).
   - Save changes.
5. If the helper asks for a redirect URI override, set `META_REDIRECT_URI` and add the same URI in the Meta app.
6. Go to **App settings → Basic** and copy the **App ID** and **App secret** (click Show). Treat the App secret like a password. Never commit it or paste it in chat.
7. Go to **App roles → Roles** and confirm your Facebook account is listed as **Administrator** (you may be added automatically when you create the app). If not, add yourself. This is what lets the app use these permissions without full App Review while it is in Development mode on your own Page and Instagram account.
8. If you later want other businesses to use this app, you will need Meta App Review, Business Verification, and possibly a privacy policy URL. That is not needed for your own Page and Instagram account.

## Step 3 — Log in once

1. In the project folder, create `.env.social` with the two app values (it is gitignored):

   ```
   META_APP_ID=your-app-id
   META_APP_SECRET=your-app-secret
   ```

   Or pass them in the shell for one command. Use quotes around secrets with special characters.
2. Run:

   ```bash
   npm run social:connect
   ```

   The helper starts a local server on `http://localhost:8787`, opens your browser, and prints the login URL. If the browser does not open (for example, on a remote machine), copy the URL into a browser on the same machine; use `npm run social:connect -- --no-open` on a server and open the printed URL yourself.
3. In the Facebook window:
   - Log in to the Facebook account that manages the Page.
   - If Meta asks which Page you want to use, pick the vrtIQ Page. The helper also asks in the terminal if the login can see more than one Page.
   - Approve all requested permissions.
4. When the browser says **Login received**, return to the terminal. It prints the Page and Instagram account it connected and writes `.env.social` with:

   ```
   FACEBOOK_PAGE_ID=...
   FACEBOOK_PAGE_NAME=...
   FACEBOOK_PAGE_ACCESS_TOKEN=...
   INSTAGRAM_USER_ID=...
   INSTAGRAM_USERNAME=...
   ```

   It keeps `META_APP_ID`, `META_APP_SECRET`, and any existing `MARKETING_API_KEY` in that file for future reconnects. The file permission is set to owner-only where the file system supports it.

5. Read the terminal warnings. If Instagram is **NOT LINKED** or the account type is not **BUSINESS**, fix Step 1 and run `npm run social:connect` again. The helper still saves Facebook credentials; Instagram will stay in dry-run mode until `INSTAGRAM_USER_ID` is present.

## Step 4 — Preview, then push the posting secrets

1. Preview today's captions without posting:

   ```bash
   npm run social:dry
   ```

   This prints both captions, tries the live board line, and writes `.social-outbox/YYYY-MM-DD.json`. Nothing is sent to Meta.

2. Add the secrets to GitHub. The easy way (needs the GitHub CLI, `gh auth login` once):

   ```bash
   npm run social:secrets
   ```

   Or by hand: GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:

   | Secret | Value source | Required |
   | --- | --- | --- |
   | `FACEBOOK_PAGE_ID` | `FACEBOOK_PAGE_ID` in `.env.social` | Yes |
   | `FACEBOOK_PAGE_ACCESS_TOKEN` | `FACEBOOK_PAGE_ACCESS_TOKEN` in `.env.social` | Yes |
   | `INSTAGRAM_USER_ID` | `INSTAGRAM_USER_ID` in `.env.social` | Yes |
   | `GRAPH_API_VERSION` | `v27.0` | No |
   | `MARKETING_API_KEY` | Read-scope key from vrtIQ `/admin/accounts` | No, but recommended |

   For the live caption line, create an API key on `/admin/accounts` with scope **read** and copy it into `.env.social` as `MARKETING_API_KEY` before running `npm run social:secrets`. If you skip the key, the workflow asks for a first-party app session with the `https://vrtiq.com` Origin instead. That works while app sessions are enabled, but an issued key is cleaner for a scheduled job and can be revoked on its own.

3. In GitHub: **Actions → Daily social posts (Alpental + Snoqualmie West) → Run workflow**.
   - First run: check **Dry run only**. Open the workflow log and the `social-outbox-*` artifact. Confirm both captions and `social/<file>.jpg` look right.
   - Second run: leave **Dry run only** unchecked. Confirm the workflow log shows `facebook: published` and `instagram: published`, then open both profiles and check the live posts.
4. If the workflow is disabled, open the Actions tab and enable it. Scheduled runs use the default branch (`master`).

## Permissions requested

| Permission | Why vrtIQ needs it |
| --- | --- |
| `pages_show_list` | List the Pages your Facebook login can manage. |
| `pages_read_engagement` | Read basic Page information. |
| `pages_manage_posts` | Publish photo posts to the Page. |
| `instagram_basic` | Find the Instagram business account linked to the Page. |
| `instagram_content_publish` | Create and publish Instagram image posts. |

No permission is requested for reading messages, posting comments, or managing ads. The helper does not request `ads_management` or `instagram_manage_messages`.

## How posting works

- **Facebook:** `POST https://graph.facebook.com/v27.0/{page-id}/photos` with `url`, `caption`, and the Page access token. The image URL is `https://vrtiq.com/social/<file>.jpg`.
- **Instagram:** `POST /{ig-user-id}/media` with `image_url` and `caption` creates a container. The script polls `GET /{container-id}?fields=status_code,status` until `FINISHED`, then calls `POST /{ig-user-id}/media_publish` with `creation_id`. It reads the permalink for the outbox log.
- **Image format:** JPEG, 1080×1350 (4:5), sRGB. Instagram feed accepts this ratio. Keep images below 8 MB; the committed files are about 130 KB each.
- **Rate limits:** One Facebook post and one Instagram post per day is far below the Graph API limits. Instagram allows up to 50 API-published posts per rolling 24 hours.

## Troubleshooting

| Error or symptom | Likely cause | Fix |
| --- | --- | --- |
| `Meta login failed: ...` or "URL blocked" in the browser | Redirect URI in the Meta app does not match `http://localhost:8787/callback`. | Add the exact URI under Facebook Login → Settings. Check for a trailing slash or `https`. |
| `No Facebook Pages were returned` | Login has no Page role, or `pages_show_list` was not granted. | Use the Facebook account that manages the Page, add it as an app Administrator, and approve all permissions. |
| `(#200) Requires instagram_content_publish permission` or similar | Instagram was not approved, or the app lacks the permission, or the user lacks a role on the app. | Rerun `npm run social:connect`, approve all permissions, and confirm your user is an app Administrator. |
| `(#10) Application does not have permission` | App is in Development mode and your user has no app role, or the Page is not granted to the app. | Add your user to App roles → Roles. Reconnect. |
| `(#190) Error validating access token` / `(#102) Session has expired` | Token expired or was revoked (password change, removed permission, Page role change). | Run `npm run social:connect`, then `npm run social:secrets`. |
| `Instagram media container failed` or `(#9004)` / `Media ID not ready` | Image URL not reachable, wrong aspect ratio, or container still processing. | Open the image URL in a private browser window. Confirm it returns a JPEG from `https://vrtiq.com/social/...`. The script waits up to 45 seconds for processing. |
| `Only photo or video can be accepted as media type` / `Invalid image URL` | `PUBLIC_SITE_URL` is wrong, GitHub Pages has not deployed the new image yet, or the file is not JPEG. | Push `landing/social/` to `master`, wait for the Pages workflow, test the URL, then rerun. |
| `Instagram account is not a business account` | The linked account is Creator or Personal, or not linked. | Convert to Business, link it to the Page, reconnect. |
| Workflow run says dry run and no posts appear | Repo secrets are missing or empty. | Add `FACEBOOK_PAGE_ID`, `FACEBOOK_PAGE_ACCESS_TOKEN`, `INSTAGRAM_USER_ID` in Actions secrets. Rerun. |
| Workflow succeeds but no live line in captions | `MARKETING_API_KEY` is missing and the app-session fallback failed, both mountains are closed, or the API was down. | Check the workflow log for the warning. Add a read-scope API key as `MARKETING_API_KEY`. |
| No scheduled run at 15:10 UTC | GitHub disables schedules after 60 days without repo activity, or Actions are disabled for the repo. | Run the workflow by hand or push a commit. Each in-season content update keeps the schedule active. |

## Token lifecycle and security

- The helper exchanges the short-lived login code for a long-lived user token, then reads Page tokens from `/me/accounts`. A Page token from a long-lived user token normally stays valid until the user changes their Facebook password, removes the app, loses the Page role, or Meta otherwise invalidates it. Treat it as long-lived but not permanent.
- `.env.social` is listed in `.gitignore`. Do not commit it, paste it into issues, or put values in screenshots.
- If a token or the App secret leaks: in the Meta app dashboard, reset the App secret; in Facebook **Settings → Apps and websites**, remove the vrtIQ app; in GitHub, delete and re-add the affected Actions secrets after reconnecting. On vrtIQ, revoke any exposed `MARKETING_API_KEY` at `/admin/accounts`.
- To disconnect cleanly, delete the Actions secrets, revoke the app under Facebook **Settings → Apps and websites**, and delete `.env.social`.

## Sources

- Meta Graph API — Page photos: <https://developers.facebook.com/docs/graph-api/reference/page/photos/>
- Meta Graph API — Instagram content publishing: <https://developers.facebook.com/docs/instagram-platform/content-publishing/>
- Meta — Facebook Login manual flow: <https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow/>
