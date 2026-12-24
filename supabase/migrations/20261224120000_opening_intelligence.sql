-- Racing Kings Opening Intelligence Platform: Phase 3
-- Public research is readable by everyone; personal data is always owner-scoped.
-- No service-role key is used by the browser client.

create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public;
grant execute on function public.set_updated_at() to authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text unique,
  display_name text not null default 'Racing Kings player',
  public_profile boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_handle_length check (handle is null or char_length(handle) between 3 and 24),
  constraint profiles_handle_format check (handle is null or handle ~ '^[A-Za-z0-9_]+$'),
  constraint profiles_display_name_length check (char_length(display_name) between 1 and 60)
);

create table if not exists public.saved_positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null default 'Saved position',
  fen text not null,
  position_key text not null,
  moves_uci text[] not null default '{}',
  source text not null default 'manual',
  filter_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint saved_positions_name_length check (char_length(name) between 1 and 120),
  constraint saved_positions_source check (source in ('manual', 'lichess', 'engine', 'import')),
  constraint saved_positions_user_position_unique unique (user_id, position_key)
);

create table if not exists public.research_positions (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  position_key text not null,
  fen text not null,
  variant text not null default 'racingKings',
  label text,
  notes text,
  metadata jsonb not null default '{}'::jsonb,
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint research_positions_variant check (variant = 'racingKings'),
  constraint research_positions_owner_position_unique unique (created_by, position_key)
);

-- The Lichess Explorer payload is public source data. Cache rows are immutable from
-- the browser: authenticated clients may add a missing snapshot, never overwrite it.
create table if not exists public.position_snapshots (
  id uuid primary key default gen_random_uuid(),
  position_key text not null,
  filter_key text not null,
  filters jsonb not null default '{}'::jsonb,
  explorer_payload jsonb not null,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint position_snapshots_unique unique (position_key, filter_key)
);

create table if not exists public.engine_analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  position_key text not null,
  fen text not null,
  side_to_move text not null,
  engine_name text not null,
  engine_version text not null,
  settings jsonb not null,
  settings_key text not null,
  score_type text not null,
  score_white integer not null,
  best_move_uci text,
  principal_variations jsonb not null,
  depth integer not null default 0,
  nodes bigint,
  time_ms integer,
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint engine_analyses_side check (side_to_move in ('w', 'b')),
  constraint engine_analyses_score_type check (score_type in ('cp', 'mate')),
  constraint engine_analyses_depth check (depth >= 0),
  constraint engine_analyses_nodes check (nodes is null or nodes >= 0),
  constraint engine_analyses_time check (time_ms is null or time_ms >= 0),
  constraint engine_analyses_owner_cache_unique unique (user_id, position_key, engine_version, settings_key)
);

create table if not exists public.opening_findings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  position_key text not null,
  fen text not null,
  move_uci text not null,
  rating_bucket integer not null,
  speed_group text not null,
  date_since text,
  date_until text,
  filter_signature text not null,
  games bigint not null default 0,
  white_wins bigint not null default 0,
  draws bigint not null default 0,
  black_wins bigint not null default 0,
  frequency numeric(8,5),
  white_expected_score numeric(8,5),
  black_expected_score numeric(8,5),
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint opening_findings_games_nonnegative check (games >= 0),
  constraint opening_findings_results_nonnegative check (white_wins >= 0 and draws >= 0 and black_wins >= 0),
  constraint opening_findings_owner_key unique (user_id, position_key, move_uci, rating_bucket, speed_group, filter_signature)
);

create table if not exists public.repertoires (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null,
  description text,
  color text,
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint repertoires_title_length check (char_length(title) between 1 and 100)
);

create table if not exists public.repertoire_lines (
  id uuid primary key default gen_random_uuid(),
  repertoire_id uuid not null references public.repertoires (id) on delete cascade,
  position_key text not null,
  fen text not null,
  moves_uci text[] not null default '{}',
  label text,
  notes text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  job_type text not null default 'position_analysis',
  status text not null default 'queued',
  request jsonb not null default '{}'::jsonb,
  progress_percent integer not null default 0,
  results_count integer not null default 0,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint analysis_jobs_type check (job_type in ('position_analysis', 'opening_scan', 'pgn_import')),
  constraint analysis_jobs_status check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  constraint analysis_jobs_progress check (progress_percent between 0 and 100),
  constraint analysis_jobs_results check (results_count >= 0)
);

