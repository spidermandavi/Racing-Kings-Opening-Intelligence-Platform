-- Phase 4: durable, bounded Racing Kings opening scans.
-- Jobs are queue rows in Postgres. A short-lived Edge Function worker claims
-- one row through an atomic lease, scans a fixed batch, saves a cursor and exits.

alter table public.analysis_jobs
  add column if not exists scan_cursor jsonb not null
    default '{"version":1,"frontier":[],"visitedKeys":[]}'::jsonb,
  add column if not exists lease_token uuid,
  add column if not exists lease_until timestamptz,
  add column if not exists processed_positions integer not null default 0,
  add column if not exists max_positions integer not null default 100,
  add column if not exists failure_count integer not null default 0,
  add column if not exists available_at timestamptz not null default now();

alter table public.opening_findings
  add column if not exists job_id uuid references public.analysis_jobs (id) on delete set null,
  add column if not exists line_uci text[] not null default '{}';

alter table public.opening_findings
  drop constraint if exists opening_findings_owner_key,
  add constraint opening_findings_owner_job_key unique
    (user_id, job_id, position_key, move_uci, rating_bucket, speed_group, filter_signature);

create index if not exists opening_findings_job_idx
  on public.opening_findings (job_id, games desc)
  where job_id is not null;

-- Findings are written only by trusted ingestion workers. Browser users may read
-- their own rows but cannot invent or edit the statistics used by discovery.
revoke insert, update, delete on public.opening_findings from authenticated;
grant select on public.opening_findings to authenticated;

alter table public.analysis_jobs
  drop constraint if exists analysis_jobs_processed_positions_check,
  add constraint analysis_jobs_processed_positions_check check (processed_positions >= 0),
  drop constraint if exists analysis_jobs_max_positions_check,
  add constraint analysis_jobs_max_positions_check check (max_positions between 10 and 500),
  drop constraint if exists analysis_jobs_failure_count_check,
  add constraint analysis_jobs_failure_count_check check (failure_count between 0 and 100);

create index if not exists analysis_jobs_scan_queue_idx
  on public.analysis_jobs (status, created_at)
  where job_type = 'opening_scan';

create index if not exists analysis_jobs_scan_lease_idx
  on public.analysis_jobs (lease_until)
  where job_type = 'opening_scan' and status = 'running';

-- SECURITY INVOKER is deliberate. Only service_role can execute this function,
-- and service_role bypasses RLS. No client role can claim or take over a job.
create or replace function public.claim_opening_scan_job(
  p_job_id uuid,
  p_user_id uuid,
  p_lease_seconds integer default 45
)
returns setof public.analysis_jobs
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return query
  update public.analysis_jobs as job
  set
    status = 'running',
    lease_token = pg_catalog.gen_random_uuid(),
    lease_until = pg_catalog.now()
      + pg_catalog.make_interval(secs => case
          when p_lease_seconds is null then 90
          when p_lease_seconds < 15 then 15
          when p_lease_seconds > 120 then 120
          else p_lease_seconds
        end),
    started_at = case when job.started_at is null then pg_catalog.now() else job.started_at end,
    error_message = null,
    updated_at = pg_catalog.now()
  where job.id = p_job_id
    and job.user_id = p_user_id
    and job.job_type = 'opening_scan'
    and (
      (job.status = 'queued' and job.available_at <= pg_catalog.now())
      or
      (job.status = 'running' and (job.lease_until is null or job.lease_until < pg_catalog.now()))
    )
  returning job.*;
end;
$$;

revoke all on function public.claim_opening_scan_job(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.claim_opening_scan_job(uuid, uuid, integer)
  to service_role;

comment on column public.analysis_jobs.scan_cursor is
  'Versioned BFS cursor for resumable opening scans. Updated after every bounded worker batch.';
comment on column public.analysis_jobs.lease_token is
  'Worker lease token; only the trusted Edge Function uses it to write checkpoints.';
comment on column public.analysis_jobs.lease_until is
  'A crashed or timed-out worker becomes resumable after this timestamp.';
comment on function public.claim_opening_scan_job(uuid, uuid, integer) is
  'Atomic owner-checked job lease. Execution is granted only to service_role.';
