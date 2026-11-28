# Thread

Mobile-first AI chat on Cloudflare Workers and Workers AI. Installable as a home-screen app (web app manifest included).

Live: https://thread.reloru.workers.dev

## Features

- Streaming replies with Markdown rendering (headings, lists, tables, code blocks with copy).
- Reasoning shown in a collapsible "Thought for Ns" section.
- Math typeset with KaTeX. Recognised: `$…$` and `\(…\)` inside a line, `$$…$$` and `\[…\]` on one line or around lines of their own (also inside list items and table cells). Asked the same two questions without any mention of LaTeX, 9 of the 11 models wrote TeX this way (Granite and Llama wrote plain text); the replies are in `test/fixtures/math/`. Prices stay text: a single `$` opens a formula only with no space after it and no letter or digit before it, and closes one only with no space before it and no letter or digit after it, so “$20 + $35 = $55” is not a formula; `\[1\]` (a citation) isn't either, nor are escaped brackets around words in prose (“Dear \[Your Name\],”): `\[…\]` holding only letters and punctuation with a word of two letters or more, or `\(…\)` holding two such words, stays text. KaTeX (about 270 KB of script plus fonts) loads the first time a message has a formula. A formula that isn't valid TeX is shown as written, and a display formula still streaming is shown as plain text until it closes. Under the page's CSP, `\pmb` logs one refused inline style: it is in KaTeX's hidden MathML copy for screen readers and changes nothing on screen.
- Code blocks are highlighted (comments, strings, numbers, keywords, function calls) for the C family (JavaScript, TypeScript, C, C++, C#, Java, Go, Rust, Swift, Kotlin, PHP…), Python, shell, SQL, CSS, JSON and HTML/XML, by the fence's language. Other languages are shown plain. The highlighter (`public/highlight.js`) is a single linear scan with no dependencies.
- Tapping an image (an attachment, a Python figure or a page screenshot) opens it full-screen: pinch or double-tap to zoom, drag to move, tap outside it or × to close. Share sends it to the share sheet (iPhone: Save Image), or downloads it.
- Replies are rendered block by block: while one streams, only the paragraphs, lists or tables that changed are replaced, and a code block that is still being written is updated in place. Earlier blocks keep a text selection, and a wide code block or table keeps its sideways scroll.
- Image attachments (camera or photo library) for vision models; images are downscaled on the device before upload.
- Curated model picker (defined in `src/models.js`):

| Model | Vision | Price in / out (USD per M tokens) |
| --- | --- | --- |
| Gemma 4 26B (default) | yes | 0.10 / 0.30 |
| Granite 4.0 Micro | no | 0.017 / 0.112 |
| PhoneLLM Mini (Daily, built on Nemotron Nano; tuned for voice agents) | no | 0.06 / 0.24 |
| gpt-oss-20b | no | 0.20 / 0.30 |
| Llama 3.3 70B (fp8-fast) | no | 0.293 / 2.253 |
| Inkling 2 Small (Thinking Machines) | yes | 0.30 / 1.00 |
| DeepSeek V4.1 Flash | yes | 0.30 / 1.20 |
| gpt-oss-120b | no | 0.35 / 0.75 |
| Mistral Small 3.1 | yes | 0.351 / 0.555 |
| Qwen 3.8 27B | yes | 0.45 / 3.20 |
| GLM-5.3 | no | 1.40 / 4.40 |

- Settings (gear at the bottom of the chat list): instructions sent with every message from then on, in new chats and open ones (saved as you type, no Save button), banned words, notifications on or off for this device, installing the app, and appearance (System, Light or Dark; `public/theme.js` applies the choice before the page renders).
- Instructions come in two fields. System is sent as the system message. Developer is sent as a separate developer message, after it, on the models that followed one in testing (`developer: true` in `src/models.js`): Gemma, Granite, PhoneLLM, gpt-oss-20b, Llama 3.3, Inkling 2 Small, Qwen and GLM-5.3. DeepSeek V4.1 Flash and gpt-oss-120b silently drop a developer message (gpt-oss-120b's reply broke with one alone), and Mistral refuses the role, so on those the developer text is added to the end of the system message. Message `name`s and multi-part system content aren't offered: no model could see a `name`, and Granite, Llama and gpt-oss refuse multi-part system content.
- Model settings (gear in the model picker): max output tokens, stop sequences, reasoning effort and thinking toggles, temperature, top P/K, seed and penalties. Ranges and options follow each model's schema, narrowed where the service rejects or mishandles values. Controls that had no measurable effect in testing are not offered (for example seed on several models, Clear thinking, Skip special tokens).
  - An empty field shows, greyed out, what applies without a value of your own: the max output tokens the app always sends (some models stop after 256 tokens without it), otherwise the default in the model's schema. Choice rows show the default option selected in grey. Nothing but max output tokens is sent until you change it; – means the schema documents no default.
  - Banned words (a list in Settings, a switch per model): each word is looked up in the model's tokenizer word list (`public/vocab/<family>.json`) and sent as `logit_bias` -100 for its spellings " word", " Word" and "Word"; "with no space before it" adds "word" (after a quote, bracket or `**`, and in code). Only a spelling that is a single token can be blocked; a word whose " word" is split into pieces is reported as not blockable on that model. Models that don't accept logit bias (Llama 3.3, Granite, Mistral, DeepSeek V4.1 Flash, Inkling 2 Small) don't have it. A ban stops a token, not a meaning: models answer with a synonym, a near-spelling ("honesty") or, in gpt-oss, a soft hyphen inside the word. If the list can't be loaded the message isn't sent.
  - Inkling 2 Small offers reasoning effort Max, High (the default) and Low, and no Thinking toggle. Cloudflare documents `max`, `high`, `medium`, `low`, `minimal` and `none` (off). On a hard 9-person scheduling puzzle, Low and Minimal thought about half as long as High (no run of theirs reached the lightest High run) and Max longest; Medium and None were indistinguishable from High, so only Max, High and Low are offered. None never turned thinking off, and with `enable_thinking` off the thinking came back inside the reply, so voice mode leaves its thinking on. Stop sequences aren't offered because they also end the reply inside its thinking, and temperature stops at 1.2 (above it the thinking turned to garbage). The service allows it 20 requests a minute (each round of tool use is one), so a reply with many searches can be refused for a moment.
  - The Worker validates every parameter against the same rules (`public/params.js`). It still accepts response format and the schema fields that have no control (tools, n, logprobs, …) in `params`; the app no longer offers them.
- Tools, switched on per chat with the chips above the composer:
  - **Code**: the model runs Python in an isolated Cloudflare Container (one per chat, standard-3: 2 vCPU, 8 GiB RAM; no internet; numpy/pandas/matplotlib/scipy/sympy; 60 s per run). Output and figures appear inline; variables and files persist while the container is awake (it sleeps after 10 idle minutes).
  - **Web**: two tools, both through Browser Run Quick Actions (`src/web.js`).
    - `web_search`: scrapes a results page with `/scrape` and gives the model up to 8 results (title, real URL, snippet of at most 300 characters). It tries DuckDuckGo's HTML page, then DuckDuckGo Lite, then Brave with an iPhone user agent (Brave is empty with the default one), moving on when a page is blocked (DuckDuckGo answers some queries with a CAPTCHA and HTTP 202), fails or has no results. Snippets are matched to their links by position on the page; ads and the engines' own links are dropped. Google, Mojeek and Startpage block Browser Run or come back empty. Bing isn't used: on 6 test queries of several words, its results for 4 mentioned none of the words after the first ("James 1 NIV" for "james webb telescope discoveries"), where DuckDuckGo's and Brave's matched on all 6. The reply shows "Searched “query”" with the result links folded under it (tap to open), so a reply with several searches stays short.
    - `fetch_url`: reads a page as Markdown with `/markdown`, without images, stylesheets, fonts or media (the text came out identical, character for character, on three test pages). A page with no text is loaded again with everything, waiting until the network is nearly idle (in testing, crates.io came back empty without its stylesheets and fonts and with 5,825 characters with them). Vision models (Gemma 4, Inkling 2 Small, DeepSeek V4.1 Flash, Mistral Small 3.1, Qwen 3.8) can also ask for `show_page`: one `/snapshot` returns the Markdown and a 1280×800 JPEG at quality 70 (60 to 130 KB), which the model sees in a user message after that round's tool results and the reply shows.
    - In testing a search used about 1 to 1.5 s of browser time and a page read 0.7 to 4 s. Workers Paid includes 10 browser hours a month, then $0.09 per hour.
  - With Code or Web on, the system message ends with a short note: which tools there are, that they reach the live internet (search first when the URL isn't known, then read the best results) or run code, and today's date, which the app sends from the device (`today`, YYYY-MM-DD). Without it, PhoneLLM said it had no web access and guessed URLs; with it, DeepSeek V4.1 Flash, Qwen 3.8, GLM-5.3, Gemma 4 and gpt-oss-120b all searched first in testing. gpt-oss-120b handles long pages poorly: it reaches for the `find` tool of its own browser, which doesn't exist here.
  - Context budget: page reads come back in parts of 20,000 characters, or 6,000 on models with less than 50K tokens of context (Llama 3.3). Each part ends by saying where the next starts, and `fetch_url`'s `start` reads on: on Wikipedia and the Cloudflare docs the first parts are menus, and DeepSeek V4.1 Flash and Qwen 3.8 read on to the answer in testing. Llama 3.3 sometimes writes its follow-up call as text instead of making it. Before each round of tool use, tokens are estimated (characters / 3.5, 1,500 per image), and once the request would pass 60% of the context left after the output cap, the reply's oldest tool results are replaced with a note asking the model to read the page again if needed. A chat that still doesn't fit ends with an error instead of a failed model call. Page text lives only within one reply; later turns replay each tool use as one line.
  - While the model writes a call, the reply shows "Writing Python", "Writing a search" or "Writing a page request". A call whose arguments grow past 30,000 characters (Python), 4,000 (page request) or 1,024 (search) stops the reply with an error, and a call cut off by the length limit is not run; neither goes back to the model. gpt-oss-120b once spent a whole 16,384-token reply writing a single call, with nothing on screen for five minutes.
- Files: the + button accepts PDF, Office, OpenDocument, CSV, HTML and XML documents (up to 10 MB). Workers AI `toMarkdown` converts them to text, which is sent with the message.
- Voice chat: the waveform button next to send opens a full-screen voice mode. No audio is stored; only the text of the conversation is saved to the chat.
  - Speech to text: Nova-3 (`language=multi`, smart format), $0.0052 per audio minute. Chosen over Whisper large-v3-turbo because it answered in 0.4-0.8 s against 1.2-4 s and returned nothing for silence, where Whisper wrote "Thank you.".
  - Turn detection: after a 0.5 s pause, Smart Turn v2 judges the last 8 s of audio ($0.000338 per audio minute) while the same audio is transcribed in parallel. If you are mid-thought it keeps listening, up to 3 s of silence.
  - Speech: Aura-2, one request per sentence ($0.03 per 1000 characters). The service rejects text over 2000 characters and takes longer the more text it gets.
  - Voices: the 50 that Workers AI serves, 40 English (`aura-2-en`) and 10 Spanish (`aura-2-es`), each with a preview. Deepgram's own table lists more (for example selene); the service rejects them.
  - Hands-free mode, where speaking over a reply interrupts it (it takes 240 ms of voiced audio within half a second, so a cough does not; turn it off in the voice picker if the speaker sets off the microphone), or tap to talk.
  - On iPhone and iPad the microphone closes while a reply plays and the page asks for a "playback" audio session, so replies use the speaker and ignore the silent switch. With the microphone open, iOS uses a "play-and-record" session that can send replies to the earpiece or silence them. Talk-over needs the open microphone, so it is off by default there and can be turned on in the voice picker.
  - Voice requests turn thinking off where a way is verified (Gemma, DeepSeek V4.1 Flash and Qwen: Thinking off), add a spoken-style instruction in the language of the voice, and keep only the spoken part of a reply you interrupt.
- Chat history and settings are stored on the device (IndexedDB and localStorage). The server keeps each reply's text, as it streams, until an hour after the reply ends (see below); nothing else from a chat is stored server-side.
- Edit a sent message (pencil under it): the composer takes its text and attachments, and sending replaces that message and everything after it. Cancel puts back what the composer held. The copy button next to it copies the message.
- What is typed and not yet sent is saved on the device and is back in the composer the next time the app opens (iPhone closes web apps that sit in the background).
- Chat list: search finds chats that have every word typed, in the title or in any message or file name, and shows the text around the first match. ⋯ on a row renames the chat, shares it as a Markdown file (thinking and images left out) or deletes it. The searchable text is kept in a database of its own (`thread-search`), built from the chats when a search runs; deleting it loses nothing.
- Backup (Settings): Export makes one JSON file with every chat, images included, and the instructions, banned words, model settings, voice and appearance; the sign-in token is not in it. Import adds the chats the device doesn't have and replaces the ones that are older there (by last-changed time), never deletes, and then offers to replace the device's settings with the backup's. Files go to the share sheet where the browser shares files (iPhone: Save to Files, AirDrop), otherwise they download. Every chat of an imported file is checked field by field (`cleanChat` in `public/chats.js`) before it is stored.
- Replies keep going when the app is in the background or loses its connection. Each runs in its own Durable Object (`Reply`, named by the reply's message id), not in the request, and every streamed event is kept there, numbered. The app reconnects (`/api/chat/follow?id=…&after=N`) and gets the events after the ones it has: when the connection drops, when it comes back into view, and when 45 s pass without even the server's 15 s pings. A chat whose reply was still coming in when the app closed reopens on the next launch and plays the reply from its start; opening the chat from the list does the same. After an hour the reply is gone, and the app keeps what it had saved, marked Interrupted. Stop (and starting another chat, opening another chat, or interrupting in voice mode) cancels the reply on the server (`/api/chat/cancel`). Tool runs continue with the reply: the Python sandbox is called from the reply's Durable Object.
- Requests go straight to Workers AI. To route them through an AI Gateway for logs and analytics, set `AI_GATEWAY_ID` in `wrangler.jsonc` to the gateway's ID.
- Access is gated by a passcode held as a Worker secret. The app asks for it once per device and exchanges it for a sign-in token, which it sends from then on; the passcode is not stored on the device. Apps that stored the passcode before tokens existed swap it for a token on their next start.
  - Lockouts apply to passcodes only; a signed-in device keeps working through them. 5 wrong passcodes within an hour, from anywhere, freeze passcode logins for 8 hours. The 4th gets a warning on the lock screen and a notification to every device that allowed notifications; the 5th sends another.
  - Per IP, 5 wrong passcodes lock that IP for 15 minutes; each further lockout doubles, up to 24 hours. A correct passcode, or a day without failures after a lockout ends, clears it. This catches guessing slow enough to stay under the hourly limit.
  - While locked, the right passcode is refused too. Requests with no credentials or with an invalid token are not counted.
- Notifications: the app asks once per device, with a card above the chips (iPhone allows the permission prompt only after a tap; notifications need the Home Screen app there, iOS 16.4 or later). Allowing sends a test notification. The switch in Settings turns them off for this device (the Worker stops sending to it) and back on. Pushes are encrypted and signed in the Worker (RFC 8291, RFC 8292) without libraries; `public/sw.js` shows them.
- Installing: when Chrome offers to install Thread (its `beforeinstallprompt` event), the app shows its own card above the chips instead of Chrome's banner, after the notifications card if that is showing; Not now hides it for 30 days. Settings has an Install button while the offer stands, and the menu steps otherwise (Safari: Share, then Add to Home Screen). Chrome offers this only when a service worker handles page loads (any install before Chrome 108, such as Chrome 101 on a Fire tablet, and its automatic prompt still), so `public/sw.js` is registered on every load and answers page loads from the network, or with an offline page (`public/offline/`) when there is none. API calls and the app's files never go through it.
- Usage counter (right of the Code and Web chips): Workers AI neurons and billed USD for today (UTC), or this month after a tap. Billed means above the free 10,000 neurons per day, at $0.011 per 1,000 ([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)), each day counted separately.
  - The figures come from the account's GraphQL analytics (`aiInferenceAdaptiveGroups`), refreshed every minute while the app is open. They cover the whole account (the data has no per-Worker field), so Workers AI calls made outside the app count too.
  - Analytics rows appear about 10 minutes after a request. Each reply's own cost, which the model reports in its last stream event, is added on the device that received it until analytics includes it. Voice transcription and speech are counted only through analytics.

## Passcode

Change it from any machine with Node and Cloudflare credentials:

```sh
echo -n 'new-passcode' | npx wrangler@4.147.0 secret put PASSCODE --name thread
```

Changing it signs every device out (tokens are derived from it); each goes back to the lock screen on its next request. A passcode cannot start with `t1.`, which marks a token.

Sign-in tokens and notifications need two more secrets, made once:

```sh
openssl rand -base64 32 | tr -d '\n' | npx wrangler@4.147.0 secret put SESSION_SECRET --name thread && node -e 'crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign"]).then(k=>crypto.subtle.exportKey("jwk",k.privateKey)).then(j=>process.stdout.write(JSON.stringify(j)))' | npx wrangler@4.147.0 secret put VAPID_JWK --name thread
```

Replacing `SESSION_SECRET` signs every device out. Replacing `VAPID_JWK` makes existing notification subscriptions invalid until each device opens the app again.

## Usage counter

The counter needs an API token with Account Analytics Read and the account ID, held as Worker secrets; without them it stays hidden.

```sh
echo -n 'TOKEN' | npx wrangler@4.147.0 secret put USAGE_API_TOKEN --name thread && echo -n 'ACCOUNT_ID' | npx wrangler@4.147.0 secret put USAGE_ACCOUNT_ID --name thread
```

## Deploy

`wrangler deploy` builds the sandbox image with Docker, so Docker must be running where it deploys. `--env staging` deploys `thread-staging` with its own container application.

Pushes to `main` run tests and deploy via `.github/workflows/ci.yml`, using the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. Pull requests run tests and a build check only.

## Local development

```sh
cp .dev.vars.example .dev.vars && npm run dev
```

The AI binding always calls the real Workers AI service, so local requests are billed. Tests: `npm test` (Node 22, no dependencies).

Without Docker, `node tools/dev-server.mjs` runs the same Worker code in Node with stand-in bindings (passcode `dev`, port 8787): static files with the production headers, replies from the Workers AI REST API when `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set (billed), or canned replies with `--fake`. There is no Python sandbox and no file conversion in it.

### Codespaces

`.devcontainer/devcontainer.json` sets up Node 22, Python 3 and Docker (for the build check), and forwards port 8787 for `wrangler dev`. `hostRequirements.cpus` is 8, so new codespaces default to the 8-core machine and the 2- and 4-core machines can't be picked; 16- and 32-core machines can still be chosen when creating the codespace or later (Change machine type). Usage beyond the account's included hours is billed per core.

## Layout

- `src/worker.js`: API (`/api/auth`, `/api/models`, `/api/chat`, `/api/usage`, `/api/push/*`), passcode check, request and parameter validation, Workers AI streaming.
- `src/auth.js`: sign-in tokens. `src/lockout.js` + `src/guard.js`: passcode lockout rules and the Durable Object that keeps the counts and the push subscriptions. `src/push.js` + `src/alerts.js`: Web Push (VAPID, payload encryption) and the notification texts. `src/usage.js`: `/api/usage` (neurons per UTC day this month from the GraphQL Analytics API).
- `src/models.js`: model allowlist and per-model parameter specs.
- `src/voice.js` + `src/voices.js`: voice API (`/api/voices`, `/api/voice/transcribe`, `/api/voice/turn`, `/api/voice/speak`) and the Aura-2 voice list. `src/http.js`: helpers shared by the Worker and the voice API.
- `src/agent.js`: server-side tool loop (streams model output, runs tool calls, feeds results back, at most 6 rounds), the tool definitions, the system-message tool note and the context budget. `src/web.js`: `web_search` and `fetch_url` through Browser Run; `test/fixtures/search/` holds real results pages its parser is tested on. `src/generate.js`: the model stream for one reply (tool loop or a single model call).
- `src/replylog.js` + `src/reply.js`: replies that outlive the request: the event log, followers, cancel and the one-hour cleanup, and the Durable Object around them.
- `src/sandbox.js` + `container/`: Durable Object that starts the Python sandbox container; `runner.py` (HTTP) and `kernel.py` (persistent interpreter).
- `src/index.js`: Worker entry (exports the Worker and the `Sandbox`, `Guard` and `Reply` classes).
- `public/markdown.js`: the Markdown renderer (whole HTML, or top-level blocks with `markdownBlocks`), including where formulas are; `public/render.js`: block-by-block updates of a rendered element; `public/math.js`: loads KaTeX and typesets the formulas; `public/highlight.js`: code highlighting; `public/viewer.js`: the full-screen image viewer; `public/vendor/katex/`: KaTeX 0.19.1 as published on npm (minified script and stylesheet, woff2 fonts, its MIT license).
- `public/chats.js`: chat-list logic without the page (search text, matching, snippets, a chat as Markdown, backup contents and the checks on an imported one); `public/backup.js`: sharing or downloading those files; `public/db.js`: IndexedDB (chats, and the search text in its own database).
- `public/words.js`: banned words (lookup, storage); `public/vocab/`: one word list per tokenizer family (glm, gemma, gptoss, qwen, nemotron; PhoneLLM uses nemotron), built by `tools/build-vocab.mjs` from each model's published tokenizer and checked entry by entry with `tools/verify-vocab.py`; `public/params.js`: parameter validation shared by the app and the Worker; `public/settings.js`: model settings panel; `public/general.js`: Settings page; `public/theme.js`: appearance.
- `public/voice.js`: voice mode (microphone, turn taking, playback, voice picker); `pcm.js`: resampling, WAV encoding, voice detection and turn segmentation; `speech.js`: markdown to spoken sentences; `voice-worklet.js`: microphone tap. `public/usage.js`: usage counter. `public/notify.js`: notification prompt and switch, push subscription. `public/install.js`: install card and the state behind the Settings row. `public/sw.js`: the service worker (page loads with the offline page as fallback, notifications); `public/offline/`: the offline page it caches.
- `public/`: static app (no build step). `markdown.js` is the renderer; every text path is HTML-escaped and links are limited to http(s) and mailto. `_headers` sets a strict CSP, HSTS, and `no-store` on the page itself. The app needs https (message ids from `crypto.randomUUID`, the service worker, the microphone, and the passcode in transit): `theme.js` moves a plain-http page to https and the Worker refuses `/api/*` over http. Browsers too old to apply the `.dev` HSTS preload, such as Chrome 101 on a Fire tablet, otherwise open the site over http.
- `public/page.js`: checks that the page has every element the scripts use before the app starts. iPhone has served a weeks-old `index.html` with current scripts, which froze the app; on a mismatch it reloads once from the network (`/?fresh=…`), then shows a Reload message. `test/page.test.js` keeps its id list in step with the scripts and `index.html`.