create index if not exists saved_positions_user_created_idx on public.saved_positions (user_id, created_at desc);
create index if not exists research_positions_public_idx on public.research_positions (is_public, created_at desc);
create index if not exists position_snapshots_expiry_idx on public.position_snapshots (expires_at);
create index if not exists engine_analyses_public_idx on public.engine_analyses (is_public, created_at desc);
create index if not exists engine_analyses_position_idx on public.engine_analyses (position_key, engine_version);
create index if not exists opening_findings_public_idx on public.opening_findings (is_public, position_key);
create index if not exists repertoires_user_idx on public.repertoires (user_id, updated_at desc);
create index if not exists repertoire_lines_parent_idx on public.repertoire_lines (repertoire_id, sort_order);
create index if not exists analysis_jobs_user_idx on public.analysis_jobs (user_id, created_at desc);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

drop trigger if exists saved_positions_set_updated_at on public.saved_positions;
create trigger saved_positions_set_updated_at before update on public.saved_positions
for each row execute function public.set_updated_at();

drop trigger if exists research_positions_set_updated_at on public.research_positions;
create trigger research_positions_set_updated_at before update on public.research_positions
for each row execute function public.set_updated_at();

drop trigger if exists engine_analyses_set_updated_at on public.engine_analyses;
create trigger engine_analyses_set_updated_at before update on public.engine_analyses
for each row execute function public.set_updated_at();

drop trigger if exists opening_findings_set_updated_at on public.opening_findings;
create trigger opening_findings_set_updated_at before update on public.opening_findings
for each row execute function public.set_updated_at();

drop trigger if exists repertoires_set_updated_at on public.repertoires;
create trigger repertoires_set_updated_at before update on public.repertoires
for each row execute function public.set_updated_at();

drop trigger if exists repertoire_lines_set_updated_at on public.repertoire_lines;
create trigger repertoire_lines_set_updated_at before update on public.repertoire_lines
for each row execute function public.set_updated_at();

drop trigger if exists analysis_jobs_set_updated_at on public.analysis_jobs;
create trigger analysis_jobs_set_updated_at before update on public.analysis_jobs
for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.saved_positions enable row level security;
alter table public.research_positions enable row level security;
alter table public.position_snapshots enable row level security;
alter table public.engine_analyses enable row level security;
alter table public.opening_findings enable row level security;
alter table public.repertoires enable row level security;
alter table public.repertoire_lines enable row level security;
alter table public.analysis_jobs enable row level security;

-- Remove any old permissive grants before granting the least required privileges.
revoke all on public.profiles, public.saved_positions, public.research_positions,
  public.position_snapshots, public.engine_analyses, public.opening_findings,
  public.repertoires, public.repertoire_lines, public.analysis_jobs from anon, authenticated;

grant select (id, handle, display_name, public_profile, created_at, updated_at)
  on public.profiles to anon;
grant select, insert, update, delete on public.profiles to authenticated;

grant select, insert, update, delete on public.saved_positions to authenticated;

grant select (id, position_key, fen, variant, label, notes, metadata, is_public, created_at, updated_at)
  on public.research_positions to anon;
grant select, insert, update, delete on public.research_positions to authenticated;

grant select (id, position_key, filter_key, filters, explorer_payload, fetched_at, expires_at)
  on public.position_snapshots to anon;
grant select on public.position_snapshots to authenticated;
grant insert on public.position_snapshots to authenticated;

grant select (id, position_key, fen, side_to_move, engine_name, engine_version, settings,
  settings_key, score_type, score_white, best_move_uci, principal_variations,
  depth, nodes, time_ms, is_public, created_at, updated_at)
  on public.engine_analyses to anon;
grant select, insert, update, delete on public.engine_analyses to authenticated;

grant select (id, position_key, fen, move_uci, rating_bucket, speed_group, date_since,
  date_until, filter_signature, games, white_wins, draws, black_wins, frequency,
  white_expected_score, black_expected_score, is_public, created_at, updated_at)
  on public.opening_findings to anon;
