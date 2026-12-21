-- Shared token buckets for security-sensitive limits (auth, AI, connects). UNLOGGED: no WAL cost;
-- contents are disposable and an empty table after a crash only resets counters.
create unlogged table rate_buckets (
  key text primary key,
  tokens double precision not null,
  ok boolean not null,
  at timestamptz not null
);

-- Hot-path indexes for approval queues, attention counts and the open inbox.
create index on posts (org_id, status);
create index messages_open on messages (org_id, received_at desc) where reply is null;
create index on leads (org_id, updated_at desc);
