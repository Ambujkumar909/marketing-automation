-- Relay v2 schema. Tenant tables carry org_id and are guarded by row-level security:
-- a request sees only rows of the org set via app.org_id; background workers set app.system.
create extension if not exists citext;

create function app_org() returns uuid language sql stable as
$$ select nullif(current_setting('app.org_id', true), '')::uuid $$;
create function app_system() returns boolean language sql stable as
$$ select coalesce(current_setting('app.system', true), '') = 'on' $$;

-- Identity (global, not tenant-scoped)
create table users (
  id uuid primary key default gen_random_uuid(),
  email citext not null unique check (length(email) <= 254),
  name text not null check (length(name) between 1 and 120),
  password_hash text not null,
  email_verified_at timestamptz,
  totp_secret bytea,
  totp_enabled boolean not null default false,
  totp_last_step bigint not null default 0,
  recovery_codes text[] not null default '{}',
  failed_logins int not null default 0,
  locked_until timestamptz,
  password_changed_at timestamptz not null default now(),
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

create table orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  timezone text not null default 'UTC',
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  locale text not null default 'en-US',
  paused boolean not null default false,
  weekly_report boolean not null default false,
  next_sync_at timestamptz not null default now(),
  next_report_at timestamptz,
  ai_daily_limit int not null default 40,
  created_at timestamptz not null default now()
);

create type role as enum ('owner','admin','manager','creator','analyst','viewer');

create table memberships (
  org_id uuid not null references orgs on delete cascade,
  user_id uuid not null references users on delete cascade,
  role role not null,
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index on memberships (user_id);

create table sessions (
  token_hash bytea primary key,
  user_id uuid not null references users on delete cascade,
  org_id uuid references orgs on delete set null,
  mfa_pending boolean not null default false,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on sessions (user_id);
create index on sessions (expires_at);

create table auth_tokens (
  token_hash bytea primary key,
  purpose text not null check (purpose in ('verify','reset','invite')),
  user_id uuid references users on delete cascade,
  org_id uuid references orgs on delete cascade,
  email citext,
  role role,
  created_by uuid references users on delete set null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on auth_tokens (org_id) where purpose = 'invite';

-- Audit log: append-only, hash-chained per org.
create table audit_log (
  id bigint generated always as identity primary key,
  org_id uuid,
  actor_id uuid,
  actor_email citext,
  action text not null,
  target_type text,
  target_id text,
  ip inet,
  user_agent text,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now(),
  prev_hash bytea,
  hash bytea not null
);
create index on audit_log (org_id, id desc);
create index on audit_log (org_id, action);
create function audit_immutable() returns trigger language plpgsql as
$$ begin raise exception 'audit_log is append-only'; end $$;
create trigger audit_no_update before update or delete on audit_log
  for each row execute function audit_immutable();

-- Brand and channels
create table brands (
  org_id uuid primary key references orgs on delete cascade,
  name text not null default '',
  voice text not null default '',
  audience text not null default '',
  cta text not null default '',
  facts text not null default '',
  updated_at timestamptz not null default now()
);

create table channels (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  platform text not null,
  handle text not null,
  external_id text,
  credentials bytea not null,
  status text not null default 'active' check (status in ('active','error','disconnected')),
  last_error text,
  followers int,
  last_synced_at timestamptz,
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, platform, handle)
);

create table competitors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  platform text not null,
  handle text not null,
  display_name text,
  followers int,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (org_id, platform, handle)
);

-- Observed audience size per account per day (own channel or competitor)
create table audience_daily (
  org_id uuid not null references orgs on delete cascade,
  account_kind text not null check (account_kind in ('channel','competitor')),
  account_id uuid not null,
  day date not null,
  followers int,
  primary key (org_id, account_kind, account_id, day)
);

-- Every observed post, own or competitor
create table media (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  account_kind text not null check (account_kind in ('channel','competitor')),
  account_id uuid not null,
  platform text not null,
  external_id text not null,
  permalink text,
  caption text not null default '',
  format text not null default 'IMAGE',
  published_at timestamptz not null,
  post_id uuid,
  likes int, comments int, shares int, saves int, reach int, views int,
  interactions int generated always as (coalesce(likes,0)+coalesce(comments,0)+coalesce(shares,0)+coalesce(saves,0)) stored,
  observed_at timestamptz not null default now(),
  unique (org_id, platform, account_id, external_id)
);
create index on media (org_id, account_kind, published_at desc);
create index on media (org_id, account_id, published_at desc);

create table media_metrics (
  media_id uuid not null references media on delete cascade,
  org_id uuid not null,
  observed_at timestamptz not null default now(),
  likes int, comments int, shares int, saves int, reach int, views int,
  primary key (media_id, observed_at)
);

-- Content
create table assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  title text not null check (length(title) between 1 and 150),
  kind text not null check (kind in ('image','video')),
  url text,
  mime text,
  bytes bytea,
  sha256 text,
  size int,
  thumb bytea,
  thumb_mime text,
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now(),
  check (url is not null or bytes is not null)
);
create index on assets (org_id, created_at desc);

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  name text not null check (length(name) between 1 and 150),
  goal text not null default '',
  offer text not null default '',
  link text,
  budget numeric(14,2) not null default 0 check (budget >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  status text not null default 'active' check (status in ('active','paused','completed')),
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now()
);

