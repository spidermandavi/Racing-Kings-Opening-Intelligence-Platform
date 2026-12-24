import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { downloadScanExport, uploadScanExport } from './scanExport';
import { RATING_GROUPS, SPEED_GROUPS } from './lichessExplorer';
import {
  validateOpeningScanOptions,
  type OpeningScanJob,
  type OpeningScanOptions,
  type ScanRatingBucket,
  type ScanSpeedGroup,
} from './openingScanProtocol';
import {
  cancelOpeningScanJob,
  createOpeningScanJob,
  getOpeningScanJob,
  invokeOpeningScanWorker,
  listOpeningFindings,
  listOpeningScanJobs,
  type OpeningFinding,
  OpeningScanWorkerError,
} from './supabaseData';

type Props = {
  userId: string | null;
  rootFen: string;
};

const INITIAL_FORM = {
  rating: 'all' as ScanRatingBucket,
  speed: 'all' as ScanSpeedGroup,
  since: '',
  until: '',
  maxPositions: 100,
  maxPlies: 8,
  minGames: 10,
  minFrequency: 0.25,
  branchesPerPosition: 6,
};

function formatScore(value: number | null): string {
  return value === null ? '—' : (value * 100).toFixed(1) + '%';
}

function formatLine(line: string[]): string {
  return line.length ? line.join(' ') : 'Starting position';
}

function JobProgress({ job }: { job: OpeningScanJob }) {
  return (
    <div className="scan-progress-wrap">
      <div className="scan-progress-labels">
        <span>{job.processed_positions.toLocaleString()} / {job.max_positions.toLocaleString()} positions</span>
        <strong>{job.progress_percent}%</strong>
      </div>
      <div className="scan-progress"><span style={{ width: job.progress_percent + '%' }} /></div>
      <small>{job.results_count.toLocaleString()} move findings · Created {new Date(job.created_at).toLocaleString()}</small>
    </div>
  );
}

