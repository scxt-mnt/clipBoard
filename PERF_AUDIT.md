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

---

## Batch 2 — Backend & Database Performance

**Status:** COMPLETED (code + local mocked validation; live database migration not applied/measured)

### Problems discovered

- `src/setup.sql` defined RLS policies and foreign keys but no secondary indexes on the columns used by every policy/lookup: `clips(team_id, editor, campaign_id)`, `comments(clip_id)`, `profiles(team_id)`, `campaigns(team_id)`, `invites(team_id)`.
- `api/research.js` made two sequential Supabase round trips on every request (`/auth/v1/user` to decode the user, then a `profiles` lookup by id) before calling Gemini; the second fetch also had no `try/catch`.
- `api/review.js` serialized work that does not depend on each other: role lookup waited for the clip query; the main video download waited for reference lookup/downloads; document list + downloads waited for all Gemini uploads; document downloads ran one at a time.
- Gemini cleanup (3 DELETEs) was awaited before starting validation/checklist/comment writes, adding a full round trip to the response path.

### Root causes

- Schema was built for small initial data and never had index tuning added alongside the team/RLS/campaign features.
- Research used the auth-server user endpoint when RLS on `profiles` already validates the JWT and returns a row only for team members (the pattern `api/chat.js` already used).
- Review was written as a linear script; only the main + reference Gemini uploads were parallelized.

### Changes implemented

1. **Database indexes (`src/setup.sql`, new `src/indexes.sql`)**
   - Added idempotent `create index if not exists` statements for all seven RLS/FK filter columns to the canonical setup file.
   - Added `src/indexes.sql` as a safe standalone migration (same statements, with commented rollback `drop index` lines and a note about `CONCURRENTLY` for very large tables).
2. **Research single-auth preflight (`api/research.js`)**
   - Replaced the two-step `/auth/v1/user` + `profiles?id=eq` preflight with one RLS-protected `profiles?select=id&limit=1` fetch (matching `chat.js`): non-OK → 401, empty → 403, network failure caught → 503. Question validation and Gemini fallback loop unchanged.
3. **Review parallel data collection (`api/review.js`)**
   - Role lookup now starts in parallel with the clip fetch instead of waiting for it.
   - After the clip is authorized, the main video download, campaign reference-video list/downloads (still sequential to cap peak memory at 2 videos), and campaign document list/parallel downloads run concurrently.
   - Document files are fetched concurrently (bounded to the same `limit:5` and 4 MB filter) and appended to the prompt parts in the original order: main video → references → documents → text.
   - Gemini cleanup now starts immediately after generation and is awaited while validation, checklist upsert, and comment insert run; all return/error paths await it, and the `catch` path awaits both any in-flight cleanup and any remaining files.
4. **Invariants preserved**
   - Authorization error order (403 clip → 404 video), reference limit/size rules/prompt wording, checklist owner/human filtering, checks-before-comment ordering, response shape `{ok,checked,references}`, and cleanup guarantees.

### Files modified

- `src/setup.sql`
- `src/indexes.sql` (new)
- `api/research.js`
- `api/review.js`
- `PERF_AUDIT.md` (this report)

### Performance comparison

Benchmark: `bench-api.mjs` (temp, outside repo) runs the `HEAD` baseline handlers and current handlers against the same mocked Supabase/Storage/Gemini fetch layer with 25 ms simulated RTT per request; 5 runs each, median reported. Scenario: owner review with 2 reference videos + 1 campaign document, 3 ticks; research success.

| Endpoint / metric | Previous (HEAD) | New | Actual improvement | Regression |
| --- | ---: | ---: | --- | --- |
| Research success fetches | 3 | 2 | −33% auth preflight requests | none |
| Research mocked median | 92.9 ms | 62.2 ms | −33.0% (−30.7 ms) | none |
| Review success fetches | 20 | 20 | unchanged request count | none |
| Review mocked median | 404.6 ms | 279.9 ms | −30.8% (−124.7 ms), ~5 serial RTTs removed | none |
| Review peak concurrent requests | 4 | 4 | same bound; document downloads ≤5 parallel | none |
| Bundle (client) | 284.2 KB / 85.8 KB gz | unchanged | no client code changed in this batch | none |

- Review/Research timings are simulated-RTT measurements, not live network timings. Request-count reduction (3→2 and eliminated serial dependency waves) is verified by the mocked fetch log.
- Database index impact is **not measured** against live Postgres/Supabase (no live access); benefit is expected on RLS-filtered scans as row counts grow and must be confirmed with `EXPLAIN (ANALYZE, BUFFERS)` on the live project after applying `src/indexes.sql`.

