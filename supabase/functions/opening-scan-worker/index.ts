import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { parseFen, makeFen } from "npm:chessops@0.15.2/fen";
import { RacingKings } from "npm:chessops@0.15.2/variant";
import { parseUci } from "npm:chessops@0.15.2/util";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const BATCH_MAX_POSITIONS = 3;
const BATCH_MAX_WALL_MS = 22_000;
const MIN_REQUEST_GAP_MS = 1_100;
const REQUEST_TIMEOUT_MS = 6_000;
const MAX_FRONTIER = 2_000;

type ScanOptions = {
  rootFen: string;
  rating: number | "all";
  speed: string | "all";
  since: string;
  until: string;
  maxPositions: number;
  maxPlies: number;
  minGames: number;
  minFrequency: number;
  branchesPerPosition: number;
};

type FrontierNode = { fen: string; movesUci: string[]; ply: number };
type ScanCursor = { version: 1; frontier: FrontierNode[]; visitedKeys: string[] };
type AnalysisJob = {
  id: string;
  user_id: string;
  job_type: string;
  status: string;
  request: unknown;
  scan_cursor: unknown;
  lease_token: string | null;
  processed_positions: number;
  max_positions: number;
  results_count: number;
  failure_count: number;
  available_at: string;
};
type ExplorerMove = { uci: string; san?: string; white: number; draws: number; black: number };
type ExplorerResponse = { white: number; draws: number; black: number; moves: ExplorerMove[] };