export function OpeningDiscoveryPanel({ userId, rootFen }: Props) {
  const [exportGames, setExportGames] = useState(0);
  const [exportFrequency, setExportFrequency] = useState(0);
  const [expanded, setExpanded] = useState(true);
  const [form, setForm] = useState(INITIAL_FORM);
  const [jobs, setJobs] = useState<OpeningScanJob[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [findings, setFindings] = useState<OpeningFinding[]>([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selectedJob = useMemo(
    () => jobs.find((job) => job.id === selectedId) ?? null,
    [jobs, selectedId],
  );

  async function refreshJobs(preferId?: string) {
    if (!userId) return;
    const rows = await listOpeningScanJobs(userId);
    setJobs(rows);
    const target = preferId ?? selectedId ?? rows[0]?.id ?? null;
    if (target && rows.some((row) => row.id === target)) setSelectedId(target);
    else if (!target) setSelectedId(rows[0]?.id ?? null);
    return rows;
  }

  async function refreshFindings(jobId: string) {
    const rows = await listOpeningFindings(jobId);
    setFindings(rows);
  }

  useEffect(() => {
    if (!userId) {
      setJobs([]);
      setFindings([]);
      setSelectedId(null);
      return;
    }
    let active = true;
    setLoading(true);
    listOpeningScanJobs(userId)
      .then(async (rows) => {
        if (!active) return;
        setJobs(rows);
        const first = rows[0] ?? null;
        setSelectedId((current) => current && rows.some((row) => row.id === current) ? current : first?.id ?? null);
        if (first) {
          const recentFindings = await listOpeningFindings(first.id);
          if (active) setFindings(recentFindings);
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load opening scan jobs.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    if (!selectedId) {
      setFindings([]);
      return;
    }
    let active = true;
    listOpeningFindings(selectedId)
      .then((rows) => { if (active) setFindings(rows); })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load opening findings.');
      });
    return () => { active = false; };
  }, [selectedId]);

  function updateForm<K extends keyof typeof INITIAL_FORM>(key: K, value: (typeof INITIAL_FORM)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function runBatches(jobId: string) {
    if (!userId || running) return;
    setRunning(true);
    setError('');
    setNotice('');
    setSelectedId(jobId);
    try {
      // Work in short sessions. The durable cursor remains in Postgres between
      // sessions, so closing the tab never discards completed scan batches.
      let latest = await getOpeningScanJob(userId, jobId);
      setJobs((current) => current.map((job) => job.id === jobId ? latest : job));
      for (let batch = 0; batch < 5; batch += 1) {
        const response = await invokeOpeningScanWorker(jobId);
        latest = await getOpeningScanJob(userId, jobId);
        setJobs((current) => current.map((job) => job.id === jobId ? latest : job));
        await refreshFindings(jobId);
        try {
          await uploadScanExport(userId, latest);
        } catch (reason) {
          setError('Scan saved, but JSON upload failed: ' + (reason instanceof Error ? reason.message : String((reason as { message?: string })?.message ?? reason)));
        }
        if (!response.hasMore || response.status === 'completed') {
          setNotice('Scan completed: ' + response.processedPositions.toLocaleString() + ' positions examined and ' + response.resultsCount.toLocaleString() + ' move findings stored.');
          break;
        }
        if (batch === 4) {
          setNotice('Batch session complete. Your scan is safely checkpointed; choose Continue to resume.');
        }
      }
      await refreshJobs(jobId);
    } catch (reason) {
      const problem = reason instanceof Error ? reason.message : 'Opening scan could not continue.';
      if (reason instanceof OpeningScanWorkerError && reason.retryAfterSeconds) {
        setError(problem + ' You can resume after approximately ' + reason.retryAfterSeconds + ' seconds.');
      } else {
        setError(problem);
      }
      try {
        const latest = await getOpeningScanJob(userId, jobId);
        setJobs((current) => current.map((job) => job.id === jobId ? latest : job));
        await refreshFindings(jobId);
      } catch {
        // Keep the last confirmed UI state if refresh itself is unavailable.
      }
    } finally {
      setRunning(false);
    }
  }

  async function startScan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId || running) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const options: OpeningScanOptions = validateOpeningScanOptions({
        rootFen,
        ...form,
      });
      const job = await createOpeningScanJob(userId, options);
      setJobs((current) => [job, ...current.filter((row) => row.id !== job.id)].slice(0, 10));
      setSelectedId(job.id);
      setNotice('Opening scan queued. Starting the first bounded worker session…');
      setLoading(false);
      await runBatches(job.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create opening scan.');
      setLoading(false);
    }
  }

  async function cancelSelected() {
    if (!userId || !selectedJob || running || cancelling) return;
    setCancelling(true);
    setError('');
    try {
      await cancelOpeningScanJob(userId, selectedJob.id);
      await refreshJobs(selectedJob.id);
      setNotice('Opening scan cancelled. Previously completed findings are retained.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not cancel this scan.');
    } finally {
      setCancelling(false);
    }
  }

  const nowMs = Date.now();
  const leaseActive = Boolean(
    selectedJob?.status === 'running' &&
    selectedJob.lease_until &&
    Date.parse(selectedJob.lease_until) > nowMs
  );
  const retryDelayed = Boolean(
    selectedJob?.status === 'queued' &&
    selectedJob.available_at &&
    Date.parse(selectedJob.available_at) > nowMs
  );
  const canResume = Boolean(
    selectedJob &&
    (selectedJob.status === 'queued' || selectedJob.status === 'running') &&
    !leaseActive &&
    !retryDelayed
  );

  return (
    <section className="panel discovery-panel">
      <button className="saved-toggle" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
        <span>
          <strong>Opening Discovery</strong>
          <small>Find common and underexplored Racing Kings continuations from real games</small>
        </span>
        <b>{jobs.length}</b>
        <span>{expanded ? '−' : '+'}</span>
      </button>

      {expanded && (
        <div className="discovery-content">
          {!userId ? (
            <p className="discovery-muted">Sign in to create durable opening scans. Jobs and findings are stored privately in your account.</p>
          ) : (
            <>
              <div className="discovery-intro">
                <strong>Bounded, resumable research</strong>
                <p>Each worker call examines at most three positions and checkpoints its progress. A session runs up to five batches, then you can continue later—even after closing the page.</p>
              </div>

              <form className="discovery-form" onSubmit={(event) => void startScan(event)}>
                <div className="discovery-form-title"><strong>New scan</strong><span>Starting from the current board position</span></div>
                <label>Player rating
                  <select value={form.rating} onChange={(event) => updateForm('rating', event.target.value === 'all' ? 'all' : Number(event.target.value) as ScanRatingBucket)}>
                    <option value="all">All ratings</option>
                    {RATING_GROUPS.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}
                  </select>
                </label>
                <label>Time control
                  <select value={form.speed} onChange={(event) => updateForm('speed', event.target.value as ScanSpeedGroup)}>
                    <option value="all">All time controls</option>
                    {SPEED_GROUPS.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}
                  </select>
                </label>
                <label>From month
                  <input type="month" value={form.since} onChange={(event) => updateForm('since', event.target.value)} />
                </label>
                <label>To month
                  <input type="month" value={form.until} onChange={(event) => updateForm('until', event.target.value)} />
                </label>
                <label>Maximum positions
                  <input type="number" min="10" max="500" step="10" value={form.maxPositions} onChange={(event) => updateForm('maxPositions', Number(event.target.value))} />
                </label>
                <label>Maximum plies
                  <input type="number" min="1" max="16" value={form.maxPlies} onChange={(event) => updateForm('maxPlies', Number(event.target.value))} />
                </label>
                <label>Minimum games per move
                  <input type="number" min="1" max="100000" value={form.minGames} onChange={(event) => updateForm('minGames', Number(event.target.value))} />
                </label>
                <label>Minimum move frequency (%)
                  <input type="number" min="0" max="100" step="0.05" value={form.minFrequency} onChange={(event) => updateForm('minFrequency', Number(event.target.value))} />
                </label>
                <label>Branches per position
                  <input type="number" min="1" max="8" value={form.branchesPerPosition} onChange={(event) => updateForm('branchesPerPosition', Number(event.target.value))} />
                </label>
                <div className="discovery-budget-note">Hard limits: 500 positions, 16 plies, 8 branches per position. The scanner balances frequent moves with rare-but-played alternatives.</div>
                <button className="button primary" type="submit" disabled={loading || running}>{loading || running ? 'Working…' : 'Start opening scan'}</button>
              </form>

              <div className="discovery-jobs">
                <div className="subheading-row"><h3>Recent scans</h3><span>{jobs.length} saved jobs</span></div>
                {loading && jobs.length === 0 && <p className="discovery-muted">Loading scan jobs…</p>}
                {!loading && jobs.length === 0 && <p className="discovery-muted">No opening scans yet. Start one above.</p>}
                {jobs.map((job) => (
                  <button className={selectedId === job.id ? 'discovery-job selected' : 'discovery-job'} key={job.id} onClick={() => setSelectedId(job.id)}>
                    <span className={'discovery-job-status ' + job.status}>{job.status}</span>
                    <span className="discovery-job-main">
                      <strong>{job.request.rating === 'all' ? 'All ratings' : 'Rating ' + job.request.rating} · {job.request.speed === 'all' ? 'All speeds' : job.request.speed}</strong>
                      <small>{job.processed_positions.toLocaleString()} / {job.max_positions.toLocaleString()} positions · {job.results_count.toLocaleString()} findings</small>
                    </span>
                    <span className="discovery-job-progress">{job.progress_percent}%</span>
                  </button>
                ))}
              </div>

              {selectedJob && (
                <div className="discovery-selected">
                  <div className="discovery-selected-head">
                    <div><strong>Selected scan</strong><small>{selectedJob.id}</small></div>
                    <span className={'discovery-job-status ' + selectedJob.status}>{selectedJob.status}</span>
                  </div>
                  <JobProgress job={selectedJob} />
                  <div className="discovery-controls">
                    <label>Export minimum games <input type="number" min="0" value={exportGames} onChange={(e) => setExportGames(Math.max(0, Number(e.target.value)))} /></label>
                    <label>Export minimum frequency (%) <input type="number" min="0" max="100" step="0.05" value={exportFrequency} onChange={(e) => setExportFrequency(Math.min(100, Math.max(0, Number(e.target.value))))} /></label>
                    <button className="button secondary" disabled={running} onClick={() => {
                      void downloadScanExport(selectedJob, { minGames: exportGames, minFrequency: exportFrequency })
                        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'JSON export failed.'));
                    }}>Download filtered JSON</button>
                  </div>
                  {selectedJob.error_message && <p className="discovery-muted">{selectedJob.error_message}</p>}
                  {leaseActive && selectedJob.lease_until && <p className="discovery-muted">A worker still owns this batch lease until {new Date(selectedJob.lease_until).toLocaleTimeString()}. Refresh after that time to resume safely.</p>}
                  {retryDelayed && selectedJob.available_at && <p className="discovery-muted">Lichess retry cooldown. Resume after {new Date(selectedJob.available_at).toLocaleTimeString()}.</p>}
                  <div className="discovery-controls">
                    {canResume && <button className="button primary" disabled={running} onClick={() => void runBatches(selectedJob.id)}>{running ? 'Scanning…' : selectedJob.processed_positions ? 'Continue scan' : 'Run scan'}</button>}
                    {(selectedJob.status === 'queued' || selectedJob.status === 'running') && <button className="button secondary" disabled={running || cancelling} onClick={() => void cancelSelected()}>{cancelling ? 'Cancelling…' : 'Cancel job'}</button>}
                    <button className="text-button" disabled={loading || running} onClick={() => void refreshJobs(selectedJob.id)}>Refresh status</button>
                  </div>
                  {findings.length > 0 && (
                    <div className="discovery-findings">
                      <div className="subheading-row"><h3>Discovered moves</h3><span>Top {findings.length} by games</span></div>
                      <div className="discovery-findings-table-wrap">
                        <table className="discovery-findings-table">
                          <thead><tr><th>Move path</th><th>Move</th><th>Games</th><th>Frequency</th><th>White score</th></tr></thead>
                          <tbody>
                            {findings.map((row) => (
                              <tr key={row.id}>
                                <td><code>{formatLine(row.line_uci.slice(0, -1))}</code></td>
                                <td><strong>{row.move_uci}</strong></td>
                                <td>{row.games.toLocaleString()}</td>
                                <td>{row.frequency === null ? '—' : (row.frequency * 100).toFixed(2) + '%'}</td>
                                <td>{formatScore(row.white_expected_score)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {error && <p className="auth-message error-message" role="alert">{error}</p>}
          {notice && <p className="auth-message success-message" role="status">{notice}</p>}
        </div>
      )}
    </section>
  );
}