### Reliability improvements

- Research preflight network errors now consistently return a JSON 503 with a caught error log instead of an outer 500.
- Review cleanup is still guaranteed to be awaited on every normal return and error path, while no longer blocking database writes; a failing cleanup cannot skip/omit the response.
- Review document/reference collection failures propagate through the same top-level catch and cleanup path.

### Tests performed

- `node --check api/research.js api/review.js` — pass.
- `test-review.mjs` (temp fetch-mock) — pass: owner/editor filtering, prompt reference line, parts order `file,file,file,inline,text`, `Prefer` header, comment text, 3 deleted Gemini files, plain-text retry without checklist.
- Research edge-case mock checks — empty profile → 403 (1 fetch), invalid token → 401, fetch throw → 503 JSON + logged error.
- `bench-api.mjs` — 5-run medians above; all runs returned HTTP 200.
- SQL statics only: statements use `if not exists`, match existing table/column names, and are duplicated in both `setup.sql` and `indexes.sql`; no local Postgres available to execute them.

### Remaining issues / not verified

- `src/indexes.sql` has not been applied to the live database; live query plans before/after are unverified.
- Review still downloads reference videos sequentially and buffers main + references + documents in memory (Batch 5/docs).
- Client select trimming (`profiles *`, `comments(*)`, `checks(*)`) was evaluated and deferred: mock harness does not model PostgREST projection payloads, so no measured gain is available yet; most clip fields are used across UI/Assistant.
- No parallelism added to `api/chat.js` in this batch (already single-auth preflight + provider racing).

---

## Batch 3 — Frontend Performance

**Status:** COMPLETED (filter/render and asset improvements verified; search latency unchanged in mock harness)

### Problems discovered

- `App` recomputed and re-rendered the whole tree on every state change: `mine`/`scoped` lists, Home filtering/sorting, calendar grouping, and all clip cards were rebuilt for keystrokes/toasts/selections.
- Search filtering ran synchronously on the urgent input update and had no deferral.
- Calendar checked `mine.some(...)` for every day cell (31 × clips) and filtered all lists on every render.
- `Assistant` recomputed its full dataset `sig` and alert list on every parent render while closed.
- `index.html` loaded the Google Fonts stylesheet as a render-blocking request in `<head>` with no preconnect.
- Vite emitted one large entry JS bundle (React + Supabase + app); any app change invalidated caching for all vendor code.

### Root causes

- Single-component architecture with inline derived arrays and card render functions; no memo boundaries.
- No deferred search value or stable callbacks for list items.
- Default Vite single-chunk output and default external font `<link>`.

### Changes implemented

1. **Deferred search + memoized derived data (`src/App.jsx`)**
   - Added `useDeferredValue(q)` for the Clips filter; input value stays immediate while filtering uses the deferred query (empty search returns the existing `mine` array).
   - Memoized `mine`, `scoped`, filtered `found`, Home data (`act`, `due`, `turn`, pill counts, filtered/sorted items), calendar data (`overdue`, `planned`, `published`, `pubDates` Set), and calendar day clips.
   - Replaced per-day `mine.some` with a `pubDates` Set lookup.
   - Important fix: list sorting now copies before `.sort()` so memoized arrays are never mutated in place.
2. **Render containment (`src/App.jsx`)**
   - Extracted `ClipCard` and `ClipList` as `React.memo` components.
   - Replaced `go`/`open` with stable `useCallback`s (view-dependent `open`) so unchanged cards bail out when filters change or unrelated App state updates.
3. **Assistant memoization (`src/Assistant.jsx`)**
   - Memoized `items`, the proactive alert scan, and the data-change signature `sig`.
4. **Non-blocking fonts (`index.html`)**
   - Added `preconnect` hints for `fonts.googleapis.com` and `fonts.gstatic.com` (`crossorigin`).
   - Loaded the Archivo stylesheet with `media="print" onload="this.media='all'"` and a `<noscript>` fallback so it no longer blocks rendering.
5. **Vendor chunk split (`vite.config.js`)**
   - Added `manualChunks`: `react` (`react`, `react-dom`, `react-dom/client`) and `supabase` (`@supabase/supabase-js`) so app-only deploys invalidate only the small app entry chunk.

### Files modified

- `src/App.jsx`
- `src/Assistant.jsx`
- `index.html`
- `vite.config.js`
- `PERF_AUDIT.md` (this report)

### Performance comparison

**Bundle (production build):**

