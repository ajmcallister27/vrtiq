# vrtIQ marketing strategy — Alpental + Summit at Snoqualmie-West

**Version:** 1.0 · December 17, 2026  
**Scope:** Launch marketing for two mountains only: Alpental and Summit at Snoqualmie-West. Do not add more mountains to paid or organic promotion until the expansion gates at the end of this document are met.

## 1. Objective

Make vrtIQ the first app Puget Sound skiers and snowboarders open on a Snoqualmie Pass day.

The plan has three jobs:

1. **Reach local riders every day** with useful, specific lift-line and timing advice for Alpental and West.
2. **Turn attention into app opens** with one clear link and no sign-up.
3. **Build a repeatable base** of content, SEO, partners, and paid tests that can scale when other mountains are added.

The daily Facebook and Instagram posting is complete and automated. This document covers the full plan around it: brand rules, calendar, KPIs, paid media, other channels, launch checklist, and expansion gates.

## 2. Positioning and brand rules

**One line:** Live lift waits, arrival forecasts, snow, and the best reachable next lift for Alpental and Summit at Snoqualmie-West. Free, pass-agnostic, no account, no ads.

What makes vrtIQ different from a resort status page:

- **Wait now plus arrival forecast.** A line at the bottom is not the line you meet at the top.
- **Reachable next lift.** Suggestions follow open connections. It will not send you across a closed crossover.
- **Honest labels.** Measured waits come from rider reports. Forecasts are labeled as forecasts. A closed lift is never shown as a zero-minute wait.
- **Offline-ready and hands-free.** The last board works without signal, and voice cues read the next-lift call at the top of the chair.

Rules for every post, ad, and pitch:

- Say **independent guide**. Never suggest vrtIQ is official or endorsed by the resorts unless a signed partnership exists.
- Never invent a wait time, lift status, snow total, or quote. Live lines come from the API or are left out.
- Do not promise "shortest line every time." Promise a faster read on the board.
- Keep the voice practical and local. Short sentences. No hype, no emojis in every line, no fake urgency.
- Use title case hashtags on Facebook and lowercase hashtags on Instagram, 4 tags on Facebook and 12 on Instagram. The pools are in `marketing/config.json`.
- Do not automate likes, comments, follows, or DMs. The automation posts only. Reply to comments by hand.

## 3. Audience and timing

| Segment | Where they are | What they care about | Best hook |
| --- | --- | --- | --- |
| Seattle and Eastside day-trippers (25–45) | Seattle, Bellevue, Issaquah, Redmond, Kirkland | Drive time, parking, whether the pass is worth it today | "Check before you leave the lot" |
| Snoqualmie Valley locals | North Bend, Snoqualmie, Fall City, Issaquah | Fast reads, early laps, wind holds, which chair to start on | Lift-specific tips, West crossover |
| Alpental regulars | Ikon pass holders, advanced riders, snowboarders | Steep terrain, Armstrong vs. Chair 2, International cat-track | "Wait now vs. wait when you arrive" |
| West families and newer riders | Families, beginners, intermediate riders | Easy lifts, Little Thunder, which base is calmer | "A quieter start at West" |
| Pass-agnostic riders | Skiers with Ikon, Epic, Indy, or single-day tickets | A tool that works without a pass login | "Free. No account. No pass required." |

**Best posting time:** early morning, before the drive. The scheduled workflow runs at **15:10 UTC**: 7:10 a.m. PST in winter and 8:10 a.m. PDT in summer. That covers the pre-commute and pre-mountain decision window all season. The best secondary slot is **4:30–5:30 p.m. PT** for the next-day plan. Test one evening post per week on Instagram Stories or a second feed post after 30 days.

**Weekly rhythm (when you add manual Stories or extra posts):**

- **Monday:** how to read the board (forecast vs. measured wait, arrival time).
- **Tuesday:** Alpental chair spotlight.
- **Wednesday:** Summit at Snoqualmie-West chair or timing tip.
- **Thursday:** compare the two boards or plan the weekend.
- **Friday:** timing and crowd waves, "when to go" advice.
- **Saturday:** live day energy, new snow, status changes.
- **Sunday:** simple tip, no-account reminder, or reshare a rider question.

The daily automation already rotates this mix through the 14-post cycle. Use manual Stories on powder days and holidays when you can.

## 4. Channel setup checklist

### Instagram (do once)

