-- The audit trail is tenant data too: the database itself keeps one workspace from reading another's.
-- Events with no workspace (failed sign-ins, password resets) are visible only to system context.
alter table audit_log enable row level security;
alter table audit_log force row level security;
create policy tenant on audit_log using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org());