create type post_status as enum ('draft','pending_approval','scheduled','publishing','published','failed','needs_review');

create table posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  campaign_id uuid references campaigns on delete set null,
  channel_id uuid not null references channels on delete cascade,
  group_id uuid,
  caption text not null check (length(caption) between 1 and 5000),
  asset_id uuid references assets on delete set null,
  status post_status not null default 'draft',
  scheduled_at timestamptz,
  published_at timestamptz,
  external_id text,
  permalink text,
  container_id text,
  error text,
  attempts int not null default 0,
  locked_until timestamptz,
  source text not null default 'manual',
  created_by uuid references users on delete set null,
  approved_by uuid references users on delete set null,
  review_note text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on posts (org_id, scheduled_at);
create index posts_due on posts (scheduled_at) where status = 'scheduled';
create index on posts (campaign_id);

-- Inbox and leads
create table messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  channel_id uuid references channels on delete cascade,
  kind text not null default 'dm' check (kind in ('dm','comment')),
  external_id text not null,
  sender_id text,
  sender_name text not null,
  body text not null,
  received_at timestamptz not null,
  reply text,
  replied_at timestamptz,
  replied_by uuid references users on delete set null,
  reply_attempted boolean not null default false,
  unique (org_id, kind, external_id)
);
create index on messages (org_id, received_at desc);

create table rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  keyword text not null check (length(keyword) between 1 and 80),
  reply text not null check (length(reply) between 1 and 1000),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table leads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  contact text not null,
  channel_id uuid references channels on delete set null,
  message_id uuid references messages on delete set null,
  campaign_id uuid references campaigns on delete set null,
  stage text not null default 'new' check (stage in ('new','qualified','proposal','won','lost')),
  value numeric(14,2) not null default 0 check (value >= 0),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, contact)
);

-- AI
create table reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  kind text not null default 'brief',
  data jsonb not null,
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now()
);
create index on reports (org_id, created_at desc);

create table ai_usage (
  id bigint generated always as identity primary key,
  org_id uuid not null references orgs on delete cascade,
  task text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  ok boolean not null,
  created_at timestamptz not null default now()
);
create index on ai_usage (org_id, created_at desc);

-- Row-level security on every tenant table
do $$
declare t text;
begin
  foreach t in array array['brands','channels','competitors','audience_daily','media','media_metrics','assets',
    'campaigns','posts','messages','rules','leads','reports','ai_usage'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org())', t);
  end loop;
end $$;
