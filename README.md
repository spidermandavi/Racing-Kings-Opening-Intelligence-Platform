# Racing Kings Opening Intelligence Platform

A React + TypeScript web application for researching Racing Kings openings with actual Lichess game statistics and Fairy-Stockfish analysis. The current repository includes the Opening Explorer (Phase 1), local variant-engine analysis (Phase 2), and the Supabase integration foundation (Phase 3).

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

Cache is device-local at this stage. Phase 3 can additionally save completed analyses to a signed-in user's private Supabase account.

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


## Phase 3 — Supabase persistence and accounts

Phase 3 adds the Supabase client integration and migration. It is ready to connect to a **separate Supabase project dedicated to Opening Intelligence**; it has not been applied to any live database.

### Included

- Supabase email/password sign-up, sign-in, session restore and sign-out.
- Profiles created on first successful sign-in; profiles are private by default.
- Cloud saved-position sync with owner-scoped list, save and delete.
- Read-only shared Lichess snapshot table reserved for trusted ingestion; browser users cannot write or alter public Explorer statistics.
- Private Fairy-Stockfish analysis saving, with an explicit checkbox to publish an analysis.
- Repertoire creation, private/public visibility, current-position insertion, position listing and deletion.
- Analysis-job records for future resumable opening scans and PGN imports.
- SQL migration at \`supabase/migrations/20261224120000_opening_intelligence.sql\`.
- Row Level Security on every public table. Personal rows are owner-scoped; sharing requires an explicit \`is_public = true\`. The browser never receives a service-role or secret key.

### Connect a new Supabase project

The only Supabase project currently visible to the connected account is named \`racing-kings-titles-supabase\`, is inactive, and is associated with the separate Racing Kings Titles system. It was intentionally not reused. Create or select a **dedicated Opening Intelligence project** in the Supabase Dashboard before applying this migration.

In the project dashboard, copy the Project URL and publishable key from **Connect**. Do not copy a secret/service-role key into this frontend.

For local development, create \`.env.local\` (it is git-ignored) with:

\`\`\`dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
\`\`\`

You can start from \`.env.example\`. Then run:

\`\`\`bash
npm install
npm run dev
\`\`\`

For Vercel, add the same two variables in the project's Environment Variables settings and redeploy. For GitHub Pages, add repository **Actions variables** named \`VITE_SUPABASE_URL\` and \`VITE_SUPABASE_PUBLISHABLE_KEY\`; the Pages workflow passes them to Vite at build time. They are browser-visible project configuration, not secrets. Keep actual Supabase secrets out of \`VITE_*\` variables.

### Apply the database migration

The migration is committed but is **not applied**. After creating the dedicated project:

1. Install the current Supabase CLI and authenticate with \`supabase login\`.
2. From the repository root, link the new project: \`supabase link YOUR_PROJECT_REF\`.
3. Review the hosted change first: \`supabase db push --dry-run --remote\`.
4. Only after reviewing the diff, apply it with \`supabase db push --remote --yes\`.

CLI v3 targets the local stack by default, asks for explicit confirmation for hosted writes, and requires \`--yes\` for unattended or agent-run hosted changes. The command above targets the linked project only because \`--remote\` is explicit. Never link the inactive titles project for this migration.

After the migration is applied, check **Project Settings → API → Exposed schemas** includes \`public\`. The migration includes explicit table grants as well as RLS policies; both are needed for Data API access. Configure Auth's **Site URL** and allowed redirect URLs for your exact deployment and local development URL. Enable email/password sign-in in **Authentication → Providers → Email**.

### Security model

- Anonymous visitors can read only explicitly public profiles, research positions, engine analyses, findings and repertoires, plus public Lichess snapshots.
- Authenticated users can read/update/delete only their own private rows (or rows explicitly shared with them via the public flag).
- Saved positions and analysis jobs are private to the owner.
- Engine analysis sharing is opt-in in the analysis panel.
- Public-facing grants omit owner identifiers where they are not needed.
- No client-side service-role key, secret key, admin action or automatic account privilege escalation is present.

The schema contains \`analysis_jobs\` and \`opening_findings\` to support the next research phases, but Phase 3 does not yet execute opening scans in the background or generate JSON export bundles. Those remain Phase 4 and Phase 5 work.

### Verification status

GitHub Actions runs the unit tests and production build. The migration itself has not been executed against a live database because no active, dedicated Opening Intelligence Supabase project is connected yet. Test it on that new project before adding production users or research data.

## Blank page / hosting

A blank white page is not expected. The app previously used Vite's root-relative defaults, which can request JavaScript assets from the domain root instead of the GitHub Pages repository subpath. The Vite config now supports a \`VITE_BASE_PATH\`; the Pages workflow supplies the correct repository base path automatically. \`index.html\` also shows a startup card before React loads, and a React error boundary displays render-time errors instead of a blank screen.

The GitHub Pages workflow is at \`.github/workflows/deploy-pages.yml\`. It builds the app with the right base path, runs tests, and deploys the \`dist/\` artifact. Confirm **Settings → Pages → Build and deployment → Source = GitHub Actions** if GitHub Pages is not yet enabled. The deploy job will report the actual published URL after the first successful deployment.

The threaded Fairy-Stockfish WASM build still requires cross-origin isolation headers. GitHub Pages does not let repository owners set arbitrary response headers; use the configured Vercel or Netlify headers for full engine support. The static Opening Explorer can still render on GitHub Pages, but the engine may report that cross-origin isolation is unavailable there.

## Phase 4 — bounded, resumable opening discovery

Phase 4 adds a database-backed breadth-first scan of actual Lichess Racing Kings Explorer positions, with hard budgets and durable checkpoints.

### How the scanner works

- Start from the current Racing Kings FEN on the board.
- Apply one rating bucket, one time-control group, and an optional month range to every Explorer lookup.
- Filter moves by minimum game count and frequency.
- Expand a balanced selection of common moves and less-frequent played alternatives.
- Save each finding with its FEN, full UCI path from the starting position, move, game counts, frequency, expected scores, and filter signature.
- Deduplicate visited positions by board placement and side to move, so transpositions do not create an endless scan.
- Keep the frontier, visited positions, progress counters and findings in Postgres.

### Safety and resource limits

- Each Edge Function invocation processes at most 3 positions or roughly 22 seconds.
- The interface runs up to 5 batches per session, then offers a Continue action.
- A worker claims a job with an atomic 90-second lease. If a browser closes or a worker crashes, the lease expires and the saved cursor can be resumed.
- Failed batches roll the cursor back; finding upserts are idempotent.
- Lichess rate limits schedule the next retry through \`available_at\`, instead of spinning.
- A scan is capped at 500 positions, 16 plies, and 8 branches per position.
- Findings are written only by the trusted Edge Function. Browser users can read their own findings but cannot alter the move statistics used by the discovery engine.
- The Edge Function uses Supabase's \`@supabase/server\` \`withSupabase({ auth: "user" })\` wrapper and checks job ownership before privileged updates. The secret key never enters the browser.

The scanner is deliberately bounded. It does not run an unbounded crawl or keep a serverless invocation open for the entire research session.

### Files

- Protocol and validation: \`src/openingScanProtocol.ts\`
- Scanner UI: \`src/OpeningDiscoveryPanel.tsx\`
- Browser job/data API: \`src/supabaseData.ts\`
- Durable queue/lease schema: \`supabase/migrations/20261224160000_bounded_resumable_opening_scans.sql\`
- Edge worker: \`supabase/functions/opening-scan-worker/index.ts\`

### Activation status

The worker and migration are committed, but the Edge Function and Phase 3/4 migrations have not yet been deployed to the newly created Supabase project. The connected Supabase integration currently denies access to project ref \`fxjkrrybzhriytyoxdfn\`; do not run the migrations against the separate Titles project. Once the new project is authorized in the Supabase connector, apply both migrations in timestamp order, deploy \`opening-scan-worker\` with JWT verification enabled, and add the project URL and publishable key to the GitHub Pages Actions variables.

## Planned next phases

- **Phase 5:** versioned JSON exports generated from stored findings and uploaded to Supabase Storage in batches.
- **Phase 6:** incremental PGN import for custom rating bins, rating perspective, historical trends and opponent preparation.

## License note

`chessops` is licensed GPL-3.0-or-later. Review its license obligations before distributing a combined application under a different license.