| Asset | Previous | New | Actual improvement | Regression |
| --- | ---: | ---: | --- | --- |
| Entry/app JS raw / gzip | 284.22 kB / 85.77 kB (single bundle) | 39.44 kB / 13.69 kB | App-only chunk −86% raw / −84% gzip; app-only changes re-download ~39 kB instead of 284 kB | — |
| React vendor JS | (in entry) | 140.78 kB / 45.23 kB | Stable cross-deploy cache | — |
| Supabase vendor JS | (in entry) | 104.49 kB / 28.06 kB | Stable cross-deploy cache | — |
| Total initial JS raw / gzip | 284.22 kB / 85.77 kB | 284.71 kB / 86.98 kB | Split into 3 cacheable chunks | +0.49 kB raw / +1.21 kB gzip (+1.4%) |
| Lazy `Files-*.js` raw / gzip | 4.24 kB / 1.88 kB | 4.30 kB / 1.92 kB | — | +0.06 kB / +0.04 kB |
| Lazy `Assistant-*.js` raw / gzip | 14.64 kB / 5.83 kB | 14.77 kB / 5.89 kB | — | +0.13 kB / +0.06 kB |
| CSS raw / gzip | 15.02 kB / 3.91 kB | 15.02 kB / 3.91 kB | unchanged | none |
| Build time | 1.26 s | 1.80 s | — | +0.54 s from chunk splitting (still <2 s) |

**Interaction timings (production preview builds, same mock harness, same script; pre-Batch-3 build from HEAD UI files on port 5201 vs new build on port 5200; 3 alternating rounds; median):**

| Workload | Base median | New median | Actual improvement | Notes |
| --- | ---: | ---: | --- | --- |
| 300 clips — Home filter click | 19.7 ms | 19.3 ms | ~−2% (within noise) | small lists dominated by layout |
| 1,000 clips — Home filter click | 72.8 ms (76.6, 72.8, 57.7) | 56.7 ms (56.7, 56.1, 57.2) | **−22.1%** (−16.1 ms) | memoized cards bail out for retained items |
| 300 clips — 3-key search | 31.1 ms | 32.2 ms | unchanged | run-to-run noise |
| 1,000 clips — 3-key search | 71.9 ms median in round run; per-char settle 220–362 ms sum | 100.7 ms median in round run; per-char settle 239–355 ms sum | **no measurable improvement** (one round-median run showed a regression; detailed per-char runs comparable) | DOM mount/unmount of 100–500 cards per keystroke dominates; `useDeferredValue` does not reduce total commit work in this harness |
| Home DOM nodes (10 clips) | 182 | 188 | — | +6 nodes (minor markup/wrapper difference; same cards) |
| DCL / load (10 clips) | 64 / 64 ms | 72 / 72 ms | local cached noise; no FCP improvement claimed | font stylesheet is now non-blocking (verified `media="all"` after load; 2 preconnect hints) |

**Not verified:** FCP/LCP/INP from Lighthouse or a cold-cache network could not be measured in the in-app headless browser (FCP entry unavailable, Google Fonts cached locally); font non-blocking behavior was verified structurally, not by cold-load paint timing.

### Reliability improvements

- List sorting no longer mutates memoized/shared arrays (prevents subtle ordering side effects).
- Search input remains controlled and Escape clear still works; empty-state message uses the deferred query so it matches the rendered list.
- Memoization keys include `team`, clip object identity, and `view`-dependent callbacks, so data changes still propagate to cards.

### Tests performed

- `npm run build` — pass (chunk sizes above).
- Preview harness rebuilt and served on 5200; baseline preview built from pre-Batch-3 UI files on 5201 for same-harness comparison.
- Browser functional regression (new build, big=10): Home renders 10 cards; filter Editing shows 2; search “why” shows 1; clip opens with Video tab and Back; Calendar renders 31 day buttons; FAB/Assistant loads; 0 console errors.
- Browser functional regression (baseline build) matched all counts/titles.
- Interaction benchmark script run 3 alternating rounds at 300/1,000 clips plus detailed per-keystroke runs (above).

### Remaining issues

- Search keystrokes at 1,000 clips still cost ~50 ms for the first character because mounting/unmounting hundreds of cards dominates; virtualization, pagination, or incremental list rendering would be needed for a real win (deferred to avoid changing UI/UX behavior).
- CSS/asset preload tuning for fonts (self-hosting) not done; Google Fonts still external.
- Bundle still ships Supabase client eagerly on first load (used immediately for auth/data, so kept eager).

---

## Batch 4 — Network & API Optimization

**Status:** COMPLETED (code + build/mock validation; long-timeout UI paths not exercised end-to-end in browser)

### Problems discovered

