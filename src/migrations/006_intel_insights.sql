-- Competitor intelligence, phase 3: move alerts and weekly category discovery.

-- One row per noticed competitor move. Computed in code from stored numbers and records (no model call).
-- kind: breakout (a post far above the account's usual engagement at the same age),
--       cadence (an account posting far more often than its usual rate),
--       offer (a fresh post that runs an offer, discount, giveaway or launch).
create table intel_alerts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  kind text not null check (kind in ('breakout','cadence','offer')),
  account_id uuid not null references competitors on delete cascade,
  media_id uuid references media on delete cascade,
  period date,
  score real,
  facts jsonb not null default '{}',
  explanation text not null default '' check (length(explanation) <= 600),
  status text not null default 'open' check (status in ('open','dismissed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'cadence') = (media_id is null)),
  check ((kind = 'cadence') = (period is not null))
);
create unique index intel_alerts_post on intel_alerts (org_id, kind, media_id) where media_id is not null;
create unique index intel_alerts_period on intel_alerts (org_id, kind, account_id, period) where period is not null;
create index on intel_alerts (org_id, status, created_at desc);

alter table intel_alerts enable row level security;
alter table intel_alerts force row level security;
create policy tenant on intel_alerts using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org());

-- When the weekly category discovery last ran for a workspace.
alter table orgs add column categories_checked_at timestamptz;

-- Posts a discovered category was proposed from, so promotion can check spread across accounts.
alter table categories add column evidence uuid[] not null default '{}';
