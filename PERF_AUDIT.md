# Clipboard — Performance & Reliability Engineering Report

Date: 2026-12-30
Scope: `C:/Users/borag/Downloads/clipboard-react` (React 18 + Vite 5 + Supabase + Vercel serverless functions)
Baseline commit: `36561e4` (`update: ui/ux`)

---

## Phase 0 — System Discovery

### Architecture

| Layer | Implementation | Notes |
| --- | --- | --- |
| Frontend | React 18.3.1 SPA in `src/App.jsx` (+ `Assistant`, `Files`, `Campaign`, `Invite`, `Install`) | Single root component; hash routing (`#/`, `#/clips`, `#/clip/<id>`, `#/calendar`, `#/team`, `#/play`). `Assistant` and `Files` are lazy-loaded with `React.lazy`. |
| Styling | Hand-written `src/style.css` | No CSS framework; light/dark tokens, responsive + reduced-motion rules. |
| Build | Vite 5.4.11 + `@vitejs/plugin-react` 4.3.4 | Scripts: `dev`, `build`, `preview`. No lint, typecheck, or test script. No lockfile committed. |
| Auth | Supabase Auth (`@supabase/supabase-js` 2.45.4) | Google OAuth; session managed in browser; `src/supabase.js` creates one client and adds a Supabase preconnect. |
| Data | Supabase Postgres + Row Level Security | Tables: `teams`, `profiles`, `clips`, `comments`, `checks`, `campaigns`, `invites`. Realtime publication includes all except `teams`/`invites`. |
| Storage | Supabase Storage bucket `files` | Paths: `<team>/clips/<clip>/<file>` and `<team>/campaigns/<campaign>/...`; reference videos under `reference-videos/`. Policies in `src/upgrade.sql`. |
| Serverless APIs | Vercel functions in `api/` | `chat.js` (Gemini/Groq racing), `research.js` (Gemini Google Search), `review.js` (Gemini video review + checklist). All use the caller's Supabase JWT. |
| PWA | `public/sw.js`, `public/manifest.webmanifest` | Network-first app-shell cache; registered only in production over HTTPS. |
| External services | Google Fonts, Supabase, Gemini, Groq | Google Fonts stylesheet is render-blocking in `index.html`. |

### Data flow

1. `App` restores a per-user localStorage cache (`cb:<uid>`), then calls `sb.auth.getSession()`.
2. On sign-in it runs `enter(inviteCode)` (if an invite is pending), then `load()` in parallel:
   - `profiles` (`*`)
   - `clips` (`*, comments(*), checks(*)`)
   - `campaigns` (`*`, ordered by name)
3. Data is stored in React state and mirrored to localStorage. A Supabase Realtime channel on all `public` changes triggers `refresh()` (400 ms debounce); a 180 s poll, `online`, and `visibilitychange` also trigger `refresh()`.
4. Mutations use `run(query)` (offline guard, saving counter, toast), optional optimistic `patch` with version conflict checks, then debounced reload.
5. Presence channel tracks the open clip. Lazy `Files` lists/uploads via Storage and posts `/api/review`; lazy `Assistant` posts `/api/chat` and `/api/research` and can auto-scan every 5 minutes (or after data changes, at most once a minute).
6. Cleanup on sign-out clears only the user's localStorage cache and calls `auth.signOut({scope:'local'})`; service worker cache is not cleared.

### Resource-intensive operations and risk areas

- Full workspace reload downloads every clip, comment, and checklist row for the user; no pagination or incremental update.
- Reload can be triggered concurrently by Realtime, polling, visibility, online, initial load, and local saves with no overlap guard or sequence check.
- Realtime channel subscribes to all tables/events without filters; polling and visibility reload even when hidden.
- Client list filtering/sorting and the entire `App` tree rerender on each keystroke; `Assistant` recomputes its dataset signature on every render.
- AI endpoints buffer videos and documents in memory on Vercel; `review.js` uploads main + up to two reference videos in parallel and polls Gemini.
- `api/research.js` performs two sequential auth round trips; `api/review.js` fetches clip, role, references, and documents sequentially.
- Service worker cache has no size limit or old-cache eviction.
- No React error boundary; unhandled async rejections can leave saving/busy UI stuck.

### Existing tests/build

- No test files, no `test` script, no lint/typecheck.
- Build: `npm run build` succeeds (Vite 5.4.11).
- `.env` is present locally but treated as secret; no live Supabase data was accessed during baseline. Production-render measurements use the existing preview-only mock harness (no real credentials/data).

---

## Phase 1 — Performance & Reliability Baseline

### Build / bundle baseline

Command: `npm run build` (Vite production build)