- `Files.review` and `Assistant.post` called `fetch` with no timeout or cancellation; a stalled serverless function left “AI is reviewing…” / “Thinking…” indefinitely and kept the request/UI busy forever.
- Auth token retrieval and fetch logic were duplicated in `Files` and `Assistant`, with inconsistent error messages.
- `App.load()` allowed overlapping full-workspace reloads when Realtime/poll/visibility/online/save triggers arrived while a load was in flight; the sequence guard prevented stale writes but duplicate queries and network/egress still occurred.
- Serverless auth/DB/storage/Gemini fetches in `api/chat.js`, `api/research.js`, and `api/review.js` had no per-request timeouts (only provider calls were bounded), so a hung dependency could consume the whole function duration or leave requests hanging.

### Root causes

- Network calls were trusted to resolve; no shared client request helper and no per-step server timeouts.
- Load concurrency was guarded only for result ordering, not for request deduplication.

### Changes implemented

1. **Shared client request helper (`src/api.js`, new)**
   - `postJson(url, body, {timeout, timeoutMessage, signal})`: gets the Supabase session token (throws “Sign in again.” if missing), sends JSON POST, parses JSON safely, maps non-OK responses to their error message, converts `TypeError` to a friendly connection message, converts abort into a timeout/cancel message, and always clears timers/listeners.
2. **Client timeout + cancellation**
   - `src/Files.jsx`: review now uses `postJson('/api/review', …, {timeout: 90000})`; an `AbortController` is stored in a ref and aborted on unmount/folder change, with ref/timer cleanup in `finally`.
   - `src/Assistant.jsx`: chat calls use a 25 s timeout; `/api/research` calls use 50 s; error messages are specific to chat vs web search.
3. **Workspace load coalescing (`src/App.jsx`)**
   - Added `loadBusy`/`loadQueued`/`loadRef` refs: while a load is in flight, additional triggers set one queued flag instead of issuing parallel queries; when the active load settles, a single follow-up load runs using the latest closure. Sequence-stale results still do not apply.
4. **Bounded server fetches**
   - `api/chat.js`: auth/RLS preflight `AbortSignal.timeout(5000)` (provider attempts already 8 s; `maxDuration:20`).
   - `api/research.js`: auth/RLS preflight 5 s; Gemini attempts remain 18 s each; `maxDuration:60`.
   - `api/review.js`: clip/role/list/checks/comment Supabase requests 8 s; storage downloads 30 s; Gemini upload start 20 s, upload finalize 30 s, poll 10 s, generate 20 s; cleanup deletes remain 5 s.

### Files modified

- `src/api.js` (new)
- `src/App.jsx`
- `src/Assistant.jsx`
- `src/Files.jsx`
- `api/chat.js`
- `api/research.js`
- `api/review.js`
- `PERF_AUDIT.md` (this report)

### Performance comparison

| Metric | Previous | New | Actual improvement | Regression |
| --- | ---: | ---: | --- | --- |
| Entry/app JS raw / gzip | 39.44 kB / 13.69 kB | 39.74 kB / 13.79 kB | — | +0.30 kB / +0.10 kB |
| New shared `api-*.js` chunk | — | 1.01 kB / 0.61 kB | shared session+fetch code, used by lazy Files and Assistant | +0.61 kB gzip when lazy chunks load |
| Lazy `Files-*.js` | 4.30 kB / 1.92 kB | 4.10 kB / 1.82 kB | smaller after deduplication | — |
| Lazy `Assistant-*.js` | 14.77 kB / 5.89 kB | 14.54 kB / 5.76 kB | smaller after deduplication | — |
| Total initial JS gzip (app+react+supabase) | 86.98 kB | 87.08 kB | — | +0.10 kB |
| Stalled AI/review UI recovery | indefinite (until server/platform timeout) | chat 25 s, research 50 s, review 90 s, with cancel on unmount | bounded worst-case waiting; abort frees UI state | none |
| Concurrent workspace loads | N duplicate query sets possible | 1 in-flight + at most 1 follow-up | eliminates duplicate query bursts during slow loads (verified by code path; mock load is synchronous so not timed) | none |

- Server timeouts reduce worst-case hung requests but were not benchmarked for live latency (mock tests resolve immediately).

### Reliability improvements

- Stalled review/chat/web-search calls now end with a clear error and re-enabled controls instead of spinning forever; unmounting cancels in-flight review requests.
- Session-missing handling is consistent across review and assistant calls.
- Serverless handlers now fail fast on hung auth/DB/storage/Gemini calls within bounded steps, keeping cleanup paths reachable inside `maxDuration`.

### Tests performed