grant select, insert, update, delete on public.opening_findings to authenticated;

grant select (id, title, description, color, is_public, created_at, updated_at)
  on public.repertoires to anon;
grant select, insert, update, delete on public.repertoires to authenticated;

grant select on public.repertoire_lines to anon, authenticated;
grant insert, update, delete on public.repertoire_lines to authenticated;

grant select, insert, update, delete on public.analysis_jobs to authenticated;

-- Profiles: private by default. Only explicitly public profiles are visible to visitors.
drop policy if exists profiles_public_read on public.profiles;
create policy profiles_public_read on public.profiles
for select to anon using (public_profile = true);
drop policy if exists profiles_owner_read on public.profiles;
create policy profiles_owner_read on public.profiles
for select to authenticated using (id = (select auth.uid()) or public_profile = true);
drop policy if exists profiles_owner_insert on public.profiles;
create policy profiles_owner_insert on public.profiles
for insert to authenticated with check (id = (select auth.uid()));
drop policy if exists profiles_owner_update on public.profiles;
create policy profiles_owner_update on public.profiles
for update to authenticated using (id = (select auth.uid()))
with check (id = (select auth.uid()));
drop policy if exists profiles_owner_delete on public.profiles;
create policy profiles_owner_delete on public.profiles
for delete to authenticated using (id = (select auth.uid()));

-- Personal saved positions.
drop policy if exists saved_positions_owner_select on public.saved_positions;
create policy saved_positions_owner_select on public.saved_positions
for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists saved_positions_owner_insert on public.saved_positions;
create policy saved_positions_owner_insert on public.saved_positions
for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists saved_positions_owner_update on public.saved_positions;
create policy saved_positions_owner_update on public.saved_positions
for update to authenticated using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
drop policy if exists saved_positions_owner_delete on public.saved_positions;
create policy saved_positions_owner_delete on public.saved_positions
for delete to authenticated using (user_id = (select auth.uid()));

-- Research positions can be shared explicitly by their owner.
drop policy if exists research_positions_public_select on public.research_positions;
create policy research_positions_public_select on public.research_positions
for select to anon using (is_public = true);
drop policy if exists research_positions_user_select on public.research_positions;
create policy research_positions_user_select on public.research_positions
for select to authenticated using (is_public = true or created_by = (select auth.uid()));
drop policy if exists research_positions_owner_insert on public.research_positions;
create policy research_positions_owner_insert on public.research_positions
for insert to authenticated with check (created_by = (select auth.uid()));
drop policy if exists research_positions_owner_update on public.research_positions;
create policy research_positions_owner_update on public.research_positions
for update to authenticated using (created_by = (select auth.uid()))
with check (created_by = (select auth.uid()));
drop policy if exists research_positions_owner_delete on public.research_positions;
create policy research_positions_owner_delete on public.research_positions
for delete to authenticated using (created_by = (select auth.uid()));

-- Lichess Explorer snapshots are public data; browser users may only add a missing cache row.
drop policy if exists position_snapshots_public_select on public.position_snapshots;
create policy position_snapshots_public_select on public.position_snapshots
for select to anon, authenticated using (true);
drop policy if exists position_snapshots_authenticated_insert on public.position_snapshots;
create policy position_snapshots_authenticated_insert on public.position_snapshots
for insert to authenticated with check (true);

-- Engine analyses are private unless the owner explicitly shares them.
drop policy if exists engine_analyses_public_select on public.engine_analyses;
create policy engine_analyses_public_select on public.engine_analyses
for select to anon using (is_public = true);
drop policy if exists engine_analyses_user_select on public.engine_analyses;
create policy engine_analyses_user_select on public.engine_analyses
for select to authenticated using (is_public = true or user_id = (select auth.uid()));
drop policy if exists engine_analyses_owner_insert on public.engine_analyses;
create policy engine_analyses_owner_insert on public.engine_analyses
for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists engine_analyses_owner_update on public.engine_analyses;
create policy engine_analyses_owner_update on public.engine_analyses
for update to authenticated using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
drop policy if exists engine_analyses_owner_delete on public.engine_analyses;
create policy engine_analyses_owner_delete on public.engine_analyses
for delete to authenticated using (user_id = (select auth.uid()));

