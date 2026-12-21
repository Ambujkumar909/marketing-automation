-- Token health for channels: when the platform says the token expires, when Relay last checked,
-- when owners were last warned, and a stable code for the last error (for example token_expired).
alter table channels
  add column token_expires_at timestamptz,
  add column token_checked_at timestamptz,
  add column token_warned_at timestamptz,
  add column error_code text;
create index channels_token_due on channels (token_checked_at nulls first) where status <> 'disconnected';
