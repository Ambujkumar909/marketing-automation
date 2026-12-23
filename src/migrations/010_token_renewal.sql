-- True when Relay holds what it needs to renew this channel's access by itself.
alter table channels add column token_renews boolean not null default false;
update channels set token_renews = true where platform = 'threads';
