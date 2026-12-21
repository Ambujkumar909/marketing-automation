-- Automation, phase 4: per-action policies the owner signs, approved reply templates, a log of every
-- automatic act (for daily caps and the circuit breaker), and the intent read from each comment.

-- mode: off (nothing happens), review (drafts and holds for a person), auto (acts under the policy).
-- The signer and a hash of the settings are recorded, so each automatic act can name the policy it ran under.
create table automation_policies (
  org_id uuid not null references orgs on delete cascade,
  action text not null check (action in ('comment_reply','calendar_publish','dm_intent')),
  mode text not null default 'review' check (mode in ('off','review','auto')),
  daily_cap int not null default 20 check (daily_cap between 1 and 500),
  quiet_start smallint check (quiet_start between 0 and 23),
  quiet_end smallint check (quiet_end between 0 and 23),
  signed_by uuid references users on delete set null,
  signed_at timestamptz,
  policy_hash text,
  breaker_tripped_at timestamptz,
  breaker_reason text,
  updated_at timestamptz not null default now(),
  primary key (org_id, action),
  check ((quiet_start is null) = (quiet_end is null)),
  check (mode <> 'auto' or (signed_by is not null and policy_hash is not null))
);

-- Replies a person wrote and approved, one per intent and kind. Only these are ever sent automatically.
create table reply_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  kind text not null check (kind in ('comment','dm')),
  intent text not null check (intent in ('price','where_to_buy','availability','shipping','thanks')),
  body text not null check (length(body) between 1 and 1000),
  enabled boolean not null default true,
  updated_by uuid references users on delete set null,
  updated_at timestamptz not null default now(),
  unique (org_id, kind, intent)
);

-- Every automatic decision: done, held for a person (with the reason), skipped, or failed.
create table automation_runs (
  id bigint generated always as identity primary key,
  org_id uuid not null references orgs on delete cascade,
  action text not null check (action in ('comment_reply','calendar_publish','dm_intent')),
  ref_id uuid not null,
  outcome text not null check (outcome in ('done','held','skipped','error')),
  reason text not null default '' check (length(reason) <= 500),
  policy_hash text,
  created_at timestamptz not null default now()
);
create index on automation_runs (org_id, action, created_at desc);
create index on automation_runs (org_id, ref_id);

-- What a comment or message asks for, read once by code (or Haiku when code cannot tell).
alter table messages
  add column intent text check (intent in ('price','where_to_buy','availability','shipping','thanks','complaint','spam','question','other')),
  add column intent_source text check (intent_source in ('rule','model')),
  add column intent_at timestamptz,
  add column media_external_id text;
create index messages_media on messages (org_id, media_external_id) where media_external_id is not null;
create index messages_unread_intent on messages (org_id, received_at) where intent is null;

do $$
declare t text;
begin
  foreach t in array array['automation_policies','reply_templates','automation_runs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org())', t);
  end loop;
end $$;