| Asset | Raw | Gzip |
| --- | ---: | ---: |
| `index.html` | 481 B | 340 B |
| `assets/index-*.css` | 15,018 B | 3,930 B |
| `assets/index-*.js` (React + app + Supabase client) | 282,295 B | 85,000 B |
| `assets/Assistant-*.js` (lazy) | 14,275 B | 5,770 B |
| `assets/Files-*.js` (lazy) | 3,434 B | 1,712 B |
| `assets/browser-*.js` (Supabase dynamic helper) | 565 B | 420 B |
| Static images/manifest/SW | ~5.8 KB total | — |

- Build time: ~1.36 s (warm local machine).
- 113 modules transformed. Supabase client is the largest contributor to the initial JS chunk.

### Frontend baseline — production preview harness (mocked Supabase, 10 clips)

Measured in the in-app Chromium browser on `http://127.0.0.1:5200` (production build of preview harness serving the real UI source with a mock Supabase module).

| Metric | Baseline |
| --- | ---: |
| DOMContentLoaded | 120 ms |
| Load event | 122 ms |
| First Contentful Paint | 172 ms |
| First Paint | 172 ms |
| JS heap after load (`performance.memory.usedJSHeapSize`) | ~3.5 MB |
| Resources | font CSS (~4 KB decoded, cached), app JS (~190 KB decoded in mock build; real build 282 KB), CSS 15 KB, lazy Assistant 14 KB |
| Load trace | 737 events, 0 long tasks > 50 ms, 349 ms capture; max RunTask 38.8 ms |
| DOM nodes (Home, 10 clips) | 182 |

Lighthouse (accessibility/best-practices/SEO only; tool does not run performance benchmark): Accessibility **100**, Best Practices **100**, SEO **60** (missing meta description / robots.txt). No functional console errors during baseline load.

### Frontend baseline — synthetic workload (`?big=N`, preview mock only)

The preview harness was extended (temp directory only, not the app) to clone clips/comments/checks to test render cost. Measured from navigation/render through interaction:

| Workload | Home cards | DOM nodes after full Home render | Home heap | Filter click (Home → Editing) | Typing 3 chars into search (Clips view) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10 clips | 10 | 182 | ~8.4 MB | not measured | not measured |
| 300 clips | 300 | 3,227 | ~10.8–19.4 MB | 32 ms | 89 ms (3 commits) |
| 1,000 clips | 1,000 | ~3,200+ (Home renders all cards) | ~30.6 MB | 72 ms | 166 ms (3 commits, ~55 ms/char) |

Baseline observations:
- Every search keystroke re-renders the full list on the Clips view; at 1,000 clips this produces visible per-keystroke work.
- Initial mock load performs 3 Supabase-style queries (`profiles`, `clips`, `campaigns`); real network latency is not represented by the synchronous mock.
- No explicit long tasks at 10 clips; scale risk is in list size and full reload volume, not the small baseline.

### Backend baseline (code inspection + existing Node fetch-mock)

- `api/chat.js`: 1 auth/RLS query, then each provider attempt has an 8 s timeout; up to 2 rounds = up to 16 s of provider work. No `maxDuration` export (platform default may be shorter than worst-case fallback). Auth fetch has no timeout or enclosing `try/catch`. Logs only provider status/model, no request id, duration, category, or outcome.
- `api/research.js`: success path = 3 sequential fetches (`/auth/v1/user`, `profiles` lookup, then model). No enclosing `try/catch` around auth/preflight. Model timeout 18 s each, up to 2 models (36 s + auth). Logs only model/name.
- `api/review.js`: success path includes clip query, sequential profile role query, storage list + sequential reference downloads, main video download, parallel main/ref Gemini uploads, sequential document list/downloads, model generation (structured then possible plain retry), comment insert, then checks upsert. Cleanup is fire-and-forget. Comment text can claim checklist items were ticked even when the checks upsert later fails. No structured step timing.
- Existing temp mock test (`test-review.mjs`) passes baseline behavior: owner checklist filtering, editor filtering, reference prompt/parts order, `Prefer` header, cleanup count 3, plain-text fallback.
- Database baseline (static inspection): foreign keys / RLS filter columns `clips.team_id`, `clips.editor`, `clips.campaign_id`, `comments.clip_id`, `profiles.team_id`, `campaigns.team_id`, `invites.team_id` have no dedicated secondary indexes (only primary keys). Live query plans and latency could not be measured without accessing the live project; this is a documented limitation.

### Baseline limitations

