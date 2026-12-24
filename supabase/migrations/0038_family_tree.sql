-- The family tree (/tree): ancestors, descendants, couples and the stories we
-- were told about them. Mostly filled by talking (connector
-- update_family_tree) while interviewing the oldest of the family.
-- Independent of `people` (0036) on purpose: a tree is full of namesakes and
-- of people nobody will ever buy a gift for. Family members link through
-- member_id. Layout, kinship and the questions left to ask are worked out in
-- src/lib/family-tree.ts, never stored.

-- Dates as genealogists write them, because "around 1932" is an answer:
-- 1932 / 1932-05 / 1932-05-14, with ~ (about), < (before) or > (after) in front.
create domain public.tree_date as text
  check (value ~ '^[~<>]?[0-9]{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$');

create table public.tree_people (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  -- The family's own account or kid behind this person, if any.
  member_id uuid references public.members(id) on delete set null,
  -- Both null = someone we know existed but not who (an unknown parent that ties siblings together).
  first_names text check (char_length(first_names) between 1 and 120),
  -- Name at birth, as in any tree; the name taken by marriage goes in married_name.
  last_name text check (char_length(last_name) between 1 and 120),
  married_name text check (char_length(married_name) <= 120),
  nickname text check (char_length(nickname) <= 80),
  sex text check (sex in ('f', 'm')),
  birth public.tree_date,
  birth_place text check (char_length(birth_place) <= 200),
  death public.tree_date,
  death_place text check (char_length(death_place) <= 200),
  -- Known to have died, even with no date.
  deceased boolean not null default false,
  occupation text check (char_length(occupation) <= 200),
  notes text check (char_length(notes) <= 4000),
  -- What is not certain or left to ask: "Born in Ajaccio or Bastia?".
  to_check text check (char_length(to_check) <= 1000),
  -- Portrait in the private "tree" bucket: <family_id>/<person_id>/<file>.
  photo_path text check (char_length(photo_path) <= 300),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id, id)
);
create unique index tree_people_member on public.tree_people (member_id) where member_id is not null;

-- The composite keys keep both ends of a link in the same family.
create table public.tree_parents (
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  child_id uuid not null,
  parent_id uuid not null,
  kind text not null default 'birth' check (kind in ('birth', 'adoptive', 'step')),
  primary key (child_id, parent_id),
  check (child_id <> parent_id),
  foreign key (family_id, child_id) references public.tree_people (family_id, id) on delete cascade,
  foreign key (family_id, parent_id) references public.tree_people (family_id, id) on delete cascade
);
create index tree_parents_family on public.tree_parents (family_id);
create index tree_parents_parent on public.tree_parents (parent_id);

create table public.tree_unions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  a_id uuid not null,
  b_id uuid not null,
  kind text not null default 'married' check (kind in ('married', 'partners')),
  start_date public.tree_date,
  place text check (char_length(place) <= 200),
  -- Divorced or separated (a death does not end a union here).
  ended boolean not null default false,
  end_date public.tree_date,
  created_at timestamptz not null default now(),
  check (a_id <> b_id),
  foreign key (family_id, a_id) references public.tree_people (family_id, id) on delete cascade,
  foreign key (family_id, b_id) references public.tree_people (family_id, id) on delete cascade
);
create unique index tree_unions_pair on public.tree_unions (least(a_id, b_id), greatest(a_id, b_id));
create index tree_unions_family on public.tree_unions (family_id);

-- What we were told, with who told it: the source matters as much as the story.
create table public.tree_stories (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  person_ids uuid[] not null default '{}',
  title text check (char_length(title) <= 200),
  body text not null check (char_length(body) between 1 and 10000),
  -- When it happened, in words: "during the war", "summer 1954".
  period text check (char_length(period) <= 120),
  told_by text check (char_length(told_by) <= 120),
  told_on date,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index tree_stories_family on public.tree_stories (family_id);

alter table public.tree_people enable row level security;
alter table public.tree_parents enable row level security;
alter table public.tree_unions enable row level security;
alter table public.tree_stories enable row level security;

create policy "family all" on public.tree_people for all
  using (family_id = (select private.my_family_id()))
  with check (family_id = (select private.my_family_id()));
create policy "family all" on public.tree_parents for all
  using (family_id = (select private.my_family_id()))
  with check (family_id = (select private.my_family_id()));
create policy "family all" on public.tree_unions for all
  using (family_id = (select private.my_family_id()))
  with check (family_id = (select private.my_family_id()));
create policy "family all" on public.tree_stories for all
  using (family_id = (select private.my_family_id()))
  with check (family_id = (select private.my_family_id()));

-- The tree grows on screen while someone dictates to Hem.
alter publication supabase_realtime add table public.tree_people, public.tree_parents, public.tree_unions, public.tree_stories;

-- Portraits. Private bucket, first folder = the family, read through signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tree', 'tree', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "tree family all" on storage.objects for all to authenticated
  using (bucket_id = 'tree' and (storage.foldername(name))[1] = (select private.my_family_id())::text)
  with check (bucket_id = 'tree' and (storage.foldername(name))[1] = (select private.my_family_id())::text);
