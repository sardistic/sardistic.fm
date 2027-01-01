# Architectural Decisions

## 2026-12-31 — Count listening in the listener's timezone

- The backend pins its own timezone (`server/timezone.js`, default `America/New_York`, override with `STATS_TZ`). The container runs in UTC, which filed New Year's Eve plays under the next year and shifted every hour-of-day statistic.
- Dashboard payloads now carry `meta.timezone`. Clients apply the old fixed five-hour shift only when it is missing, so older cached payloads and the checked-in snapshot still read correctly.
- New server code must derive days, months and years with local `Date` getters, never `toISOString()` or `getUTC*`.

## 2026-12-31 — Build Year in Review from raw scrobbles

- `GET /api/year-review/:year` computes from the full history. The dashboard payload keeps ten artists per year and cannot answer discoveries, comebacks or streaks.
- Results are cached in memory against the scrobble count and current year. A review ignores plays after its own year, so finished years stay stable.
- Each year is addressable at `/review/YYYY`. The overview promotes it automatically in December and January; no yearly code change is needed.
- Title and uploader clean-up applies to the review only. Stored scrobbles are not modified.

## 2026-12-31 — Fail a sync rather than accept a partial page set

- Last.fm returns newest pages first and the sync marker advances to the newest play received, so stopping at a failed page lost the older pages permanently. Pages are retried, then the whole sync fails and the next run restarts from the same marker.

## 2026-09-14 — Load the music archive after the application shell

- Do not compile the multi-megabyte historical dashboard snapshot into the initial JavaScript bundle.
- Load current dashboard data from the existing production API; dynamically download the checked-in snapshot only when the first API request fails.
- Keep the initial document and loading shell descriptive and height-stable so people and crawlers receive useful content before the interactive archive is ready.
- Lazy-load non-default dashboard views and the optional WebGL background so the overview does not pay their startup cost.

## 2026-07-19 — Generate Jukebox queues from raw scrobbles

- The Jukebox ranking engine runs on the backend against the complete SQLite `scrobbles` history.
- The dashboard payload remains unchanged because its yearly and monthly track lists are intentionally truncated for frontend payload size.
- A five-minute in-memory catalog cache avoids rebuilding track, artist, album, year, month, and listening-gap aggregates for every recipe selection.
- The Jukebox feeds `MainDashboard`'s existing global playback queue. The YouTube player remains owned by the header, so changing dashboard views does not interrupt playback.
- This iteration creates in-app YouTube-backed queues. Saving playlists into a user's YouTube account remains a separate OAuth-enabled feature.

## 2026-07-19 — Split lint environments and retain runtime hook rules

- ESLint now treats `src/` as browser ESM/JSX, `server/` as Node CommonJS, and root build configuration as Node ESM.
- React Compiler optimization diagnostics are disabled because this project does not use React Compiler. Runtime correctness checks such as the Rules of Hooks and exhaustive dependencies remain enabled.
- Fast Refresh's single-export recommendation is disabled so the existing context-provider modules can continue exporting their hooks alongside providers.