- Real Supabase login/RLS/Realtime, live database query plans, and real Gemini/Groq calls were not exercised (live data/credentials are out of bounds for this audit).
- Vercel cold-start, memory, and concurrent throughput cannot be measured locally; serverless timings above are static/code-path analysis plus mocked round-trip counts.
- Browser Lighthouse performance score/INP/LCP are not available through the in-app tool; trace, paint timing, DOM, heap, and interaction timings are used instead and compared after each relevant batch.

---

## Prioritized System Audit

| ID | Priority | Area | Location | Problem / root cause | Impact | Planned batch |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | P0 | Workspace load | `src/App.jsx` `load`, effect, `enter().then(load)` | No catch/sequence guard; unhandled rejection from interval/listeners; slower older load can overwrite newer state | Stuck spinner/blank data, stale workspace, unhandled errors | 1 |
| R2 | P0 | Mutations | `src/App.jsx` `run` | No try/catch/finally; thrown network error leaves `saving` > 0, optimistic patch stale, unhandled rejection | Stuck “Saving…”, wrong UI, lost edits | 1 |
| R3 | P0 | Render crash | `src/main.jsx` | No error boundary | Any render exception blanks whole app | 1 |
| R4 | P0 | File/AI UI | `src/Files.jsx` upload/review/remove/download | Unguarded promises, missing session guard, busy can stick; no timeout on review fetch | Stuck busy state, unhandled errors, indefinite “AI is reviewing” | 1, 4 |
| R5 | P0 | Assistant concurrency | `src/Assistant.jsx` `scan`/`send` | State-only busy/scanning guards; overlapping triggers possible; fetch no timeout; setState after unmount; null session access | Duplicate AI calls, stuck chat, console errors | 1, 4, 5 |
| R6 | P0 | API preflight | `api/chat.js`, `api/research.js` | Auth/preflight fetches outside try/catch and without timeout; chat lacks bounded total duration | Generic 500/hang on auth network failure; platform kill before fallback | 1, 4 |
| R7 | P1 | Review consistency | `api/review.js` comment/checks order, cleanup | Comment claims auto-ticks before checks write is confirmed; cleanup not awaited; no step timing | Misleading review comment, lingering Gemini files, hard-to-debug failures | 1, 2, 5, 7 |
| R8 | P1 | Invites | `src/Invite.jsx` | Create/cancel/copy have no busy guard or catch; double-click can create multiple invites | Duplicate invites, unhandled errors | 1 |
| D1 | P1 | Database indexes | `src/setup.sql` | No indexes for RLS/FK filter columns (`team_id`, `editor`, `campaign_id`, `comments.clip_id`) | Full scans as rows/teams grow; slower RLS + embedded selects | 2 |
| N1 | P1 | Reload volume / background polling | `src/App.jsx` effect | Full dataset reload on every Realtime event, own save, 180 s poll, visibility/online; reload runs while tab hidden; overlapping loads accepted | Unnecessary egress/CPU/battery, stale race outcomes | 1, 4 |
| N2 | P1 | Backend round trips | `api/research.js`, `api/review.js` | Research does 2 auth queries sequentially; review role fetch blocks refs; docs downloaded sequentially | Avoidable RTT per AI request | 2 |
| N3 | P1 | Client request timeouts | `src/Assistant.jsx`, `src/Files.jsx` | `fetch` has no timeout/cancel; busy flag waits indefinitely if function stalls | Stuck AI/review UI, wasted pending requests | 4 |
| F1 | P1 | Large-list responsiveness | `src/App.jsx` Clips/Home | Search/typing and filter clicks re-render every card; no deferred value or render containment | Measured 72 ms filter, ~55 ms/char at 1,000 clips | 3 |
| F2 | P2 | Derived work / re-renders | `src/App.jsx`, `src/Assistant.jsx` | `mine`/scoped lists and Assistant signature recomputed on every App render | Wasted CPU on unrelated UI state changes | 3 |
| M1 | P1 | Service worker cache | `public/sw.js` | Unbounded cache in `cb1`; cache writes have no catch; no old-cache cleanup | Storage growth across deploys, unhandled SW rejections | 5 |
| M2 | P1 | Review resource cleanup | `api/review.js` | Buffers main video + reference videos/documents; cleanup fire-and-forget; no main-file size guard (documented risk) | Potential memory/time limit failure on very large clips | 5, docs |
| P1 | P2 | Load payload/cache | `src/App.jsx` | Loads `*` columns and serializes entire workspace to localStorage on every load | Larger payload/main-thread cache writes at scale | 2, 3 |
| P2 | P2 | Initial paint/assets | `index.html`, Vite config | Render-blocking external font CSS; single app/vendor initial chunk; no lockfile | Slower first paint on cold font/cache; poor cross-deploy caching; non-reproducible installs | 3, docs |
| T1 | P2 | Regression safety | repo | No tests or test script | Optimizations can silently break workflows/security filters | 6 |
| O1 | P2 | Observability | `api/*.js`, `src/App.jsx` | Logs lack route/request id/duration/category; no client slow-load diagnostic or global rejection logging | Hard to locate production failures/slow paths | 7 |
| S1 | P3 | SEO / polish | `index.html` | Missing meta description; robots.txt invalid (Lighthouse SEO 60) | Only affects public discoverability (app is private/team-gated) | Not targeted |

