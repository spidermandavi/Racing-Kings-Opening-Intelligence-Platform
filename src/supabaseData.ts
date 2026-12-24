import type { EngineAnalysis } from './engineProtocol';
import { positionCacheKey } from './engineProtocol';
import type { ExplorerFilters, ExplorerResponse } from './lichessExplorer';
import { supabase } from './supabaseClient';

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

export async function cacheExplorerSnapshot(
  fen: string,
  filters: ExplorerFilters,
  response: ExplorerResponse,
): Promise<void> {
  const normalized = {
    ratings: [...filters.ratings].sort((a, b) => a - b),
    speeds: [...filters.speeds].sort(),
    since: filters.since || null,
    until: filters.until || null,
  };
  const filterKey = JSON.stringify(normalized);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000);

  const { error } = await requireClient()
    .from('position_snapshots')
    .upsert({
      position_key: positionCacheKey(fen),
      filter_key: filterKey,
      filters: normalized,
      explorer_payload: response,
      fetched_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
    }, { onConflict: 'position_key,filter_key', ignoreDuplicates: true });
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
    .insert({
      repertoire_id: repertoireId,
      position_key: positionCacheKey(fen),
      fen,
      moves_uci: moves,
      label: label.trim().slice(0, 120) || null,
    });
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