- `node --check api/chat.js api/research.js api/review.js` — pass.
- `test-review.mjs` fetch-mock — pass after all timeout additions.
- `npm run build` — pass (chunk sizes above).
- Existing preview browser flows re-verified in Batch 1/3; timeout/abort paths verified by build + code inspection, not by waiting 25–90 s in a live browser test.

### Remaining issues

- Supabase client queries (`load()`, mutations) still rely on the Supabase SDK’s internal fetch without an app-level timeout; if a request hangs, `loadBusy` stays true and queued refreshes wait.
- Review/chat/research client timeouts are longer than serverless `maxDuration` for research (50 s vs 60 s max) and review (90 s vs 60 s max); platform timeout errors still surface via the JSON/network fallback.
- Full end-to-end timeout/abort browser tests are deferred to the Batch 6 test suite where feasible with mocked fetch.

---

## Batch 5 — Resource Management

**Status:** COMPLETED (code, build and preview regression verified; service worker runtime behavior over HTTPS not verified)

### Problems discovered

- `public/sw.js` wrote every successful same-origin and jsDelivr GET response into cache `cb1` with no size limit, no eviction, and no cleanup of older cache versions. Over time (or after asset-hash changes) the cache grew without bound and retained obsolete bundles.
- The cache write was fire-and-forget inside `respondWith` (`caches.open(...).then(x=>x.put(...))` not returned), so the worker could be terminated before the write finished and failures became unhandled rejections.
- A new service worker did not call `skipWaiting()`/`clients.claim()`, so old worker logic and old cache lived until every tab closed.
- `Assistant` started chat/research fetches through `postJson` without an abort signal; closing the sheet/unmounting the app left the request running and the `think()` loop could continue running read-only tools after unmount.
- `api/review.js` downloaded the main clip, up to 2 reference videos (25 MB each) and up to 2 documents into memory with no size cap on the main clip; a large upload could exhaust serverless memory or hit the function wall clock with no useful error.

### Root causes

- Cache lifetime/size not designed; no cache version constant.
- Abort plumbing existed in `postJson` (Batch 4) but was not wired from `Assistant`.
- Main video size trusted implicitly; only a download timeout bounded the resource.

### Changes implemented

1. **Bounded, versioned service worker cache (`public/sw.js`)**
   - Cache name constant `cb2`, cap `MAX = 40` entries.
   - `install` → `skipWaiting()`; `activate` deletes old `cb*` caches except `cb2` and then `clients.claim()`.
   - `fetch`: network request is started immediately and returned via `respondWith(net.catch(...))` for zero added latency; caching runs in `e.waitUntil(...)` with the `r.clone()` and a `trim()` that deletes the oldest entries above 40; failed or non-OK responses are not cached; errors are caught so cache failures never break requests.
2. **Assistant request lifecycle (`src/Assistant.jsx`)**
   - Added `ctlRef` `AbortController`; unmount aborts any in-flight chat/research request.
   - `post(url, body, signal)` passes the signal through `postJson`; `think(messages, signal)` accepts and forwards it, checks `signal.aborted` between steps, and rethrows cancellation instead of treating it as a tool failure.
   - `send()` and `scan()` each create a controller (aborting any previous request), ignore `Cancelled.` when updating UI, and clear the ref in `finally`. `scan()` also skips when a chat request is already busy.
3. **Main video memory guard (`api/review.js`)**
   - `MAX_MAIN_BYTES = 150 * 1024 * 1024`. The main download checks `Content-Length` before buffering and the actual byte length after buffering; over-limit returns HTTP 413 “This video is over 150 MB. Compress it or upload a shorter clip, then try again.” before any upload/cleanup work is started.

### Files modified

- `public/sw.js`
- `src/Assistant.jsx`
- `api/review.js`
- `PERF_AUDIT.md` (this report)

### Performance comparison

| Metric | Previous | New | Actual improvement | Regression |
| --- | ---: | ---: | --- | --- |
| Initial JS gzip (app + react + supabase) | 87.08 kB | 87.08 kB | unchanged | none |
| Lazy `Assistant-*.js` raw / gzip | 14.54 kB / 5.76 kB | 15.19 kB / 5.95 kB | abort/lifecycle handling | +0.65 kB raw / +0.19 kB gzip |
| Lazy `Files-*.js` raw / gzip | 4.10 kB / 1.82 kB | 4.10 kB / 1.82 kB | unchanged | none |
| Shared `api-*.js` raw / gzip | 1.01 kB / 0.61 kB | 1.01 kB / 0.61 kB | unchanged | none |
| CSS raw / gzip | 15.02 kB / 3.91 kB | 15.02 kB / 3.91 kB | unchanged | none |
| SW cache entries | unbounded (every hashed asset ever fetched) | ≤ 40, oldest evicted | bounded storage; obsolete hashes dropped | none |
| Cache write vs response | response returned after `clone()` but write not tied to worker lifetime | response independent of `waitUntil` cache write | no added response latency; writes survive worker idle | none |
| Main review video size | unbounded | rejected above 150 MB before buffering | prevents memory spike / timeout on oversized files | none for clips under 150 MB |
| Build time | 1.37 s equivalent | 1.37 s | unchanged | none |

