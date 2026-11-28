# Thread

Mobile-first AI chat (installable web app) on Cloudflare Workers and Workers AI. The Worker (`src/`) serves the API; `public/` is the static app with no build step. Chats and settings live on the device (IndexedDB, localStorage). Server-side: lockout counts and push subscriptions (`Guard` Durable Object), and each reply's streamed events until an hour after it ends (`Reply` Durable Object, one per reply). See README.md for features and layout.

## Checks

- Unit tests: `node --test` (Node 22, no dependencies).
- Sandbox runner tests: `python3 test/runner_test.py`.
- Build check: `npx --yes wrangler@4.147.0 deploy --dry-run --outdir dist`. It builds the container image, so it needs Docker; CI runs it, a session without Docker cannot.
- Trying a change in a browser without Docker: `node tools/dev-server.mjs --fake` (port 8787, passcode `dev`) runs the real Worker code in Node with stand-in bindings and canned replies; without `--fake` it calls Workers AI over REST with the session's Cloudflare credentials (billed). Drive it with Playwright at the iPhone 14 Pro Max's full screen, `viewport: { width: 430, height: 932 }`, `deviceScaleFactor: 3`, as the Home Screen app gets it. Playwright's own "iPhone 14 Pro Max" profile is 430×740, a Safari tab with its bars.

## Deploy

Pushes to `main` run the checks and deploy with `wrangler deploy` (`.github/workflows/ci.yml`, secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`). Pull requests run the checks only. After a deploy, confirm the run succeeded and that https://thread.reloru.workers.dev serves the change (for example, `curl` a changed file).

## Conventions

- Wrangler is pinned to 4.147.0 everywhere (package.json, CI, README commands).
- Every element id a script looks up must be in `PAGE_IDS` in `public/page.js` and in `index.html`; `test/page.test.js` enforces it. The guard reloads or stops the app when the page and scripts are from different releases.
- Model parameters are validated by the same code in the app and the Worker (`public/params.js`); per-model specs are in `src/models.js`. Add a control only after checking it changes the output on that model.
- `public/_headers` sets the CSP (`script-src 'self'`, no inline scripts or inline style attributes) and `no-store` on the page.
- The app needs https. `theme.js` (the first script) moves a plain-http page to https, the Worker answers `/api/*` over http with a 403, and `_headers` sends HSTS. `localhost`, `127.0.0.1` and `[::1]` are exempt so the dev server works. Old browsers that skip the `.dev` HSTS preload (Chrome 101 on a Fire tablet) open workers.dev over http, where `crypto.randomUUID` is missing and Send failed silently. To try one, Chromium snapshot builds by revision are on `storage.googleapis.com/chromium-browser-snapshots/Linux_x64/<revision>/chrome-linux.zip` (982053 is Chrome 101), driven with the matching `puppeteer-core` (13.7.0).
- Replies run in the `Reply` Durable Object (`src/replylog.js` holds the logic, tested in Node; `src/reply.js` wraps it), started by `POST /api/chat` with a `replyId`. Requests without one stream from the Worker as before (apps from earlier releases). The app counts every SSE data line; that count is the `after` it resumes from, so the server must never send a data line that isn't stored. A Durable Object keeps running a reply started from its fetch handler after the caller disconnects: measured with a probe Worker (5 minutes, past the 70–140 s idle eviction window); the docs don't state it.
- Tool calls (`src/agent.js`) are not forwarded to the app; the app sees `{"thread": …}` events (`tool_prepare`, `tool_start`, `tool_result`). Argument limits are in `MAX_ARGS`.
- Web tools (`src/web.js`) call `env.BROWSER.quickAction`, which returns a `Response` with the same `{ success, result, meta }` JSON as the REST API. To try a Quick Action from a session, POST to `https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/browser-run/<action>` with `CLOUDFLARE_API_TOKEN`. When a search engine changes its markup, capture a new `/scrape` response into `test/fixtures/search/` rather than editing one by hand.
- Chats are stored whole in IndexedDB (`thread`, stores `meta` and `chats`). The search text lives in a separate database (`thread-search`) that is rebuilt from the chats, so the main database's version never has to change for it. Anything read from a backup file goes through `cleanChat` (`public/chats.js`).
- KaTeX 0.19.1 is vendored in `public/vendor/katex/` exactly as published on npm: `dist/katex.min.js` (sha256 `fa140498b8cfc8302cbe5e7cb1bdbc1f952bc38b3fa258ede09e73edbf9a74bc`), `dist/katex.min.css`, `dist/fonts/*.woff2` and `LICENSE`. To update: `npm pack katex@<version>`, copy the same files over, update the version and hash here and in README, run the tests, and check a reply with formulas in the dev server (no console errors besides the known `\pmb` one).
- `test/fixtures/math/` holds real model replies to two math prompts; capture new ones from the API rather than editing them by hand.
- Diagnosing a live problem: Workers observability (telemetry query API) has per-request wall time; GraphQL `aiInferenceAdaptiveGroups` has per-minute model calls with input and output tokens.
