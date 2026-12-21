-- Self-learning posting: the plan behind each draft Relay writes, and how the post did once settled.
create table post_plans (
  post_id uuid primary key references posts on delete cascade,
  org_id uuid not null references orgs on delete cascade,
  plan jsonb not null,
  predicted real,
  grounded boolean not null default true,
  problems text[] not null default '{}',
  outcome real,
  settled_at timestamptz,
  created_at timestamptz not null default now()
);
create index on post_plans (org_id, settled_at);
alter table post_plans enable row level security;
alter table post_plans force row level security;
create policy tenant on post_plans using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org());

-- How the playbook weighs time, per workspace: the half-life of a post's weight and how far back older
-- posts count as a weak prior. Trends compare the last trend_days with the trend_days before.
alter table orgs
  add column learn_half_life_days int not null default 14 check (learn_half_life_days between 3 and 90),
  add column learn_window_days int not null default 120 check (learn_window_days between 14 and 365),
  add column trend_days int not null default 14 check (trend_days between 7 and 30),
  -- When on, the backtest on this workspace's own history picks the time setting once it has enough
  -- posts to tell (60 ranked, and a clear margin); until then the half-life and window above apply.
  add column learn_auto boolean not null default true;

-- One-time look back when a competitor is first tracked: up to backfill_cap of its posts from the last
-- 90 days are stored and analysed (0 turns it off). Later syncs fetch only new posts.
alter table orgs add column backfill_cap int not null default 100 check (backfill_cap between 0 and 300);
alter table competitors add column backfilled_at timestamptz, add column backfill_posts int;
