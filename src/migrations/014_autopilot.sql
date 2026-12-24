-- Autopilot: Relay chooses, makes, checks and publishes posts by itself, under one signed switch.
-- The switch is a policy like the others (action 'autopilot'), so its signer, hash and safety stop are
-- kept the same way. Off until an owner or admin turns it on.

alter table automation_policies drop constraint automation_policies_action_check;
alter table automation_policies add constraint automation_policies_action_check check (action in ('comment_reply','calendar_publish','dm_intent','autopilot'));
alter table automation_runs drop constraint automation_runs_action_check;
alter table automation_runs add constraint automation_runs_action_check check (action in ('comment_reply','calendar_publish','dm_intent','autopilot'));

create table autopilot (
  org_id uuid primary key references orgs on delete cascade,
  per_day smallint not null default 1 check (per_day between 1 and 4),
  -- Hours of the day in the workspace's time zone, one per post; empty: Relay picks what does best.
  times smallint[] not null default '{}' check (times <@ array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23]::smallint[]),
  carousel_share smallint not null default 40 check (carousel_share between 0 and 100),
  -- Everything a post may say, copied when the owner signed: the lines, the brand's and products' names,
  -- the closing line. Posts are built from this copy only, so neither an update nor an edit elsewhere
  -- changes what autopilot says until someone signs again.
  signed jsonb,
  -- Lines struck out since: never used, without signing again.
  off_lines text[] not null default '{}',
  -- After a safety stop: what kind, and when it may start again by itself (null: a person has to).
  trip_kind text check (trip_kind in ('errors','weak','blocked','complaints')),
  resume_at timestamptz,
  resumed_at timestamptz,
  trips jsonb not null default '[]',
  -- Why nothing is being planned right now, in words for the page.
  idle text,
  -- What the owner was told about lines running out: 'first' (opening lines soon come back), 'all' (soon nothing is left).
  lines_low text check (lines_low in ('first','all')),
  -- When the owner was told that nothing has gone out for a while; empty again after the next post.
  quiet_at timestamptz,
  updated_at timestamptz not null default now()
);

-- One row per planned post. The key is the promise: never more posts on a day than the owner set, and
-- never two for the same place in the day, however many servers run or restart.
create table autopilot_posts (
  org_id uuid not null references orgs on delete cascade,
  day date not null,
  n smallint not null check (n between 1 and 4),
  post_id uuid references posts on delete set null,
  -- Kept without a link, to tell a deleted channel from a deleted post.
  channel_id uuid not null,
  policy_hash text not null,
  status text not null default 'making' check (status in ('making','scheduled','published','dropped','taken')),
  scheduled_at timestamptz not null,
  recipe jsonb not null,
  tries smallint not null default 0,
  -- For a dropped post: what kind of reason, and the reason in words.
  kind text check (kind in ('late','picture','publish','unconfirmed','person','stopped')),
  reason text check (length(reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, day, n)
);
create unique index on autopilot_posts (post_id) where post_id is not null;

-- What was posted, once and for all: the caption, the opening with its text, and the finished picture, as short
-- fingerprints. The key is the promise that none goes out twice. Kept when a post or a channel is deleted.
create table posted_once (
  org_id uuid not null references orgs on delete cascade,
  key text not null check (length(key) <= 60),
  post_id uuid not null,
  at timestamptz not null default now(),
  primary key (org_id, key)
);

do $$
declare t text;
begin
  foreach t in array array['autopilot','autopilot_posts','posted_once'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org())', t);
  end loop;
end $$;

-- Meta ends an app's access to a person's data 90 days after they last used the app, even when the
-- token itself is renewed; only signing in again extends it. Shown and warned about like the expiry.
alter table channels add column data_access_until timestamptz;