### Reliability improvements

- Old service-worker caches from previous deploys are removed automatically on activation; stale assets cannot accumulate.
- Unmounting/closing the assistant aborts in-flight requests and stops the research loop, so late responses cannot mutate unmounted state or continue spending API quota.
- Oversized main videos get an immediate, actionable 413 instead of a serverless crash/timeout (reference videos were already capped at 25 MB each, documents at 4 MB each).
- `scan()` no longer runs concurrently with a user chat request.

### Tests performed

- `node --check public/sw.js`, `node --check api/review.js`, `node --check src/api.js` — pass.
- `test-review.mjs` fetch-mock suite — pass (owner/editor/plain, checklist, cleanup deletes, prompt retries).
- `npm run build` — pass (sizes above).
- Preview harness rebuilt from current project files (mock Supabase) and served on port 5200; browser regression: Home renders 10 cards, Editing filter → 2, search “demo” → 1 card, clip opens “Why most product demos fail”, Video tab lists files, “AI review” → note “Review added under Feedback. 2 checklist items ticked automatically.” and switches to Feedback tab; Assistant opens, chat request returns a mock proposal, Live checks “Check now” returns mock suggestions; 0 console errors.

### Remaining issues

- Service worker behavior (`skipWaiting`, cache trim, old-cache deletion, offline fallback) was not exercised in a real HTTPS browser session; only syntax and code path review.
- Supabase client-side uploads in `Files.jsx` (`box().upload`) cannot be cancelled mid-upload and do not have an app-level timeout; the existing `busy` state blocks other actions until the SDK call settles.
- Browser cache storage quota/eviction by the browser itself is outside app control; serverless-side `fetch` response bodies are still fully buffered for the main clip up to 150 MB (streaming upload would be a larger refactor).

---

## Batch 6 — Testing & Regression Prevention

**Status:** COMPLETED (serverless handlers and shared client request helper covered by `npm test`; UI/browser flows remain a manual preview checklist)

### Problems discovered

- The repository had no test script or test directory; reviews, chat, research and client request behavior were only checked with throwaway scripts in the temp directory and manual preview runs. Fixes from Batches 1–5 could regress silently.
- `src/api.js` imported `./supabase`, which touches `import.meta.env` and `document` at module load, so `postJson` (timeout, abort, error mapping) could not be unit-tested under Node.
- `api/research.js` treated a whitespace-only question as valid (`String('   ')` is truthy) and spent model calls on it.
- Handler model lists were private constants, so tests could not reference the configured fallback chain without duplicating model names.

### Root causes

- Prototype project without an automated regression harness; test code lived outside the repo.
- No separation between pure request logic and browser/Supabase wiring.
- Input validation relied on truthiness without trimming.

### Changes implemented