---

## Prioritized Execution Plan

1. **Batch 1 — Critical reliability:** harden load/mutation/error paths, add error boundary, guard Files/Invite/Assistant async work, make API preflight consistent and review writes truthful/cleanup safe.
2. **Batch 2 — Backend & database performance:** add idempotent indexes + migration; reduce research/review round trips; parallelize independent document/role work; trim client select fields; verify with mocked fetch counts/tests.
3. **Batch 3 — Frontend performance:** defer search, memoize derived lists/signature, add list render containment, improve font loading/caching, compare build size and 10/300/1,000-clip interaction timings.
4. **Batch 4 — Network & API optimization:** client timeouts, ref/cancel stale work, coalesce overlapping workspace loads, stop hidden-tab polling, bound API auth fetches, verify with failure/timeout mocks.
5. **Batch 5 — Resource management:** version/limit service worker cache with cleanup, abort in-flight client requests on unmount, await/parallelize review cleanup, verify no leaked timers/caches.
6. **Batch 6 — Testing & regression prevention:** add built-in Node test suite + `npm test`, cover API auth/fallback/error/checklist/cleanup behavior, run build and browser workflow regression checks.
7. **Batch 7 — Observability & diagnostics:** structured request/step logging with durations/categories (no secrets/user content), slow-load client warning, error boundary reporting, final evaluation.

Each batch ends with the required Batch Report and validation before the next starts.

---

## Batch 1 — Critical Reliability

**Status:** COMPLETED

### Problems discovered

- `App.load()` had no error handling: a rejected query or network failure produced an unhandled promise rejection, left the gate on “Loading your workspace…” forever with no retry, and concurrent loads could let an older response overwrite a newer one.
- `App.run()` decremented `saving` only on the happy path; a thrown query left “Saving…” stuck, kept the optimistic patch on screen, and surfaced as an uncaught error.
- No React error boundary: any render exception blanked the entire app.
- `Files`, `Invite`, and `Assistant` awaited Supabase/fetch promises without `try/catch/finally` or busy locks, so a failure could permanently disable buttons, leave `busy`/`scanning` true, create duplicate invites/AI requests, or update state after unmount. `Assistant.post` read `s.session.access_token` without a null check.
- `api/chat.js` and `api/research.js` did auth/preflight fetches outside any `try/catch`; chat had no `maxDuration`; failures could hang or return the platform’s non-JSON error page.
- `api/review.js` posted the feedback comment before writing checklist rows, so the comment could claim auto-ticks that were never saved; Gemini file cleanup was fire-and-forget; model JSON was not validated for type/length.

### Root causes

- Async boundaries were written assuming every dependency resolves successfully and only one request is ever in flight.
- UI state transitions (`saving`, `busy`, `scanning`) were not paired with `finally` blocks.
- Server handlers had no single top-level error boundary; review had two related writes with no ordering guarantee.

### Changes implemented

1. **Workspace load & session hardening (`src/App.jsx`)**
   - Added `meRef`, `loadSeq`, `alive` refs; `load()` wraps queries in `try/catch`, checks sequence/user/mount before applying state, defaults missing arrays, and returns success/failure.
   - Cancelled initial load after effect cleanup; Realtime/poll/visibility/online triggers skip when the tab is hidden; `refresh()` passes a guarded callback.
   - `enter()` is a no-op without a code, wraps `rpc` in `try/catch`, and blocks the initial load until done.
   - Wrapped OAuth sign-in, team setup RPC, and sign-out in `try/catch`; sign-out only clears hash/navigation after a successful sign-out.
2. **Mutation hardening (`src/App.jsx`)**
   - `run()` catches thrown query errors, always decrements `saving` in `finally` (floored at 0), and shows a specific “Not saved: …” alert.
3. **Render crash recovery (`src/main.jsx`)**
   - Added `ErrorBoundary` with a reload fallback and console logging of the error and first component-stack frames.
4. **Files hardening (`src/Files.jsx`)**
   - Added mount guard, guarded list/upload/review/remove/download, token validation before `/api/review`, `finally` busy resets, disabled delete while busy, and kept the previous file list visible if a refresh fails instead of clearing it.
