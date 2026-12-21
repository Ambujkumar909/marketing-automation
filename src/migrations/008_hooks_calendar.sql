-- Phase 5: the hook lab's own embedding of each post's opening, and the festival calendar.

alter table media_embeddings drop constraint if exists media_embeddings_space_check;
alter table media_embeddings add constraint media_embeddings_space_check check (space in ('text','hook'));

-- Festival dates shared by every workspace. Each year's rows come from the Government of India's list
-- of holidays for central government offices (DoP&T O.M. F. No. 12/2/2023-JCA, 16 July 2026), so they
-- are a published source, not a guess. Dates that depend on the moon being sighted may move by a day;
-- drafts for them always wait for a person.
create table festivals (
  key text not null check (key ~ '^[a-z0-9-]{2,40}$'),
  year int not null check (year between 2026 and 2100),
  name text not null,
  day date not null,
  moon_dependent boolean not null default false,
  default_on boolean not null default false,
  source text not null,
  primary key (key, year)
);
insert into festivals (key, year, name, day, moon_dependent, default_on, source)
select k, y, n, d::date, m, o, 'DoP&T O.M. F. No. 12/2/2023-JCA dated 16.07.2026 (gazetted and restricted holidays 2027)' from (values
  ('new-year', 2027, 'New Year''s Day', '2027-01-01', false, true),
  ('makar-sankranti', 2027, 'Makar Sankranti', '2027-01-14', false, true),
  ('pongal', 2027, 'Pongal', '2027-01-15', false, false),
  ('republic-day', 2027, 'Republic Day', '2027-01-26', false, true),
  ('basant-panchami', 2027, 'Basant Panchami', '2027-02-11', false, false),
  ('maha-shivratri', 2027, 'Maha Shivratri', '2027-03-06', false, false),
  ('id-ul-fitr', 2027, 'Eid al-Fitr (Id-ul-Fitr)', '2027-03-10', true, true),
  ('holi', 2027, 'Holi', '2027-03-23', false, true),
  ('chaitra-navratri', 2027, 'Ugadi, Gudi Padwa and the first day of Navratri', '2027-04-07', false, false),
  ('vaisakhi', 2027, 'Vaisakhi', '2027-04-14', false, false),
  ('ram-navami', 2027, 'Ram Navami', '2027-04-15', false, false),
  ('id-ul-zuha', 2027, 'Eid al-Adha (Bakrid)', '2027-05-17', true, false),
  ('independence-day', 2027, 'Independence Day', '2027-08-15', false, true),
  ('raksha-bandhan', 2027, 'Raksha Bandhan', '2027-08-17', false, true),
  ('janmashtami', 2027, 'Janmashtami', '2027-08-25', false, true),
  ('ganesh-chaturthi', 2027, 'Ganesh Chaturthi', '2027-09-04', false, true),
  ('onam', 2027, 'Onam', '2027-09-12', false, false),
  ('gandhi-jayanti', 2027, 'Gandhi Jayanti', '2027-10-02', false, false),
  ('dussehra', 2027, 'Dussehra', '2027-10-09', false, true),
  ('karwa-chauth', 2027, 'Karwa Chauth', '2027-10-18', false, false),
  ('diwali', 2027, 'Diwali', '2027-10-29', false, true),
  ('bhai-dooj', 2027, 'Bhai Dooj', '2027-10-31', false, true),
  ('chhath-puja', 2027, 'Chhath Puja', '2027-11-04', false, false),
  ('guru-nanak-jayanti', 2027, 'Guru Nanak Jayanti', '2027-11-14', false, false),
  ('christmas', 2027, 'Christmas', '2027-12-25', false, true)
) v(k, y, n, d, m, o);

-- Which festivals a workspace posts for (overrides each festival's default), and its own dates.
create table org_festivals (
  org_id uuid not null references orgs on delete cascade,
  festival_key text not null,
  enabled boolean not null,
  primary key (org_id, festival_key)
);
create table brand_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  title text not null check (length(title) between 1 and 120),
  day date not null,
  note text not null default '' check (length(note) <= 500),
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now()
);
create index on brand_events (org_id, day);
-- One draft per festival or event per workspace, so the daily run never drafts twice.
create table calendar_drafts (
  org_id uuid not null references orgs on delete cascade,
  ref text not null,
  post_id uuid references posts on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, ref)
);
alter table orgs add column calendar_lead_days smallint not null default 7 check (calendar_lead_days between 1 and 30),
  add column calendar_post_hour smallint not null default 9 check (calendar_post_hour between 0 and 23),
  add column calendar_enabled boolean not null default true;

do $$
declare t text;
begin
  foreach t in array array['org_festivals','brand_events','calendar_drafts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org())', t);
  end loop;
end $$;
