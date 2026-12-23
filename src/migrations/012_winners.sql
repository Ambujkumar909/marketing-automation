-- Which competitor posts are worth learning from: what each post is for (purpose), whether it won
-- (verdict), a deeper read of the winners, ads picked by hand, and labels by a person to check the models.

-- Engagement that can be compared. When an account hides its like count the network leaves likes out, and
-- comments alone would read as a flop; such a post has no comparable engagement, so it is null here.
alter table media add column engagement int generated always as
  (case when likes is null then null else likes + coalesce(comments,0) + coalesce(shares,0) + coalesce(saves,0) end) stored;

-- The model's reading of what a post is for. Null: analysed before this existed; the worker fills it in
-- from the stored record. ratio and verdict are set in code by the winner scan.
alter table media_understanding
  add column purpose text check (purpose in ('brand_push','brand_content','creator','casual')),
  add column purpose_confidence real check (purpose_confidence between 0 and 1),
  add column purpose_model text,
  add column ratio real,
  add column verdict text check (verdict in ('winner','strong','usual','settling','unmeasured','few-posts','casual','creator','giveaway','unsure')),
  add column verdict_at timestamptz;
create index media_understanding_winners on media_understanding (org_id, verdict) where verdict = 'winner';
create index media_understanding_unsorted on media_understanding (org_id, media_id) where purpose is null;

-- Starting numbers for the winner filter; each workspace can tune them. Background reading has its own
-- daily allowance, so a look back over new competitors cannot use up the people's own AI requests.
alter table orgs
  add column winner_settle_days int not null default 3 check (winner_settle_days between 1 and 14),
  add column winner_ratio real not null default 1.5 check (winner_ratio between 1.1 and 10),
  add column winner_min_interactions int not null default 20 check (winner_min_interactions between 1 and 100000),
  add column winner_per_month int not null default 5 check (winner_per_month between 1 and 20),
  add column purpose_min_confidence real not null default 0.6 check (purpose_min_confidence between 0.3 and 0.99),
  add column ad_long_running_days int not null default 30 check (ad_long_running_days between 7 and 180),
  add column purpose_classifier text not null default 'haiku' check (purpose_classifier in ('haiku','jev')),
  add column ai_background_limit int not null default 400 check (ai_background_limit between 0 and 5000);

-- What a person says a post is for. It wins over the model, and it is the answer key for comparing models.
create table purpose_labels (
  media_id uuid primary key references media on delete cascade,
  org_id uuid not null references orgs on delete cascade,
  purpose text not null check (purpose in ('brand_push','brand_content','creator','casual')),
  labelled_by uuid references users on delete set null,
  -- Jev's answer for the same post, filled by scripts/compare-classifiers.mjs.
  jev_purpose text check (jev_purpose in ('brand_push','brand_content','creator','casual')),
  jev_confidence real check (jev_confidence between 0 and 1),
  jev_model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on purpose_labels (org_id);

-- Ads a person picked in Meta's Ad Library. No results are known for them, so they never touch the scores.
create table picked_ads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  competitor_id uuid references competitors on delete set null,
  advertiser text not null check (length(advertiser) between 1 and 120),
  body text not null default '' check (length(body) <= 5000),
  link text,
  started_on date not null,
  last_seen_on date not null,
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now(),
  check (last_seen_on >= started_on)
);
create index on picked_ads (org_id, started_on);

-- The deeper read of one winner or one picked ad. certainty: full (all slides, or frames and speech),
-- partial (some of it missing), cover (only the first read's notes on the cover and caption).
create table deep_reads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  media_id uuid unique references media on delete cascade,
  ad_id uuid unique references picked_ads on delete cascade,
  status text not null default 'queued' check (status in ('queued','needs_file','done','failed')),
  certainty text check (certainty in ('full','partial','cover')),
  source text check (source in ('link','upload','cover')),
  record jsonb not null default '{}',
  -- What is said, as [{ at, to, text }] in seconds; speech says whether there was any to write down.
  transcript jsonb not null default '[]',
  speech text check (speech in ('yes','none','unavailable')),
  duration real,
  note text check (length(note) <= 300),
  model text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((media_id is null) <> (ad_id is null))
);
create index on deep_reads (org_id, status);

-- Pictures waiting for a deeper read: uploaded photos or slides, or the frames taken from an uploaded clip
-- (the clip itself is never stored). Deleted as soon as they are read; expires_at is the hard limit.
create table deep_files (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  read_id uuid not null references deep_reads on delete cascade,
  position int not null default 0 check (position between 0 and 11),
  at real check (at >= 0),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')),
  bytes bytea not null,
  size int not null check (size > 0 and size <= 8388608),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (read_id, position)
);
create index on deep_files (expires_at);

alter table jobs drop constraint jobs_kind_check;
alter table jobs add constraint jobs_kind_check check (kind in ('capture','understand','categorise','embed','deep'));

do $$
declare t text;
begin
  foreach t in array array['purpose_labels','picked_ads','deep_reads','deep_files'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org())', t);
  end loop;
end $$;

-- Posts whose reading died because the shared daily AI limit was reached go back in the queue once.
update jobs set status = 'pending', attempts = 0, run_after = now(), locked_until = null
  where status = 'dead' and kind = 'understand' and last_error like 'Daily AI limit%';