-- Shared opening findings; each user controls their own visibility and records.
drop policy if exists opening_findings_public_select on public.opening_findings;
create policy opening_findings_public_select on public.opening_findings
for select to anon using (is_public = true);
drop policy if exists opening_findings_user_select on public.opening_findings;
create policy opening_findings_user_select on public.opening_findings
for select to authenticated using (is_public = true or user_id = (select auth.uid()));
drop policy if exists opening_findings_owner_insert on public.opening_findings;
create policy opening_findings_owner_insert on public.opening_findings
for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists opening_findings_owner_update on public.opening_findings;
create policy opening_findings_owner_update on public.opening_findings
for update to authenticated using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
drop policy if exists opening_findings_owner_delete on public.opening_findings;
create policy opening_findings_owner_delete on public.opening_findings
for delete to authenticated using (user_id = (select auth.uid()));

-- Repertoires are private unless their owner enables sharing.
drop policy if exists repertoires_public_select on public.repertoires;
create policy repertoires_public_select on public.repertoires
for select to anon using (is_public = true);
drop policy if exists repertoires_user_select on public.repertoires;
create policy repertoires_user_select on public.repertoires
for select to authenticated using (is_public = true or user_id = (select auth.uid()));
drop policy if exists repertoires_owner_insert on public.repertoires;
create policy repertoires_owner_insert on public.repertoires
for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists repertoires_owner_update on public.repertoires;
create policy repertoires_owner_update on public.repertoires
for update to authenticated using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
drop policy if exists repertoires_owner_delete on public.repertoires;
create policy repertoires_owner_delete on public.repertoires
for delete to authenticated using (user_id = (select auth.uid()));

-- Lines inherit visibility and ownership from their parent repertoire.
drop policy if exists repertoire_lines_public_select on public.repertoire_lines;
create policy repertoire_lines_public_select on public.repertoire_lines
for select to anon using (
  exists (select 1 from public.repertoires r
    where r.id = repertoire_id and r.is_public = true)
);
drop policy if exists repertoire_lines_user_select on public.repertoire_lines;
create policy repertoire_lines_user_select on public.repertoire_lines
for select to authenticated using (
  exists (select 1 from public.repertoires r
    where r.id = repertoire_id and (r.is_public = true or r.user_id = (select auth.uid())))
);
drop policy if exists repertoire_lines_owner_insert on public.repertoire_lines;
create policy repertoire_lines_owner_insert on public.repertoire_lines
for insert to authenticated with check (
  exists (select 1 from public.repertoires r
    where r.id = repertoire_id and r.user_id = (select auth.uid()))
);
drop policy if exists repertoire_lines_owner_update on public.repertoire_lines;
create policy repertoire_lines_owner_update on public.repertoire_lines
for update to authenticated using (
  exists (select 1 from public.repertoires r
    where r.id = repertoire_id and r.user_id = (select auth.uid()))
) with check (
  exists (select 1 from public.repertoires r
    where r.id = repertoire_id and r.user_id = (select auth.uid()))
);
drop policy if exists repertoire_lines_owner_delete on public.repertoire_lines;
create policy repertoire_lines_owner_delete on public.repertoire_lines
for delete to authenticated using (
  exists (select 1 from public.repertoires r
    where r.id = repertoire_id and r.user_id = (select auth.uid()))
);

-- Future resumable analysis/opening-scan jobs are visible only to their owner.
drop policy if exists analysis_jobs_owner_select on public.analysis_jobs;
create policy analysis_jobs_owner_select on public.analysis_jobs
for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists analysis_jobs_owner_insert on public.analysis_jobs;
create policy analysis_jobs_owner_insert on public.analysis_jobs
for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists analysis_jobs_owner_update on public.analysis_jobs;
create policy analysis_jobs_owner_update on public.analysis_jobs
for update to authenticated using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
drop policy if exists analysis_jobs_owner_delete on public.analysis_jobs;
create policy analysis_jobs_owner_delete on public.analysis_jobs
for delete to authenticated using (user_id = (select auth.uid()));

-- Explicit table grants are required when a project does not auto-expose new tables.
grant usage on schema public to anon, authenticated;
