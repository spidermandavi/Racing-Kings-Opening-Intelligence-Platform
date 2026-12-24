import type { EngineAnalysis } from './engineProtocol';
import { positionCacheKey } from './engineProtocol';
import { supabase } from './supabaseClient';
import type { OpeningScanOptions, OpeningScanJob } from './openingScanProtocol';

export type CloudSavedPosition = {
  id: string;
  name: string;
  fen: string;
  moves_uci: string[];
  created_at: string;
};

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured for this deployment.');
  return supabase;
}

export async function listCloudSavedPositions(userId: string): Promise<CloudSavedPosition[]> {
  const { data, error } = await requireClient()
    .from('saved_positions')
    .select('id,name,fen,moves_uci,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as CloudSavedPosition[];
}

export async function upsertCloudSavedPosition(
  userId: string,
  row: { name: string; fen: string; moves: string[] },
): Promise<CloudSavedPosition> {
  const { data, error } = await requireClient()
    .from('saved_positions')
    .upsert({
      user_id: userId,
      name: row.name.slice(0, 120),
      fen: row.fen,
      position_key: positionCacheKey(row.fen),
      moves_uci: row.moves,
      source: 'manual',
    }, { onConflict: 'user_id,position_key' })
    .select('id,name,fen,moves_uci,created_at')
    .single();
  if (error) throw error;
  return data as CloudSavedPosition;
}

export async function deleteCloudSavedPosition(userId: string, id: string): Promise<void> {
  const { error } = await requireClient()
    .from('saved_positions')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}


export async function saveCloudEngineAnalysis(
  userId: string,
  analysis: EngineAnalysis,
  isPublic: boolean,
): Promise<void> {
  const best = analysis.lines[0];
  if (!best) throw new Error('There is no principal variation to save.');
  const settingsKey = [
    analysis.settings.timeMs,
    analysis.settings.maxDepth,
    analysis.settings.multiPv,
    analysis.settings.threads,
    analysis.settings.hashMb,
  ].join('-');

  const { error } = await requireClient()
    .from('engine_analyses')
    .upsert({
      user_id: userId,
      position_key: analysis.positionKey,
      fen: analysis.positionFen,
      side_to_move: analysis.positionFen.trim().split(/\s+/)[1],
      engine_name: analysis.engineName,
      engine_version: analysis.engineVersion,
      settings: analysis.settings,
      settings_key: settingsKey,
      score_type: best.score.kind,
      score_white: best.score.whiteValue,
      best_move_uci: analysis.bestMove,
      principal_variations: analysis.lines,
      depth: best.depth,
      nodes: best.nodes ?? null,
      time_ms: best.timeMs ?? null,
      is_public: isPublic,
    }, { onConflict: 'user_id,position_key,engine_version,settings_key' });
  if (error) throw error;
}


export type CloudRepertoire = {
  id: string;
  title: string;
  description: string | null;
  is_public: boolean;
  created_at: string;
  updated_at: string;
};

export type CloudRepertoireLine = {
  id: string;
  fen: string;
  label: string | null;
  created_at: string;
};

export async function listCloudRepertoires(userId: string): Promise<CloudRepertoire[]> {
  const { data, error } = await requireClient()
    .from('repertoires')
    .select('id,title,description,is_public,created_at,updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as CloudRepertoire[];
}

export async function createCloudRepertoire(
  userId: string,
  title: string,
  description: string,
  isPublic: boolean,
): Promise<CloudRepertoire> {
  const { data, error } = await requireClient()
    .from('repertoires')
    .insert({
      user_id: userId,
      title: title.trim().slice(0, 100),
      description: description.trim().slice(0, 1000) || null,
      is_public: isPublic,
    })
    .select('id,title,description,is_public,created_at,updated_at')
    .single();
  if (error) throw error;
  return data as CloudRepertoire;
}

export async function deleteCloudRepertoire(userId: string, id: string): Promise<void> {
  const { error } = await requireClient()
    .from('repertoires')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function listCloudRepertoireLines(repertoireId: string): Promise<CloudRepertoireLine[]> {
  const { data, error } = await requireClient()
    .from('repertoire_lines')
    .select('id,fen,label,created_at')
    .eq('repertoire_id', repertoireId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as CloudRepertoireLine[];
}

export async function addPositionToCloudRepertoire(
  repertoireId: string,
  fen: string,
  moves: string[],
  label: string,
): Promise<void> {
  const { error } = await requireClient()
    .from('repertoire_lines')
    .upsert({
      repertoire_id: repertoireId,
      position_key: positionCacheKey(fen),
      fen,
      moves_uci: moves,
      label: label.trim().slice(0, 120) || null,
    }, { onConflict: 'repertoire_id,position_key', ignoreDuplicates: true });
  if (error) throw error;
}

export async function createCloudAnalysisJob(
  userId: string,
  jobType: 'position_analysis' | 'opening_scan' | 'pgn_import',
  request: Record<string, unknown>,
): Promise<string> {
  const { data, error } = await requireClient()
    .from('analysis_jobs')
    .insert({ user_id: userId, job_type: jobType, request })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}


export type OpeningFinding = {
  id: string;
  job_id: string;
  position_key: string;
  fen: string;
  line_uci: string[];
  move_uci: string;
  rating_bucket: number;
  speed_group: string;
  games: number;
  white_wins: number;
  draws: number;
  black_wins: number;
  frequency: number | null;
  white_expected_score: number | null;
  black_expected_score: number | null;
  created_at: string;
};

export type OpeningScanBatchResult = {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  processedPositions: number;
  maximumPositions: number;
  resultsCount: number;
  progressPercent: number;
  remainingFrontier: number;
  hasMore: boolean;
  batchSize: number;
  error?: string;
  retryAfterSeconds?: number;
};

export class OpeningScanWorkerError extends Error {
  retryAfterSeconds?: number;
  statusCode?: number;
}

export async function createOpeningScanJob(
  userId: string,
  options: OpeningScanOptions,
): Promise<OpeningScanJob> {
  const { data, error } = await requireClient()
    .from('analysis_jobs')
    .insert({
      user_id: userId,
      job_type: 'opening_scan',
      request: options,
      scan_cursor: {
        version: 1,
        frontier: [{ fen: options.rootFen, movesUci: [], ply: 0 }],
        visitedKeys: [],
      },
      progress_percent: 0,
      processed_positions: 0,
      max_positions: options.maxPositions,
      results_count: 0,
      failure_count: 0,
      available_at: new Date().toISOString(),
    })
    .select('id,status,progress_percent,processed_positions,results_count,max_positions,request,error_message,created_at,started_at,completed_at,lease_until,available_at')
    .single();
  if (error) throw error;
  return data as OpeningScanJob;
}

const OPENING_SCAN_JOB_FIELDS =
  'id,status,progress_percent,processed_positions,results_count,max_positions,request,error_message,created_at,started_at,completed_at';

export async function getOpeningScanJob(userId: string, jobId: string): Promise<OpeningScanJob> {
  const { data, error } = await requireClient()
    .from('analysis_jobs')
    .select(OPENING_SCAN_JOB_FIELDS)
    .eq('id', jobId)
    .eq('user_id', userId)
    .eq('job_type', 'opening_scan')
    .single();
  if (error) throw error;
  return data as OpeningScanJob;
}

export async function listOpeningScanJobs(userId: string): Promise<OpeningScanJob[]> {
  const { data, error } = await requireClient()
    .from('analysis_jobs')
    .select(OPENING_SCAN_JOB_FIELDS)
    .eq('user_id', userId)
    .eq('job_type', 'opening_scan')
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  return (data ?? []) as OpeningScanJob[];
}

export async function cancelOpeningScanJob(userId: string, jobId: string): Promise<void> {
  const { error } = await requireClient()
    .from('analysis_jobs')
    .update({
      status: 'cancelled',
      lease_token: null,
      lease_until: null,
      error_message: 'Cancelled by the user.',
      completed_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .eq('user_id', userId)
    .eq('job_type', 'opening_scan')
    .in('status', ['queued', 'running']);
  if (error) throw error;
}

export async function listOpeningFindings(jobId: string): Promise<OpeningFinding[]> {
  const { data, error } = await requireClient()
    .from('opening_findings')
    .select('id,job_id,position_key,fen,line_uci,move_uci,rating_bucket,speed_group,games,white_wins,draws,black_wins,frequency,white_expected_score,black_expected_score,created_at')
    .eq('job_id', jobId)
    .order('games', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as OpeningFinding[];
}

export async function invokeOpeningScanWorker(jobId: string): Promise<OpeningScanBatchResult> {
  const client = requireClient();
  const { data, error } = await client.functions.invoke('opening-scan-worker', {
    body: { jobId },
  });
  if (error) {
    let message = error.message || 'Opening scan worker could not run.';
    let retryAfterSeconds: number | undefined;
    let statusCode: number | undefined;
    const context = (error as unknown as { context?: unknown }).context;
    if (context instanceof Response) {
      statusCode = context.status;
      try {
        const payload: unknown = await context.clone().json();
        if (typeof payload === 'object' && payload !== null) {
          const body = payload as Record<string, unknown>;
          if (typeof body.error === 'string') message = body.error;
          if (typeof body.retryAfterSeconds === 'number') retryAfterSeconds = body.retryAfterSeconds;
        }
      } catch {
        // Preserve the SDK message when the response is not JSON.
      }
    }
    const result = new OpeningScanWorkerError(message);
    result.retryAfterSeconds = retryAfterSeconds;
    result.statusCode = statusCode;
    throw result;
  }
  if (typeof data !== 'object' || data === null || typeof data.jobId !== 'string') {
    throw new OpeningScanWorkerError('The opening scan worker returned an invalid response.');
  }
  return data as OpeningScanBatchResult;
}
