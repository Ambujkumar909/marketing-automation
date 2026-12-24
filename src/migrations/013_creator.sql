-- Relay makes the picture as well as the words: products, claims with proof, photo details, approved
-- cutouts, the picture made for each post, ordered files per post, and what publishing needs to send them.

create table products (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  name text not null check (length(name) between 1 and 80),
  flavour text not null default '' check (length(flavour) <= 60),
  -- The pack's main colour. Every design takes its background, light and button from it.
  colour text not null check (colour ~ '^#[0-9a-f]{6}$'),
  mood text not null default 'dark' check (mood in ('dark','light')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index on products (org_id, lower(name), lower(flavour));

-- A claim needs proof and a person's name before Relay may use it. Empty until someone adds one.
create table brand_facts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  product_id uuid references products on delete cascade,
  claim text not null check (length(claim) between 2 and 160),
  proof text not null check (length(proof) between 5 and 600),
  approved_by uuid references users on delete set null,
  approved_at timestamptz not null default now(),
  expires_on date
);
create index on brand_facts (org_id);

alter table brands
  add column logo_asset_id uuid references assets on delete set null,
  add column company_line text not null default '' check (length(company_line) <= 60),
  add column colour text not null default '' check (colour ~ '^(#[0-9a-f]{6})?$'),
  add column language text not null default 'english' check (language in ('english','hinglish','hindi'));

-- render: made by Relay for one post, so the library leaves it out and it goes when nothing uses it.
alter table assets
  add column origin text not null default 'upload' check (origin in ('upload','render')),
  add column alt_text text not null default '' check (length(alt_text) <= 1000);

create table asset_details (
  asset_id uuid primary key references assets on delete cascade,
  org_id uuid not null references orgs on delete cascade,
  status text not null default 'queued' check (status in ('queued','ready','failed')),
  product_id uuid references products on delete set null,
  shot text check (shot in ('pack_front','pack_angle','bowl','piece','closeup','use','occasion','festival')),
  width int, height int, seconds real, has_sound boolean,
  -- A video's cover, chosen from its stills; every post of this video uses it.
  cover_asset_id uuid references assets on delete set null,
  blur real, light real,
  focus_x real check (focus_x between 0 and 1), focus_y real check (focus_y between 0 and 1),
  -- The words the reader saw on the pack, to compare with the product's own name.
  pack_words text check (length(pack_words) <= 300),
  -- Why Relay leaves the file out, in words a person can act on. Null: fine to use.
  problem text check (length(problem) <= 300),
  -- True once a person set the product or the shot: a later reading never changes those.
  checked boolean not null default false,
  updated_at timestamptz not null default now()
);
create index on asset_details (org_id, product_id);

-- The subject cut out of its photo. Only an approved one is ever used.
create table cutouts (
  asset_id uuid primary key references assets on delete cascade,
  org_id uuid not null references orgs on delete cascade,
  status text not null default 'waiting' check (status in ('waiting','approved','rejected','failed')),
  png bytea,
  width int, height int,
  note text check (length(note) <= 300),
  decided_by uuid references users on delete set null,
  updated_at timestamptz not null default now()
);
create index on cutouts (org_id, status);

-- The picture made for one post. concepts holds the ideas written in one call; "Try another" draws the next.
create table creatives (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  post_id uuid not null unique references posts on delete cascade,
  status text not null default 'queued' check (status in ('queued','ready','held','failed')),
  step text not null default 'words' check (step in ('words','drawing','checking','done')),
  medium text not null default 'photo' check (medium in ('photo','carousel')),
  product_id uuid references products on delete set null,
  concepts jsonb not null default '[]',
  chosen int not null default 0,
  template text, template_version int,
  -- The library photo that opens the post, so the same one is not repeated soon.
  hero_asset_id uuid references assets on delete set null,
  -- problems: what the last look found, for a person to judge. notes: what Relay could not do as asked.
  problems text[] not null default '{}',
  notes text[] not null default '{}',
  -- Move the draft to approval once the picture is ready (its caption passed the checks).
  submit boolean not null default false,
  report jsonb not null default '{}',
  error text check (length(error) <= 500),
  cost_usd numeric(10,6) not null default 0,
  ms int not null default 0,
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on creatives (org_id, created_at desc);

-- Several files in one post, in order. A single picture or video needs no row: posts.asset_id holds it.
create table post_assets (
  post_id uuid not null references posts on delete cascade,
  position int not null check (position between 0 and 9),
  org_id uuid not null references orgs on delete cascade,
  asset_id uuid not null references assets on delete cascade,
  primary key (post_id, position)
);
create index on post_assets (asset_id);
create index on post_assets (org_id);

alter table posts
  add column ai_label boolean not null default false,
  -- A track from the network's own library: { id, title, volume, videoVolume }.
  add column audio jsonb,
  -- When the upload being processed was made (it lapses after a day), when to look at it again, and the
  -- moment the final publish request went out: only after that can the outcome be unknown.
  add column container_at timestamptz,
  add column retry_at timestamptz,
  add column sent_at timestamptz;

alter table media add column avg_watch_ms int, add column skip_rate real;

-- Creating has its own daily allowance. creative_auto off: a person approves every post Relay designed.
alter table orgs
  add column ai_creative_limit int not null default 60 check (ai_creative_limit between 0 and 1000),
  add column creative_model text not null default 'haiku' check (creative_model in ('haiku','sonnet')),
  add column creative_auto boolean not null default false;

alter table jobs drop constraint jobs_kind_check;
alter table jobs add constraint jobs_kind_check check (kind in ('capture','understand','categorise','embed','deep','creative','photo'));

do $$
declare t text;
begin
  foreach t in array array['products','brand_facts','asset_details','cutouts','creatives','post_assets'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (app_system() or org_id = app_org()) with check (app_system() or org_id = app_org())', t);
  end loop;
end $$;