- [ ] Switch to a **professional (Business)** account. Link it to the vrtIQ Facebook Page in Meta Business Suite.
- [ ] Name field for search: `vrtIQ · Alpental + Snoqualmie West lifts` (the name field is searchable; the username stays `vrtiq`).
- [ ] Bio:
  ```
  Live lift waits + forecasts for Alpental and Summit at Snoqualmie-West.
  Free. No account. No ads.
  vrtiq.com/app
  ```
- [ ] Link in bio: `https://vrtiq.com/app/?utm_source=instagram&utm_medium=profile_bio`
- [ ] Add highlights with real screenshots: **Alpental**, **West**, **Snow days**, **How it works**. Cover each in 3–5 frames.
- [ ] Pin the three strongest posts: "Two boards. One decision.", "Live waits. No sign-up. No ads.", and a live-day screenshot post.
- [ ] Turn off auto-added "Suggested for you" noise where possible. Keep the grid focused on the 4 brand tones in `landing/social/`.

### Facebook Page (do once)

- [ ] Page name: `vrtIQ — Alpental & Snoqualmie West lift waits`.
- [ ] Category: **App** or **Sports & Recreation** (pick the one Meta offers for your Page). Add "North Bend, Washington" as the location if a location field is required.
- [ ] Short description: `Live lift waits, forecasts, snow, and the best reachable next lift for Alpental and Summit at Snoqualmie-West. Free, no account.`
- [ ] Website: `https://vrtiq.com/app/?utm_source=facebook&utm_medium=page_website`
- [ ] Call-to-action button: **Learn more** or **Use app** if available, pointing to the app link.
- [ ] Cover photo and profile photo: use the vrtIQ mark from `landing/favicon.svg` and a clean screenshot from `landing/assets/app-board-wide.webp`.
- [ ] Posting schedule stays on the Page, not a personal profile. Do not switch the Page identity when posting.

### Profile audit before launch

- [ ] Both profiles show the same name, logo, and link.
- [ ] Instagram and Facebook are linked through Meta Business Suite, and the Page shows the Instagram account under **Linked accounts**.
- [ ] A test dry run from `npm run social:dry` looks right for both captions.

## 5. What the daily automation does

| Time | Step | File |
| --- | --- | --- |
| Every 15 minutes | GitHub Actions checks out the repo on Node 24 and asks the backend for due posts. | `.github/workflows/social-daily.yml` |
| | Seed cycle starts 14 image posts from `config.json`; edit times, captions, and platforms on `/admin/social`. | `scripts/social.mjs`, backend schedule |
| | Reads the live board with `MARKETING_API_KEY` (or a first-party app session) and adds a short live line if at least one focus lift is open. | `scripts/social.mjs` |
| | Builds a Facebook caption with a full UTM link and an Instagram caption with "link in bio". | `scripts/social.mjs` |
| | Posts the 1080×1350 JPEG to the Page with `POST /{page-id}/photos`. | Graph API `v27.0` |
| | Creates an Instagram media container, waits for `FINISHED`, then publishes it. | Graph API `v27.0` |
| | Reports each platform result to the backend and records it on `/admin/social`. | workflow |
| If secrets are missing | Prints captions and posts nothing. The post stays scheduled. | `scripts/social.mjs` |

**Captions:** On Facebook, the app link includes `utm_source=facebook&utm_medium=organic_social&utm_campaign=daily_<post-id>`. On Instagram, captions show `vrtiq.com/app` with "link in bio" because caption links are not clickable. The bio link uses `utm_source=instagram&utm_medium=profile_bio`.

**Season pause:** The workflow keeps running in summer but `scripts/social.mjs` exits early outside `season.start` to `season.end`. Update both dates in `marketing/config.json` before the next season. Use `--post <id> --force` from a manual workflow run for an off-season special (opening day announcement, season pass giveaway, guide link).

**Live line examples:**

- `Live check (7:12 AM PST): Alpental: 4 of 5 lifts open · avg wait 11 min · 6 in new snow (24h) | Summit at Snoqualmie-West: 3 of 5 lifts open · avg wait 8 min · 2 in new snow (24h). Check the board for the latest.`
- If no focus lift is open, or the API call fails, the live line is left out and the evergreen caption posts. It never says "0 min" for a closed lift.

**Manual overrides:** Actions → **Daily social posts (Alpental + Snoqualmie West)** → **Run workflow** with:

