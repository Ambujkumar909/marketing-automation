-- Competitor intelligence, phase 1: captured media, embeddings, categories and a job queue.
-- pgvector must be installed by a superuser before this runs (deploy/initdb does it for new
-- volumes; README "Upgrading to pgvector" covers existing ones). The app role cannot create it.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'vector') then
    raise exception 'The pgvector extension is missing. As the postgres superuser run: create extension vector; (see README "Upgrading to pgvector").';
  end if;
end $$;

-- What Relay could capture for each observed post.
alter table media
  add column media_url text,
  add column thumbnail_url text,
  add column product_type text,
  add column children jsonb not null default '[]',
  add column capture_level text not null default 'none' check (capture_level in ('none','thumbnail','image','frames')),
  add column captured_at timestamptz;

-- Hard limits on how long raw captured files may be kept: at most 3 days for reel covers and
-- frames, 7 days for photos (the owner's limits). Files normally go sooner, see below.
alter table orgs
  add column retain_frames_hours int not null default 72 check (retain_frames_hours between 1 and 72),
  add column retain_images_hours int not null default 168 check (retain_images_hours between 1 and 168),
  -- Owner's choice (21 Dec 2026): delete raw files as soon as analysis has finished; the hours above
  -- remain the hard limit for anything not yet analysed.
  add column delete_after_analysis boolean not null default true;

-- Raw captured files. Deleted when expires_at passes; everything derived from them stays.
create table media_assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  media_id uuid not null references media on delete cascade,
  role text not null check (role in ('image','frame','thumb')),
  position int not null default 0 check (position between 0 and 63),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp','image/gif')),
  bytes bytea not null,
  size int not null check (size > 0 and size <= 8388608),
  sha256 text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (media_id, role, position)
);
create index on media_assets (expires_at);
create index on media_assets (org_id, media_id);

-- The one-pass analysis record: computed fields (zero tokens) and model fields, kept after the
-- raw files are gone. search_text is the compact text that full-text search and embeddings use.
create table media_understanding (
  media_id uuid primary key references media on delete cascade,
  org_id uuid not null references orgs on delete cascade,
  summary text not null default '',
  fields jsonb not null default '{}',
  computed jsonb not null default '{}',
  search_text text not null default '',
  search tsvector generated always as (to_tsvector('simple', search_text)) stored,
  confidence real not null default 0 check (confidence between 0 and 1),
  model text not null,
  prompt_version text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  attempts int not null default 1,
  created_at timestamptz not null default now()
);
create index media_understanding_search on media_understanding using gin (search);
create index on media_understanding (org_id, created_at desc);

-- Prompt-cache accounting, so token budgets can be checked against real use.
alter table ai_usage
  add column cache_read_tokens int not null default 0,
  add column cache_write_tokens int not null default 0;

-- One text vector per post: an embedding of its compact structured summary, used for hybrid
-- retrieval and clustering. Images are not embedded: the one-pass analysis already describes them.
-- The column is untyped so a later model with other dimensions needs no migration; the index
-- covers the current model's size through a cast (pgvector's pattern for mixed sizes).
create table media_embeddings (
  media_id uuid not null references media on delete cascade,
  org_id uuid not null references orgs on delete cascade,
  space text not null default 'text' check (space in ('text')),
  model text not null,
  dims int not null,
  vec halfvec not null,
  created_at timestamptz not null default now(),
  primary key (media_id, space),
  check (vector_dims(vec) = dims)
);
create index media_embeddings_text on media_embeddings using hnsw ((vec::halfvec(384)) halfvec_cosine_ops) where dims = 384;
create index on media_embeddings (org_id);

create table categories (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  label text not null check (length(label) between 1 and 80),
  definition text not null default '',
  facet text not null default 'theme' check (facet in ('format','theme','hook','offer','discovered')),
  source text not null check (source in ('starter','discovered')),
  status text not null default 'active' check (status in ('candidate','active','retired')),
  centroid halfvec,
  anchor real[] check (anchor is null or array_length(anchor, 1) = 3),
  seen_runs int not null default 0,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, slug)
);

create table media_categories (
  media_id uuid not null references media on delete cascade,
  category_id uuid not null references categories on delete cascade,
  org_id uuid not null references orgs on delete cascade,
  confidence real not null check (confidence between 0 and 1),
  method text not null check (method in ('model','centroid','rule')),
  assigned_at timestamptz not null default now(),
  primary key (media_id, category_id)
);
create index on media_categories (org_id, category_id);

-- Background jobs for the intelligence pipeline. One row per (kind, ref): enqueueing twice is a no-op
-- while the first is pending. Claims use FOR UPDATE SKIP LOCKED, like the rest of the worker.
create table jobs (
  id bigint generated always as identity primary key,
  org_id uuid not null references orgs on delete cascade,
  kind text not null check (kind in ('capture','understand','categorise','embed')),
  ref_id uuid not null,
  status text not null default 'pending' check (status in ('pending','running','done','dead')),
  run_after timestamptz not null default now(),
  attempts int not null default 0,
  locked_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, kind, ref_id)
);
create index jobs_due on jobs (run_after) where status = 'pending';

do $$
declare t text;
begin
  foreach t in array array['media_assets','media_understanding','media_embeddings','categories','media_categories','jobs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org())', t);
  end loop;
end $$;