1. **Project test suite (`test/`, new)**
   - `package.json`: added `"test": "node --test"` (Node's built-in runner, no new dependencies).
   - `test/helpers.mjs`: env setup, test JWT builder, Vercel-style `invoke(handler, …)` harness, fetch mock/restore helper, response builders.
   - `test/review.test.mjs` (13 tests): 405; bad clip id/path traversal rejected before network; owner flow uploads main + 2 reference videos + document, prompt mentions reference videos, checklist rows and merge-duplicates header, comment text, all 3 uploads deleted; editor never writes owner-only or human checklist rows; duplicate/unknown checklist items ignored; non-JSON model output retries without schema and still saves; clip not visible → 403; main video >150 MB rejected by `Content-Length` and by actual byte length before upload; failed comment save → 500 with “checklist was updated” message and cleanup still runs; failed checklist write → comment saved without claiming ticks; model unavailable → 503 + cleanup; authorization header forwarded to Supabase.
   - `test/chat.test.mjs` (9 tests): 405; missing configuration; auth network failure 503, invalid token 401, non-member 403; non-array messages and oversized body 400; fastest provider wins and slower provider is aborted; Groq fallback when Gemini fails; second-choice models tried; empty content/tool-less responses rejected; providers without keys skipped.
   - `test/research.test.mjs` (7 tests): 405; auth failure/401/403; empty or whitespace question 400; grounding response mapped to text, up to 6 web sources and suggestions; fallback to second model on HTTP error/empty text; network failure on all models → 503; missing key → 400.
   - `test/client-api.test.mjs` (6 tests): bearer token + JSON body sent; missing session stops before fetch; server error message surfaced; non-JSON error fallback; network `TypeError` → friendly connection message; timeout and pre/during external abort map to timeout/cancel messages.
2. **Testable client request helper (`src/post.js` new, `src/api.js` simplified)**
   - Moved the pure `postJson` implementation to `src/post.js` with injectable `session` getter; `src/api.js` now only binds the Supabase session lookup and re-exports `postJson`. Importers (`Assistant`, `Files`) are unchanged.
3. **Input validation (`api/research.js`)**
   - Question is trimmed before the empty check and before slicing to 1000 characters.
4. **Exported model configuration (`api/chat.js`, `api/research.js`)**
   - `chat.js` exports `P` (providers + model fallback lists) and `research.js` exports `MODELS` so tests and diagnostics reference the same configuration the handlers use.

### Files modified / added

- `test/helpers.mjs` (new)
- `test/review.test.mjs` (new)
- `test/chat.test.mjs` (new)
- `test/research.test.mjs` (new)
- `test/client-api.test.mjs` (new)
- `src/post.js` (new)
- `src/api.js`
- `api/chat.js`
- `api/research.js`
- `package.json`
- `PERF_AUDIT.md` (this report)

### Performance comparison

| Metric | Previous | New | Actual improvement | Regression |
| --- | ---: | ---: | --- | --- |
| Automated tests in repo | 0 | 35 (all passing) | regressions in handlers/request helper now caught in ~0.7 s locally | none |
| Shared `api-*.js` raw / gzip | 1.01 kB / 0.61 kB | 1.17 kB / 0.66 kB | wrapper split for testability | +0.16 kB raw / +0.05 kB gzip |
| Initial JS gzip (app + react + supabase) | 87.08 kB | 87.08 kB | unchanged | none |
| Lazy `Assistant-*.js` / `Files-*.js` gzip | 5.95 kB / 1.82 kB | 5.95 kB / 1.82 kB | unchanged | none |
| Build time | 1.37 s | 1.83 s | — | measurement noise / cold run; bundle size unchanged |
| Test suite runtime | — | ~0.66 s for 35 tests | runs on every `npm test` with no network | none |

### Reliability improvements

- Every behavior hardened in Batches 1–5 on the API side (auth/RLS preflight, timeouts via `AbortSignal`, validation, cleanup, checklist permission rules, fallback races, main-video size guard, non-JSON fallback) now has a regression test.
- Client timeout/abort/error mapping for `postJson` is verified without a browser or live backend.
- Whitespace-only web research questions no longer trigger wasted AI calls.

### Tests performed

- `npm test`: 35 tests, 35 pass, 0 fail (~0.66 s).
- `npm run build`: pass; chunk sizes above.
- Browser preview regression from Batch 5 re-run against rebuilt preview (mock Supabase): no console errors; chat, live checks, and AI review flows pass.
- No live Supabase/Gemini/Groq calls are made by the test suite; all provider and DB responses are mocked.

### Remaining issues

- No automated browser/component tests (Playwright/Vitest not added to avoid dependencies); UI regressions are caught by the preview checklist and the build, not by `npm test`.
- No CI workflow file; `npm test` + `npm run build` must be run locally or added to the deploy pipeline.
- Tests cover handler behavior against mocks, not live RLS policies or real model output quality.
- `test/helpers.mjs` is discovered by `node --test` as a (passing, empty) test file because it lives in `test/`; harmless but it adds one entry to the test count.

---

## Batch 7 — Observability & Diagnostics

**Status:** COMPLETED (structured server logs verified locally; client diagnostics wired into the preview build, not shipped to a remote log sink)

### Problems discovered

- Serverless handlers logged ad-hoc strings or nothing: provider failures were `console.error(model, status)`, unhandled errors were `console.error(e)` (which can include request URLs or provider text), and there was no request id, duration, or consistent category to correlate a failed review/chat/research request with its upstream steps.
- Client-side failures (render crash, unhandled promise rejection, slow workspace load, offline/online transitions) were invisible: the error boundary only wrote to the console and no timing for slow loads was recorded.

### Root causes

- No shared logging utility or timing instrumentation on the server.
- No client diagnostics module; `App.load` did not measure or report duration.

### Changes implemented

1. **Structured server logging (`lib/log.js`, new — outside `api/` so it is not deployed as a function)**
   - `requestId(req)` reuses `x-vercel-id` / `x-request-id` when present, otherwise generates a short id.
   - `logEvent(level,event,fields)` emits one JSON line `{ts,level,event,...}` to `console.log/warn/error`.
   - `tracker(event,req,extra)` returns `info/warn/error/done` helpers; every line carries `rid`, elapsed `ms`, and the event name. Only short metadata is passed: status codes, model names, step durations, counts, error class names. Tokens, questions, prompts, clip text and response bodies are never logged.
2. **Handler instrumentation**
   - `api/chat.js`: `chat` tracker with `rid`; logs `auth_failed`, `provider_http` (model + status), `provider_failed` (model + error name), final `done` with status/model/attempt, unhandled error class only.
   - `api/research.js`: `research` tracker; logs `auth_failed`, `model_http`, `model_empty`, `model_failed`, final `done` with status/category.
   - `api/review.js`: `review` tracker with clip id (already sent by the client; no user text); logs `role_parse`, `downloads` (main bytes, reference/doc counts, whether a ref was skipped), `model_ok`/`model_http`/`model_failed` per attempt, `checks_write` status, and final `done` with status/refs/checked/cleaned counts plus failure categories (`not_found`, `too_big`, `no_model`, `comment_write`, `error`).
3. **Client diagnostics (`src/diag.js`, new)**
   - `diag(event, data)` appends a bounded ring buffer entry (max 25) with a timestamp to memory and `sessionStorage` under `cb:diag`, and mirrors it with `console.warn('[clipboard]', …)`. Values are filtered to short scalars/arrays so no clip text, prompts or emails are stored.
   - `recentDiag()` reads the session log for local troubleshooting.
   - `watchErrors()` registers global `error`, `unhandledrejection`, `online` and `offline` listeners (idempotent).
4. **Wiring**
   - `src/main.jsx`: calls `watchErrors()` once; `ErrorBoundary.componentDidCatch` now records `render_error` with the sanitized message and the failing component name before the existing console error.
   - `src/App.jsx`: `load()` measures duration; failures record `load_failed` with online flag and ms; loads over 3 s record `slow_load` with ms and clip count.

### Files modified / added

- `lib/log.js` (new)
- `src/diag.js` (new)
- `src/main.jsx`
- `src/App.jsx`
- `api/chat.js`
- `api/research.js`
- `api/review.js`
- `PERF_AUDIT.md` (this report)

### Performance comparison

| Metric | Previous | New | Actual improvement | Regression |
| --- | ---: | ---: | --- | --- |
| Entry/app JS raw / gzip | 39.74 kB / 13.79 kB | 41.21 kB / 14.34 kB | diagnostics module bundled | +1.47 kB raw / +0.55 kB gzip |
| Shared `api-*.js` raw / gzip | 1.17 kB / 0.66 kB | 1.17 kB / 0.67 kB | unchanged | +0.01 kB gzip (noise) |
| Initial JS gzip (app + react + supabase) | 87.08 kB | 87.63 kB | — | +0.55 kB gzip (+0.6%) |
| Server log line | ad-hoc text / none | one JSON line with `rid`, elapsed `ms`, event, category/status/model | request correlation across auth → download → model → write → cleanup | none |
| Client error visibility | console only | bounded session ring buffer + console warning + global handlers | render errors, rejections and slow loads (>3 s) are diagnosable on-device | one `console.warn` per diagnostic event |

### Reliability / operability improvements

- Any failing AI request can now be traced by request id and step timing without logging user content or secrets.
- Slow workspace loads and client crashes leave a small on-device trail (`sessionStorage['cb:diag']`, max 25 entries) that does not grow without bound.
- Global rejection/error handlers do not prevent default browser behavior; they only record sanitized metadata.

### Tests performed

- `npm test` — 35/35 pass after instrumentation.
- `npm run build` — pass (sizes above).
- Direct handler invocation with a fake `x-vercel-id` produced: `{"ts":…,"level":"info","event":"chat","rid":"test-rid-1","ms":41,"msg":"done","status":200,"model":"gemini-3.5-flash-lite","attempt":0}` and the logged line did not contain the fake user message.
- Preview regression (rebuilt later with feature work) confirms the client bundle loads; client diagnostic events are verified by code path and console inspection.

### Remaining issues

- No remote log sink or alerting (e.g., Vercel Log Drains/Sentry); logs are only in platform console output, and client diagnostics only live in `sessionStorage`.
- Client diagnostics are not uploaded anywhere, so support relies on the user reading the console or session storage.
- No sampling/rate limiting on client diagnostic warnings beyond the 25-entry buffer; repeated errors still emit repeated console warnings.