5. **Invite hardening (`src/Invite.jsx`)**
   - Added `busy` lock and disabled controls; `create`, `cancel`, `loadOpen` wrapped in `try/catch/finally` with status notes.
6. **Assistant hardening (`src/Assistant.jsx`)**
   - Added ref-based `busyRef`/`scanRef` locks plus mount guard; wrapped `scan`/`send`/`post` with error handling, `finally` resets, session/error check when getting the token, and prevented state updates after unmount.
7. **API hardening**
   - `api/chat.js`: `config={maxDuration:20}`, env check, auth fetch `try/catch` → 503, outer `try/catch` with JSON errors.
   - `api/research.js`: env check, auth fetch `try/catch`, outer `try/catch` with JSON errors.
   - `api/review.js`: awaited `Promise.allSettled` Gemini cleanup with 5 s delete timeouts; strict type/length validation of model verdict/review/checklist; checklist rows upserted first and the comment only names confirmed ticks; clearer partial-failure response when the comment fails after ticks were saved.

### Files modified

- `src/App.jsx`
- `src/main.jsx`
- `src/Files.jsx`
- `src/Invite.jsx`
- `src/Assistant.jsx`
- `api/chat.js`
- `api/research.js`
- `api/review.js`
- `PERF_AUDIT.md` (this report)

### Performance comparison

| Metric | Previous | New | Actual improvement | Regression |
| --- | ---: | ---: | --- | --- |
| Initial JS `index-*.js` raw / gzip | 282,295 B / 85,000 B | 284,221 B / 85,771 B | — | +1,926 B raw / +771 B gzip (+0.9%) from error boundary and guards |
| Lazy `Files-*.js` raw / gzip | 3,434 B / 1,712 B | 4,240 B / 1,877 B | — | +806 B raw / +165 B gzip (guards) |
| Lazy `Assistant-*.js` raw / gzip | 14,275 B / 5,770 B | 14,639 B / 5,834 B | — | +364 B raw / +64 B gzip (guards) |
| CSS | 15,018 B / 3,930 B | 15,018 B / 3,930 B | unchanged | none |
| Build time | ~1.36 s | 1.26 s | noise-level (warm cache) | none |
| Runtime cost per interaction | — | — | No measurable change; guards are O(1) ref checks | none observed |

- This batch is reliability-focused; no throughput/latency optimization was claimed. Bundle growth is small and confined to error-handling code; further size reduction is scheduled in Batch 3.

### Reliability improvements

- Load failures now show a recoverable gate (“Can’t reach your workspace”, `Try again`, `Use another account`) or an alert toast over cached data instead of hanging; stale/out-of-order responses are ignored.
- Mutations can no longer leave the saving indicator stuck; failures revert the view after refresh and display a `role="alert"` message.
- A render exception shows a reload screen instead of a blank page.
- Double-submit is blocked for invites, files, and Assistant chat/scan; async work cannot set state after unmount.
- Review comments can no longer claim checklist ticks that failed to save, and Gemini files are cleaned up with bounded waits before returning.

### Tests performed

- `node --check api/chat.js api/research.js api/review.js` — pass.
- Temp Node fetch-mock `test-review.mjs` — pass: owner/editor/plain-fallback flows, 3 Gemini files deleted, checklist rows written before comment, comment lists only confirmed ticks.
- `npm run build` (project) — pass; preview harness rebuilt with synced UI sources.
- Browser verification on mock preview (`http://127.0.0.1:5200`):
  - Normal owner flow: Home → clip → Feedback → post comment → comment appears, toast “Saved”, 0 console errors.
  - `?fail=load` with cached data: cached home + alert toast “Couldn’t load your data: simulated load failure”; after clearing cache: gate with “Can’t reach your workspace”, `Try again`, `Use another account`, 0 console errors.
  - `?fail=save`: optimistic status reverts, “Not saved: simulated save failure” alert, `saving` false immediately and after 700 ms, 0 console errors.
  - `?fail=chat`: assistant error message shown, input re-enabled.
  - `?fail=review`: file section shows “Simulated review failure.”, `aria-busy="false"`, AI review button re-enabled.

### Remaining issues / not verified

- `?fail=load` and `?fail=save` behavior was verified only against the mock preview harness, not live Supabase network failures.
- Client fetch timeouts/cancellation (review/chat/research) remain scheduled for Batch 4; review still buffers full videos in memory (Batch 5/docs).
- Real Supabase/RLS, Vercel cold starts, and live Gemini/Groq calls remain unmeasured (documented limitation).
