-- Consecutive failed syncs, for exponential retry backoff (2, 4, 8, 16, then every 30 minutes).
alter table competitors add column sync_failures int not null default 0;
update competitors set sync_failures = 1 where last_error is not null;
