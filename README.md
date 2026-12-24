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

Phase 2 adds local Fairy-Stockfish analysis. Supabase persistence, user accounts and automated opening discovery are still planned for later phases.

## Requirements

- Node.js 20.19+ or 22.12+.
- npm.
- Modern browser with network access to `explorer.lichess.org`.

Phase 1 statistics do not require a Lichess token or Supabase project. Phase 2 installs the Fairy-Stockfish WASM package as an npm dependency.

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

## Phase 2 — Fairy-Stockfish engine analysis

Phase 2 uses the official Fairy-Stockfish WebAssembly port, pinned to npm package version `1.1.12`:

- Package: [fairy-stockfish-nnue.wasm](https://www.npmjs.com/package/fairy-stockfish-nnue.wasm)
- Upstream engine: [fairy-stockfish/Fairy-Stockfish](https://github.com/fairy-stockfish/Fairy-Stockfish)
- WebAssembly port: [fairy-stockfish/fairy-stockfish.wasm](https://github.com/fairy-stockfish/fairy-stockfish.wasm)

The upstream engine source explicitly registers the `racingkings` variant. The app checks that the downloaded engine advertises `UCI_Variant` with `racingkings` during startup and refuses to analyse if that check fails. It does not silently fall back to ordinary Stockfish.

### Engine setup

`npm install` installs the WASM package. The `predev` and `prebuild` scripts run `scripts/copy-fairy-stockfish.mjs`, which copies the official engine runtime, WASM binary, engine worker file and upstream license/authorship files from `node_modules` to `public/engine/`. Generated engine binaries are ignored by Git and are copied into Vite's production output automatically.

Start locally:

```bash
npm install
npm run dev
```

The Vite dev and preview servers include the required cross-origin isolation headers. For Vercel, `vercel.json` sets:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`

For Netlify, `public/_headers` provides the equivalent headers. On another host, configure the same response headers on the application document and ensure `stockfish.wasm` is served as `application/wasm`.

The npm package `1.1.12` is pinned to [this upstream WASM source commit](https://github.com/fairy-stockfish/fairy-stockfish.wasm/tree/b2e693ef1e111233ce3fb40685921708b3276ed6), whose `src/variant.cpp` includes the Racing Kings variant implementation. The app still performs its own runtime UCI option check before analysing.\n\nThe app requires a secure context (HTTPS or localhost), WebAssembly, Web Workers, SharedArrayBuffer and cross-origin isolation. If these conditions are not available, the UI shows an explicit engine error instead of pretending analysis succeeded. These headers are necessary for the threaded WASM build.

### Analysis controls and interpretation

- **Quick:** 1.2 seconds, 1 PV, 32 MB hash.
- **Standard:** 4 seconds, 2 PVs, 64 MB hash.
- **Deep:** 12 seconds, 3 PVs, 128 MB hash.
- Advanced settings: 500–60,000 ms budget, optional depth cap (in plies), 1–5 principal variations, 1–4 threads and 16–256 MB hash.
- One thread is the default, particularly appropriate for iPad/mobile devices.
- Analysis runs locally in the browser worker; time and strength depend on the device.
- The worker is configured with `UCI_Variant=racingkings`. The app checks this option before starting a search.
- UCI centipawn/mate scores are converted from the root side's point of view to a consistent White-positive convention. Positive means White is better; negative means Black is better.
- Mate-like scores are displayed separately. An engine score is an estimate, not a mathematically proven win.
- Principal variations are converted from UCI to Racing Kings SAN for display.

The evaluation is the engine's variant-specific score scale; it must not be interpreted as a literal piece/material advantage or a proven win. The WASM package is NNUE-capable, but this application does not bundle a separate Racing Kings NNUE network file.

### Evaluation cache

Completed analyses are cached in IndexedDB on the current browser/device. The cache key includes the Racing Kings board placement, side to move, engine identifier/version and analysis settings. FEN move counters are omitted from the position key; Racing Kings has no castling or en-passant rights. A cached result is labelled as cached and retains its original analysis timestamp/settings.

Cache is device-local at this stage. It is not shared with other users and is not stored in Supabase until Phase 3.

### Tests

```bash
npm test
npm run build
```

The unit tests cover UCI score normalization for both sides, mate-score presentation, engine-line parsing and position-cache keys. GitHub Actions runs tests and the production build on pushes and pull requests.

### License

The Fairy-Stockfish WASM package and `chessops` are GPL-3.0 or later. Their copyright/license files are copied alongside the engine runtime at build time. Review GPL obligations and provide access to the corresponding source when distributing the application or its bundled engine.

## Hosting

This is a static Vite application and can be deployed to Vercel, Netlify or another static host. The production output directory is `dist/`. Engine WASM assets are copied automatically during `npm run build`; ensure the hosting headers described above are active.


## Planned next phases

- **Phase 3:** Supabase Auth, migrations, RLS policies, shared positions/statistics, analysis jobs and personal repertoires.
- **Phase 4:** bounded, resumable opening scans processed by a dedicated worker rather than an unrestricted serverless function.
- **Phase 5:** versioned JSON exports generated from stored findings and uploaded to Supabase Storage in batches.
- **Phase 6:** incremental PGN import for custom rating bins, rating perspective, historical trends and opponent preparation.

## License note

`chessops` is licensed GPL-3.0-or-later. Review its license obligations before distributing a combined application under a different license.