- `dry_run` checked to preview without posting.
- `date` set to `YYYY-MM-DD` to preview or schedule another day's post.
- `post_id` set to one of the ids below to force a topical post (for example, `both-snow` on a powder day).
- Or leave all inputs empty for normal daily posting.

**Token upkeep:** The Page token is long-lived, not immortal. If a run fails with Meta error code 190 or 102, run `npm run social:connect` and `npm run social:secrets` again. Check the first live workflow run after each reconnect.

## 6. Content cycle (14 days)

Each post has one image, a headline, a caption body, and a field-note tip in `marketing/config.json`. Alpental gets 5 posts, West gets 5, and both mountains get 4.

| # | Post id | Focus | Angle | Image tone |
| --- | --- | --- | --- | --- |
| 1 | `alpental-armstrong` | Alpental | Is Armstrong the move today? Compare base wait with reachable chairs. | night |
| 2 | `alpental-before-you-park` | Alpental | Morning routine before you park. | ice |
| 3 | `alpental-wait-vs-arrival` | Alpental | Wait now vs. arrival forecast; measured vs. forecast labels. | dawn |
| 4 | `alpental-international` | Alpental | Steep run, flat cat-track exit; exit notes on the lift card. | forest |
| 5 | `alpental-recheck` | Alpental | Recheck at the top; next reachable chair uses open connections. | dawn |
| 6 | `west-dodge-ridge` | West | Dodge Ridge at first lift; morning read at West. | dawn |
| 7 | `west-wildside-central` | West | Wildside to Central only when the crossover is open. | night |
| 8 | `west-julies` | West | Julie's or Pacific Crest? Wait plus ride time, not wait alone. | ice |
| 9 | `west-after-lunch` | West | The 1 p.m. reset; lines move in waves. | forest |
| 10 | `west-little-thunder` | West | Little Thunder; easier warm-up laps at West. | ice |
| 11 | `both-compare` | Both | Two boards. One decision. | dawn |
| 12 | `both-snow` | Both | New snow? Expect a line. Wind holds; closed is never zero. | ice |
| 13 | `both-no-account` | Both | Live waits. No sign-up. No ads. Offline saved board. | night |
| 14 | `both-how-it-works` | Both | Measured waits, labeled forecasts, independent guide. | forest |

**Reactive posting plan:**

