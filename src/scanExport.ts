import { supabase } from './supabaseClient';
import type { OpeningScanJob } from './openingScanProtocol';
import type { OpeningFinding } from './supabaseData';

export type ExportFilter = { minGames: number; minFrequency: number };
export const DEFAULT_EXPORT_FILTER: ExportFilter = { minGames: 0, minFrequency: 0 };

export function filterFindings(rows: OpeningFinding[], filter: ExportFilter): OpeningFinding[] {
  return rows.filter(row => row.games >= filter.minGames &&
    (filter.minFrequency === 0 || (row.frequency !== null && row.frequency * 100 >= filter.minFrequency)));
}

export async function buildScanExport(job: OpeningScanJob, filter: ExportFilter = DEFAULT_EXPORT_FILTER) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const rows: OpeningFinding[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('opening_findings')
      .select('id,job_id,position_key,fen,line_uci,move_uci,rating_bucket,speed_group,games,white_wins,draws,black_wins,frequency,white_expected_score,black_expected_score,created_at')
      .eq('job_id', job.id).order('id', { ascending: true }).range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as OpeningFinding[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  const findings = filterFindings(rows, filter);
  return {
    schema: 'racing-kings-opening-scan', schemaVersion: 1,
    exportedAt: new Date().toISOString(), source: 'lichess-opening-explorer',
    variant: 'racingKings', job: {
      id: job.id, status: job.status, request: job.request,
      processedPositions: job.processed_positions, maxPositions: job.max_positions,
      resultsCount: job.results_count, createdAt: job.created_at,
      completedAt: job.completed_at,
    },
    filter, findingCount: findings.length, findings,
  };
}

export async function uploadScanExport(userId: string, job: OpeningScanJob): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const payload = await buildScanExport(job);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const { error } = await supabase.storage.from('opening-scan-exports')
    .upload(userId + '/' + job.id + '.json', blob, { upsert: true, contentType: 'application/json' });
  if (error) throw error;
}

export async function downloadScanExport(job: OpeningScanJob, filter: ExportFilter): Promise<void> {
  const payload = await buildScanExport(job, filter);
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'racing-kings-scan-' + job.id + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
