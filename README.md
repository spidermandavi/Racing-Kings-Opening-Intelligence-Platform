# Racing Kings Opening Intelligence Platform

A React + TypeScript web application for researching Racing Kings openings with actual Lichess game statistics. This repository starts with **Phase 1: a functional Opening Explorer**.

## Implemented in Phase 1

- Interactive board using the dedicated `RacingKings` implementation from `chessops` (not standard chess rules).
- Legal move generation, move execution, back/forward navigation and restart.
- Position-specific lookups against the public Lichess Opening Explorer `/lichess` endpoint with `variant=racingKings`.
- Move game counts, frequency, White/Draw/Black results, and separate White/Black expected scores.
- Native Lichess rating groups and time-control filters, with year/month date filters.
- Minimum game-count and move-frequency display filters, plus sorting by popularity and practical score.
- Five-minute in-memory result cache, serialized requests, and a minimum one-minute cooldown after HTTP 429.
- FEN and UCI sequence copying, Lichess analysis link, and browser-local saved position bookmarks.
- Responsive layout that moves the board above statistics on tablet/mobile.

Engine analysis, persistent shared database data, user accounts and automated discovery are not presented as working features yet. The engine-analysis control is explicitly marked for Phase 2.

## Requirements

- Node.js 20.19+ or 22.12+.
- npm.
- Modern browser with network access to `explorer.lichess.org`.

Phase 1 does not require a Lichess token, Supabase project or Fairy-Stockfish binary.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

Production build:

```bash
npm run build
npm run preview
```

## Lichess Explorer integration

Requests are made to:

```text
https://explorer.lichess.org/lichess
```

The app sends the Racing Kings variant, current FEN, selected rating groups, selected time-control groups and optional `since` / `until` filters.

### Rating group limitations

The Explorer uses fixed rating buckets. The current controls reflect these groups:

| API value | Rating range |
|---:|---|
| 0 | 0–999 |
| 1000 | 1000–1199 |
| 1200 | 1200–1399 |
| 1400 | 1400–1599 |
| 1600 | 1600–1799 |
| 1800 | 1800–1999 |
| 2000 | 2000–2199 |
| 2200 | 2200–2499 |
| 2500 | 2500+ |

Arbitrary ranges such as 2400–2599 or 2600+ cannot be requested from this Explorer endpoint. The app does not simulate those ranges. Exact ranges, mover/opponent rating perspectives and opponent rating differences require PGN imports with per-player game metadata in a later phase.

The date filters have month/year precision, not exact day precision. The Explorer returns aggregate statistics, not a full list of games or the rating of each player making each move.

### Data interpretation

- The position total is `white + draws + black`.
- Move frequency is `move games / all games at the position`.
- White expected score is `(white wins + 0.5 × draws) / move games`.
- Black expected score is `(black wins + 0.5 × draws) / move games`.

Explorer returns a limited list of common moves (the app requests up to 30). A legal move absent from that list is not treated as an observed move with zero games. An empty result is not a 0% win rate.

Requests are serialized and identical URLs are cached in memory for five minutes. HTTP 429 triggers a minimum one-minute cooldown. Lichess may apply additional rate limits.

## Hosting

This is a static Vite application and can be deployed to Vercel, Netlify or another static host. The production output directory is `dist/`.

## Planned next phases

- **Phase 2:** verify Fairy-Stockfish Racing Kings support; add an engine worker, analysis presets, normalized evaluation perspective and cached principal variations.
- **Phase 3:** Supabase Auth, migrations, RLS policies, shared positions/statistics, analysis jobs and personal repertoires.
- **Phase 4:** bounded, resumable opening scans processed by a dedicated worker rather than an unrestricted serverless function.
- **Phase 5:** versioned JSON exports generated from stored findings and uploaded to Supabase Storage in batches.
- **Phase 6:** incremental PGN import for custom rating bins, rating perspective, historical trends and opponent preparation.

## License note

`chessops` is licensed GPL-3.0-or-later. Review its license obligations before distributing a combined application under a different license.