- **Opening week / first big snow:** run `post_id: both-snow` or replace the day's image with a real app screenshot on Instagram Stories, then post the live board screenshot to the feed next morning. A real screenshot outperforms a graphic when the number is the story.
- **Wind hold or closed day:** do not joke about closures. Post a useful "check status before you drive" Story or let the evergreen post run.
- **Holiday weekends (Dec 26–Jan 2, MLK, Presidents' Day):** post an early "go early or go after 1 p.m." message. Run the workflow manually with `date`/`post_id` or add a Story by hand.
- **When a guide is updated:** share `alpental-lift-wait-times.html` or `summit-at-snoqualmie-lift-wait-times.html` on Facebook with a native link post. Save a Story frame for Instagram with the link sticker (manual).
- **UGC:** ask riders to reply with their worst line of the day. Repost a screenshot only with permission and credit. Never make up a testimonial.

## 7. KPIs and measurement

**Source of truth:** Meta Business Suite → Insights (reach, views, interactions, follower growth, link clicks) plus the vrtIQ API analytics and any site analytics you add. The UTM links separate Facebook vs. Instagram app opens. Instagram bio clicks come through in Instagram Insights.

Review every Monday for 10 minutes. Fill one row per week:

| Metric | How to read it | Why it matters |
| --- | --- | --- |
| Posts published | Count of successful published results on `/admin/social` | Consistency. Target: 7 of 7 days in season. |
| Reach (accounts) | Meta Business Suite, both platforms combined | Are we reaching new local riders? |
| Saves + shares | Instagram saves, Facebook shares | The strongest signal that the tip is useful. |
| Profile visits and bio clicks | Instagram Insights | Does the post make people curious? |
| Outbound app clicks | Link clicks on Facebook + bio clicks on Instagram, by UTM | Does attention become an app visit? |
| Followers | Net new per week | Slow, compounding asset. |
| Cost per click (paid only) | Spend ÷ outbound clicks | Whether paid traffic is worth scaling. |

**Targets (to adjust after 2 weeks of real baseline; these are goals, not forecasts):**

| Window | Consistency | Weekly reach | Weekly saves + shares | Weekly outbound app clicks | Followers |
| --- | --- | --- | --- | --- | --- |
| Days 1–30 | 7 posts/week | 500+ | 15+ | 25+ | +100 total across both |
| Days 31–60 | 7 posts/week + 3 manual Stories | 1,500+ | 40+ | 70+ | +300 total |
| Days 61–90 | 7 posts/week + 5 manual Stories | 3,000+ | 80+ | 140+ | +700 total |

If reach grows but app clicks stay flat, fix the call to action and bio link before spending money. If clicks grow but app opens do not, check that the landing page and `/app/` load fast on a phone.

**Weekly experiment (one at a time):**

1. Week 1–2: baseline only. Do not change anything.
2. Week 3: test a second photo post at 4:30 p.m. PT on Thursday (manual).
3. Week 4: test a carousel of three app screenshots against a graphic post.
4. Week 5: test a Facebook link post to a local guide vs. a photo post with the link in the caption.
5. Week 6: test a $5/day boost on the best organic post, 10-mile radius around Snoqualmie Pass plus Seattle metro.

## 8. Paid media plan (optional, after 30 days of organic data)

Start paid only after you have four full weeks of organic posts and a post that beat the others on saves or clicks.

| Item | Recommendation |
| --- | --- |
| Budget | $5–10/day for 14 days first ($70–$140 total). Do not scale before you know cost per click. |
| Objective | Traffic / link clicks to `https://vrtiq.com/app/?utm_source=meta&utm_medium=paid_social&utm_campaign=<post-id>` |
| Placements | Facebook Feed + Instagram Feed + Stories + Reels placement (single image adapts; check preview). |
| Geo | Snoqualmie Pass 25-mile radius plus Seattle metro (Seattle, Bellevue, Issaquah, Redmond, Kent, Tacoma edge). Exclude people who already click: create a 30-day engaged audience if the account is eligible. |
| Age / language | 22–55, English. Do not narrow by pass type; vrtIQ is pass-agnostic. |
| Interests (broad) | Skiing, Snowboarding, Summit at Snoqualmie, Snoqualmie Pass, Ikon Pass, winter sports. Keep one interest set, not stacked. |
| Creative | Use the best-performing organic JPEG from `landing/social/` plus one real app screenshot. Primary text from the winning caption. Headline: `Live waits for Alpental + West` with button **Learn more**. |
| Measurement | UTM campaign `paid_<post-id>`. Compare cost per outbound click and app opens. Stop any ad set above $1.50 per click after 3 days. |
| Retargeting (later) | If web traffic grows, add Meta Pixel or Conversions API to the landing page and app in a later project. Do not block this launch on it. |

Do not run "boost post" from the mobile app blindly. Use Ads Manager so the link and UTM are correct and the audience is limited to the two-mountain focus.

## 9. Other marketing approaches and status

| Approach | What was done in this repo | What is left for you | Status |
| --- | --- | --- | --- |
| Daily Facebook + Instagram posting | 14-post plan, 14 branded images, live-board captions, Graph API publisher, dry run, daily workflow, OAuth connect helper, secret upload helper. | Meta app login, link Instagram, push secrets. | **Code complete; live posting needs your Meta login.** |
| Local SEO guides | `/alpental-lift-wait-times.html` and `/summit-at-snoqualmie-lift-wait-times.html` with FAQ schema, canonical URLs, sitemap entries, and landing page links. | Request indexing in Google Search Console after deploy. | **Built and tested.** |
| Blog (Field notes) | Five posts, RSS feed, soft-sell links only from landing and footer. | Add 1 new post per month around a rider question. | **Built; editorial ongoing.** |
| API lockdown and future monetization | Data and ingest locked to first-party app sessions, issued API keys, and staff tokens. Public docs removed. Super-admin docs and API key page at `/admin/docs` and `/admin/accounts`. | Create read keys for partners when needed; add billing after a paying pilot asks. | **Built and tested.** |
| Meta setup guide | Click-by-click setup and troubleshooting in `META_SETUP.md`. | Follow it once. | **Doc complete.** |
| Brand social templates | 14 consistent 1080×1350 JPEGs from HTML templates in `scripts/social-images.mjs`. | Re-run `npm run social:images` after copy edits. | **Built.** |
| Community engagement | This strategy and a daily 10-minute routine (below). | Reply to comments and DMs by hand. | **Manual; not automated on purpose.** |
| Local partnerships | `OUTREACH.md` with resort, gear shop, ski club, and media templates. | Send 5–10 messages per week and track replies. | **Templates ready; sending is manual.** |
| App store optimization (ASO) | Store titles, descriptions, keywords, and screenshot captions in `ASO.md`. | Build native iOS/Android binaries and submit in App Store Connect / Play Console. | **Copy ready; store submission needs Mac/Android tooling and accounts.** |
| Google Business Profile | Not recommended now. vrtIQ is a web app, not a storefront or service-area business; a profile can be rejected or flagged. | Revisit only if a real local office or pickup point opens. | **Deliberately skipped.** |
| Email / newsletter | No list yet. The contact form is for support, not marketing. | Add a signup only if you commit to sending at least twice a month. | **Not started; not needed for launch.** |
| Product growth loops | Recommendation and voice cues are in the app; install and Share are built in. | Add a "Share my wait" card or referral code after launch data exists. | **Future.** |
| Short-form video (Reels/TikTok/Shorts) | No video produced. The 1080×1350 graphics crop safely to 9:16 with a title bar. | Screen-record 10 seconds of the live board at the top of a chair; post 2 per week when you have footage. | **Not started; highest-upside next channel.** |

### Community routine (10 minutes per day in season)

1. Reply to every comment on both platforms within 12 hours. Ask a question back ("Which chair do you start on at West?").
2. Reply to Instagram Story mentions and tags. Save useful rider feedback for the next blog post.
3. Do not post the same link into local Facebook groups without adding a specific answer first. A group admin who sees five link drops in a row will ban the account.
4. Follow local riders, shops, and clubs from the brand account. Do not mass-follow or use automation.
5. Share one genuinely useful guide link per week in 2–3 relevant groups where rules allow it, with a plain-text tip and the link in a comment if the group requires it.

### Partnership and PR targets

See `OUTREACH.md` for templates. Priority order:

1. **Summit at Snoqualmie marketing and guest-services team.** Pitch vrtIQ as a free independent supplement that helps guests read waits and use open connections. Offer a staff demo account and a co-branded guide link. Do not ask for data or endorsement on the first email.
2. **Local ski shops and rental desks** in North Bend, Issaquah, Bellevue, and Seattle. Offer a QR card or counter poster that points to the Alpental and West guides. No revenue share until there is an API billing plan.
3. **Ski clubs, meetups, and carpool groups** (Puget Sound ski bus groups, Seattle-area ski and snowboard clubs, university ski clubs). Offer a free 15-minute demo or a custom "how to read the board" handout.
4. **Local creators and weather/road accounts** on Instagram. Offer early access to the free app, not payment for fake reviews. Ask them to try it on a real powder day.
5. **Local media** (Seattle-area TV traffic/weather desks, outdoor and ski reporters at local papers and online outlets). Pitch a timely story: "A free tool that tells you which chair to walk to next at Alpental." Use the media template in `OUTREACH.md` only after 30 days of real posts and live workflows.
6. **Lodging and pass-adjacent businesses** near Snoqualmie Pass. A small "check the board before you drive up" link on a booking confirmation or lobby screen helps visitors and costs nothing.

## 10. Launch checklist

**Done in this repo:**

- [x] API data and ingest locked behind app sessions, issued API keys, or staff tokens.
- [x] Public docs, OpenAPI, and LLMs files removed and return noindex 404.
- [x] Internal docs and API client management on super-admin pages.
- [x] Local Alpental and Summit-West guides published to the landing site with FAQ schema.
- [x] 14 social images, config, captions, publisher, dry-run mode, OAuth helper, secret helper, daily workflow.
- [x] Strategy, Meta setup, outreach, ASO drafts.

**Do in this order (one afternoon):**

1. [ ] Link the professional Instagram account to the Facebook Page.
2. [ ] Create the Meta app and add the redirect URI `http://localhost:8787/callback` (see `META_SETUP.md`).
3. [ ] Run `npm run social:connect` and log in once.
4. [ ] Run `npm run social:dry` and read both captions.
5. [ ] Run `npm run social:secrets` (or add the three required secrets in GitHub).
6. [ ] Run the GitHub workflow once with `dry_run` on, then once with it off.
7. [ ] Open both posts on Facebook and Instagram. Check the link, image, and tags.
8. [ ] Set the bio link with UTM and the Page website link.
9. [ ] Add the Instagram highlights.
10. [ ] Submit the two local guide URLs in Google Search Console.
11. [ ] Send the first five outreach emails from `OUTREACH.md`.
12. [ ] Put the Monday 10-minute KPI review on your calendar.

## 11. 90-day roadmap

**Days 0–30 — Launch and baseline**

- Run the daily automation every day. Do not skip a day in week 1.
- Do the community routine. Collect questions and turn the two most common into a blog post or a new post in the cycle.
- Set up the first 4 weekly KPI rows. Do not change the creative in the first 14 days.
- Send 15 outreach messages total (resort first, then shops and clubs).
- Add 3 manual Instagram Stories on the best snow days.

**Days 31–60 — Improve what works**

- Replace the two weakest posts in the 14-post cycle with new angles based on saves and clicks. Rebuild the images.
- Start one paid test at $5/day for 14 days using the best organic post.
- Publish one new local guide update or blog post from real rider questions.
- Launch one partner placement (a QR card at a ski shop or a club demo).
- Review token health and workflow artifacts weekly.

**Days 61–90 — Scale the winners**

- Double budget on the winning ad only if cost per outbound click is at or below $1.00 and app opens are rising.
- Pitch two local media outlets with 30-day results and a live demo.
- Add a second content format: 10-second screen recordings of the live board for Reels.
- Decide on the next mountain expansion using the gates below.
- Prepare a simple one-page "vrtIQ for resorts" sheet using the admin analytics screens; use it only when a resort asks for details.

## 12. Expansion gates (when to add mountains)

Do not add a third mountain to daily social posts or paid ads until all of these are true:

1. 60 consecutive in-season days of automated posts with fewer than 3 failures.
2. At least 140 weekly outbound app clicks and 3,000 weekly reach for two weeks in a row.
3. At least one partner or resort conversation has progressed past the first reply.
4. A plan exists for local images and captions for the new mountain (do not reuse Alpental creative for Crystal, Stevens, or Baker).

When the gates are met, add the mountain to `marketing/config.json → focus.resorts`, add 4–6 new posts, render images, and update `landing/` guides for that mountain.

## 13. Risks and guardrails

| Risk | What to do |
| --- | --- |
| Meta token revoked or expired | Run `npm run social:connect`, then `npm run social:secrets`. The daily run will show error code 190 in the workflow log. |
| Instagram account not linked or not Business | Link it in Meta Business Suite, then reconnect. `social:connect` warns when `INSTAGRAM_USER_ID` is empty or the account type is not BUSINESS. |
| Image URL fails in Meta | Confirm `landing/social/<file>.jpg` is deployed at `https://vrtiq.com/social/<file>.jpg` (GitHub Pages deploys `landing/` on push to `master`). |
| Live API line fails | The script logs a warning and posts the evergreen caption. Check the API status and key before assuming the post is wrong. |
| Both mountains closed | The live line is omitted. The evergreen post still runs in season. On a full resort closure day, consider pausing or replacing with a useful status Story. |
| Off-season posts | Automatic pause between `season.start` and `season.end`. Update dates each year. |
| GitHub schedule disabled after 60 days of no repo activity | Push any commit or run the workflow manually. A monthly content update keeps it active. |
| Duplicate post on manual publish | Publish results leave the due queue only after they are reported. Check the Page and Instagram before pressing Publish now or rerunning a failed publish. |
| Platform rule violation | No automated likes, comments, follows, DMs, or engagement pods. No misleading claims. Label vrtIQ as independent. |
| Resort trademark concerns | Use resort names only to describe coverage and local guides. Do not use resort logos, trail maps, or imply endorsement. |
| Season dates and daylight saving | Post times are saved in UTC. The admin page shows them in Pacific time, so 15:10 UTC is 7:10 a.m. PST or 8:10 a.m. PDT. Change a post time in the admin page if you want a different local hour. |

## 14. Budget

| Item | Monthly cost | Notes |
| --- | --- | --- |
| Daily organic social | $0 | Runs on GitHub Actions free minutes for a public repo. |
| Meta app and Graph API posting | $0 | No API fee for normal Page and Instagram publishing volume. |
| Social images | $0 | Pre-built in the repo; only rebuilt when copy changes. |
| Paid social test (optional, days 31–60) | $150 | $5/day for 14 days plus a buffer. |
| Paid social (optional, days 61–90) | $150–$300 | Only after the first test shows cost per click under $1. |
| Domain, hosting, API | Already in place | GitHub Pages for the site; Render and your database for the API. |

The launch needs **$0** in new spend and about **15 minutes** of Meta login plus **10 minutes** of weekly review.