class RetryableError extends Error {
  retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds = 60) {
    super(message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMonth(value: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function validateOptions(value: unknown): ScanOptions {
  if (!isRecord(value)) throw new Error("Opening scan request is invalid.");
  const rootFen = typeof value.rootFen === "string" ? value.rootFen.trim() : "";
  if (!rootFen || rootFen.length > 200) throw new Error("Starting Racing Kings FEN is invalid.");
  const parsed = parseFen(rootFen);
  if (parsed.isErr) throw new Error("Starting Racing Kings FEN could not be parsed.");
  const position = RacingKings.fromSetup(parsed.value);
  if (position.isErr) throw new Error("Starting FEN is not a legal Racing Kings position.");

  const ratingValue = value.rating;
  const validRatings = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];
  if (ratingValue !== "all" && (typeof ratingValue !== "number" || !validRatings.includes(ratingValue))) {
    throw new Error("Rating bucket is not supported.");
  }

  const speedValue = value.speed;
  const validSpeeds = ["ultraBullet", "bullet", "blitz", "rapid", "classical", "correspondence"];
  if (speedValue !== "all" && (typeof speedValue !== "string" || !validSpeeds.includes(speedValue))) {
    throw new Error("Time-control group is not supported.");
  }

  const since = typeof value.since === "string" ? value.since : "";
  const until = typeof value.until === "string" ? value.until : "";
  if ((since && !isMonth(since)) || (until && !isMonth(until)) || (since && until && since > until)) {
    throw new Error("Date filters must be valid YYYY-MM months in ascending order.");
  }

  const numberSetting = (key: string, fallback: number, min: number, max: number) => {
    const raw = value[key] === undefined ? fallback : Number(value[key]);
    if (!Number.isInteger(raw) || raw < min || raw > max) {
      throw new Error(`${key} must be a whole number between ${min} and ${max}.`);
    }
    return raw;
  };
  const minFrequency = value.minFrequency === undefined ? 0.25 : Number(value.minFrequency);
  if (!Number.isFinite(minFrequency) || minFrequency < 0 || minFrequency > 100) {
    throw new Error("Minimum move frequency must be between 0 and 100%.");
  }

  return {
    rootFen,
    rating: ratingValue as number | "all",
    speed: speedValue as string | "all",
    since,
    until,
    maxPositions: numberSetting("maxPositions", 100, 10, 500),
    maxPlies: numberSetting("maxPlies", 8, 1, 16),
    minGames: numberSetting("minGames", 10, 1, 100000),
    minFrequency,
    branchesPerPosition: numberSetting("branchesPerPosition", 6, 1, 8),
  };
}

function positionKey(fen: string) {
  return "racingkings|" + fen.trim().split(/\s+/).slice(0, 2).join(" ");
}

function explorerUrl(fen: string, options: ScanOptions) {
  const params = new URLSearchParams({
    variant: "racingKings",
    fen,
    moves: "30",
    topGames: "0",
    recentGames: "0",
  });
  if (options.rating !== "all") params.set("ratings", String(options.rating));
  if (options.speed !== "all") params.set("speeds", options.speed);
  if (options.since) params.set("since", options.since);
  if (options.until) params.set("until", options.until);
  return `https://explorer.lichess.org/lichess?${params.toString()}`;
}

function safeCounts(value: unknown): value is { white: number; draws: number; black: number } {
  if (!isRecord(value)) return false;
  return ["white", "draws", "black"].every((key) =>
    typeof value[key] === "number" && Number.isSafeInteger(value[key]) && Number(value[key]) >= 0
  );
}

function validateExplorer(value: unknown): ExplorerResponse {
  if (!safeCounts(value) || !isRecord(value) || !Array.isArray(value.moves)) {
    throw new RetryableError("Lichess returned an unexpected Explorer response.", 15);
  }
  const moves = value.moves.filter((row): row is ExplorerMove =>
    isRecord(row) &&
    typeof row.uci === "string" &&
    /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(row.uci) &&
    safeCounts(row)
  ).map((row) => ({
    uci: row.uci,
    ...(typeof row.san === "string" ? { san: row.san } : {}),
    white: row.white,
    draws: row.draws,
    black: row.black,
  }));
  return {
    white: value.white,
    draws: value.draws,
    black: value.black,
    moves,
  };
}

async function fetchExplorer(fen: string, options: ScanOptions, lastRequestAt: number) {
  const delay = MIN_REQUEST_GAP_MS - (Date.now() - lastRequestAt);
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));

  let response: Response;
  try {
    response = await fetch(explorerUrl(fen, options), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new RetryableError("Could not reach Lichess Explorer. The scan can be resumed.", 20);
  }
  if (response.status === 429) {
    const header = Number(response.headers.get("Retry-After"));
    const wait = Number.isFinite(header) && header > 0 ? Math.ceil(header) : 60;
    throw new RetryableError("Lichess rate-limited the scan. Resume after the cooldown.", wait);
  }
  if (response.status >= 500) {
    throw new RetryableError(`Lichess Explorer returned HTTP ${response.status}. The scan can be resumed.`, 30);
  }
  if (!response.ok) throw new Error(`Lichess Explorer returned HTTP ${response.status}.`);
  return { data: validateExplorer(await response.json()), requestedAt: Date.now() };
}

function restoreCursor(value: unknown, rootFen: string): ScanCursor {
  if (
    isRecord(value) && value.version === 1 &&
    Array.isArray(value.frontier) && Array.isArray(value.visitedKeys)
  ) {
    const frontier = value.frontier.filter((item): item is FrontierNode =>
      isRecord(item) && typeof item.fen === "string" &&
      typeof item.ply === "number" && Number.isInteger(item.ply) && item.ply >= 0 &&
      Array.isArray(item.movesUci) && item.movesUci.every((move) => typeof move === "string")
    ).slice(0, MAX_FRONTIER);
    const visitedKeys = value.visitedKeys.filter((key): key is string => typeof key === "string").slice(-500);
    if (frontier.length === 0 && visitedKeys.length === 0) {
      return { version: 1, frontier: [{ fen: rootFen, movesUci: [], ply: 0 }], visitedKeys: [] };
    }
    return { version: 1, frontier, visitedKeys };
  }
  return { version: 1, frontier: [{ fen: rootFen, movesUci: [], ply: 0 }], visitedKeys: [] };
}

function toChildPosition(fen: string, uci: string): string | null {
  const parsed = parseFen(fen);
  if (parsed.isErr) return null;
  const created = RacingKings.fromSetup(parsed.value);
  if (created.isErr) return null;
  const move = parseUci(uci);
  if (!move || !("from" in move) || !created.value.isLegal(move)) return null;
  const next = created.value.clone();
  next.play(move);
  return next.outcome() ? null : makeFen(next.toSetup());
}

function chooseBranches<T extends { games: number }>(rows: T[], max: number): T[] {
  if (rows.length <= max) return rows;
  const ordered = [...rows].sort((a, b) => b.games - a.games);
  const commonCount = Math.ceil(max / 2);
  const rareCount = Math.floor(max / 2);
  const selected = ordered.slice(0, commonCount);
  if (rareCount > 0) selected.push(...ordered.slice(-rareCount));
  return selected;
}

function filterSignature(options: ScanOptions) {
  return [
    "racingKings",
    `rating=${options.rating}`,
    `speed=${options.speed}`,
    `since=${options.since || "all"}`,
    `until=${options.until || "all"}`,
  ].join("|");
}

async function handleScan(req: Request) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: "Worker environment is missing Supabase connection settings." }, 500);
  }

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Authentication is required." }, 401);
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userResult, error: userError } = await userClient.auth.getUser();
  if (userError || !userResult.user) return json({ error: "Your session is invalid or expired. Sign in again." }, 401);

  const payload = await req.json().catch(() => null);
  if (!isRecord(payload) || typeof payload.jobId !== "string" || payload.jobId.length > 80) {
    return json({ error: "A valid jobId is required." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: jobRow, error: lookupError } = await admin
    .from("analysis_jobs")
    .select("*")
    .eq("id", payload.jobId)
    .eq("user_id", userResult.user.id)
    .eq("job_type", "opening_scan")
    .maybeSingle();
  if (lookupError || !jobRow) return json({ error: "Opening scan job was not found for this account." }, 404);

  let options: ScanOptions;
  try {
    options = validateOptions(jobRow.request);
  } catch (reason) {
    return json({ error: reason instanceof Error ? reason.message : "Opening scan settings are invalid." }, 400);
  }

  const { data: claimedData, error: claimError } = await admin.rpc("claim_opening_scan_job", {
    p_job_id: payload.jobId,
    p_user_id: userResult.user.id,
    p_lease_seconds: 90,
  });
  if (claimError) return json({ error: "Could not claim this scan job: " + claimError.message }, 500);
  const job = (Array.isArray(claimedData) ? claimedData[0] : claimedData) as AnalysisJob | null;
  if (!job?.lease_token) {
    return json({ error: "This job is already being processed, completed, cancelled, or waiting for its retry window." }, 409);
  }

  const leaseToken = job.lease_token;
  let cursor = restoreCursor(job.scan_cursor, options.rootFen);
  const batchStartCursor = structuredClone(cursor) as ScanCursor;
  const processedBefore = Number(job.processed_positions) || 0;
  let processed = processedBefore;
  const resultCountBefore = Number(job.results_count) || 0;
  let resultCount = resultCountBefore;
  let lastRequestAt = 0;
  const startedAt = Date.now();
  let pendingFindings: Record<string, unknown>[] = [];

  try {
    const visited = new Set(cursor.visitedKeys);
    let currentNode: FrontierNode | null = null;
    const filterKey = filterSignature(options);
    const maxPositions = Math.min(500, Math.max(10, Number(job.max_positions) || options.maxPositions));

    while (
      cursor.frontier.length > 0 &&
      processed < maxPositions &&
      processed - processedBefore < BATCH_MAX_POSITIONS &&
      Date.now() - startedAt < BATCH_MAX_WALL_MS
    ) {
      currentNode = cursor.frontier.shift() ?? null;
      if (!currentNode) break;
      const key = positionKey(currentNode.fen);
      if (visited.has(key)) {
        currentNode = null;
        continue;
      }

      const response = await fetchExplorer(currentNode.fen, options, lastRequestAt);
      lastRequestAt = response.requestedAt;
      const stats = response.data;
      const totalGames = stats.white + stats.draws + stats.black;
      const candidates = stats.moves.map((move) => {
        const games = move.white + move.draws + move.black;
        return {
          move,
          games,
          frequency: totalGames > 0 ? games / totalGames : 0,
        };
      }).filter((candidate) =>
        candidate.games >= options.minGames &&
        candidate.frequency * 100 >= options.minFrequency
      ).sort((a, b) => b.games - a.games);

      const ratingBucket = options.rating === "all" ? -1 : options.rating;
      const speedGroup = options.speed;
      for (const candidate of candidates) {
        const whiteExpected = candidate.games > 0
          ? (candidate.move.white + candidate.move.draws / 2) / candidate.games
          : null;
        const blackExpected = candidate.games > 0
          ? (candidate.move.black + candidate.move.draws / 2) / candidate.games
          : null;
        pendingFindings.push({
          user_id: job.user_id,
          job_id: job.id,
          position_key: key,
          fen: currentNode.fen,
          line_uci: [...currentNode.movesUci, candidate.move.uci],
          move_uci: candidate.move.uci,
          rating_bucket: ratingBucket,
          speed_group: speedGroup,
          date_since: options.since || null,
          date_until: options.until || null,
          filter_signature: filterKey,
          games: candidate.games,
          white_wins: candidate.move.white,
          draws: candidate.move.draws,
          black_wins: candidate.move.black,
          frequency: Number(candidate.frequency.toFixed(5)),
          white_expected_score: whiteExpected === null ? null : Number(whiteExpected.toFixed(5)),
          black_expected_score: blackExpected === null ? null : Number(blackExpected.toFixed(5)),
          is_public: false,
        });
      }

      visited.add(key);
      processed += 1;
      if (currentNode.ply < options.maxPlies && candidates.length > 0) {
        const branches = chooseBranches(candidates, options.branchesPerPosition);
        const queuedKeys = new Set([
          ...visited,
          ...cursor.frontier.map((row) => positionKey(row.fen)),
        ]);
        for (const branch of branches) {
          const childFen = toChildPosition(currentNode.fen, branch.move.uci);
          if (!childFen) continue;
          const childKey = positionKey(childFen);
          if (queuedKeys.has(childKey)) continue;
          if (cursor.frontier.length >= MAX_FRONTIER) break;
          cursor.frontier.push({
            fen: childFen,
            movesUci: [...currentNode.movesUci, branch.move.uci],
            ply: currentNode.ply + 1,
          });
          queuedKeys.add(childKey);
        }
      }
    }

    if (pendingFindings.length > 0) {
      const { error: findingsError } = await admin
        .from("opening_findings")
        .upsert(pendingFindings, {
          onConflict: "user_id,job_id,position_key,move_uci,rating_bucket,speed_group,filter_signature",
        });
      if (findingsError) throw new Error("Could not save opening findings: " + findingsError.message);
      resultCount += pendingFindings.length;
    }

    cursor.visitedKeys = [...visited].slice(-500);
    const complete = cursor.frontier.length === 0 || processed >= maxPositions;
    const now = new Date().toISOString();
    const update = {
      status: complete ? "completed" : "queued",
      scan_cursor: cursor,
      processed_positions: processed,
      max_positions: maxPositions,
      results_count: resultCount,
      progress_percent: complete ? 100 : Math.min(99, Math.floor((processed / maxPositions) * 100)),
      lease_token: null,
      lease_until: null,
      error_message: complete && processed >= maxPositions && cursor.frontier.length > 0
        ? "The configured position budget was reached; this scan is complete."
        : null,
      completed_at: complete ? now : null,
      updated_at: now,
    };
    const { data: checkpoint, error: updateError } = await admin
      .from("analysis_jobs")
      .update(update)
      .eq("id", job.id)
      .eq("lease_token", leaseToken)
      .eq("status", "running")
      .select("id")
      .maybeSingle();
    if (updateError || !checkpoint) {
      throw new Error("Could not checkpoint the scan: " + (updateError?.message ?? "worker lease expired or was replaced"));
    }

    return json({
      jobId: job.id,
      status: update.status,
      processedPositions: processed,
      maximumPositions: maxPositions,
      resultsCount: resultCount,
      progressPercent: update.progress_percent,
      remainingFrontier: cursor.frontier.length,
      hasMore: !complete,
      batchSize: processed - processedBefore,
    });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Opening scan worker failed.";
    const retryable = reason instanceof RetryableError;
    // Roll back the in-memory batch cursor. If findings were already upserted,
    // the unique key makes replay idempotent; no scanned node is silently lost.
    cursor = batchStartCursor;
    processed = processedBefore;
    resultCount = resultCountBefore;
    pendingFindings = [];
    const retryAfter = retryable ? reason.retryAfterSeconds : null;
    const nextFailureCount = (Number(job.failure_count) || 0) + (retryable ? 0 : 1);
    const failed = !retryable && nextFailureCount >= 5;
    await admin.from("analysis_jobs").update({
      status: failed ? "failed" : "queued",
      scan_cursor: cursor,
      failure_count: nextFailureCount,
      lease_token: null,
      lease_until: null,
      available_at: retryAfter
        ? new Date(Date.now() + retryAfter * 1000).toISOString()
        : new Date().toISOString(),
      error_message: retryAfter
        ? `${message} Retry in about ${retryAfter} seconds.`
        : message.slice(0, 500),
      updated_at: new Date().toISOString(),
    }).eq("id", job.id).eq("lease_token", leaseToken).eq("status", "running");

    return json({
      jobId: job.id,
      status: failed ? "failed" : "queued",
      error: message,
      retryAfterSeconds: retryAfter,
      resumable: !failed,
    }, retryable ? 429 : 500);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST for opening scan jobs." }, 405);
  return await handleScan(req);
});
