-- Family tree: the album. One photo, everyone who is in it: it then shows on each of their
-- pages. Portraits stay in tree_people.photo_path. Files go to the private `tree` bucket
-- (0038, same policy) at <family_id>/photos/<id>.jpg, with a small copy <id>-s.jpg for the grids.
create table public.tree_photos (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  -- Empty = nobody tagged yet: an old photo is worth keeping before knowing who is in it.
  person_ids uuid[] not null default '{}',
  caption text check (char_length(caption) <= 1000),
  taken public.tree_date,
  place text check (char_length(place) <= 200),
  -- Set = described by Hem, the picture itself still to come: the secret of its one-time link
  -- (/photo/<key>). Emptied when the file arrives; the app only shows photos without one.
  upload_key text unique check (char_length(upload_key) >= 32),
  -- With a link: also make it the portrait of the one person in it.
  as_portrait boolean not null default false,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index tree_photos_family on public.tree_photos (family_id);

alter table public.tree_photos enable row level security;
create policy "family all" on public.tree_photos for all
  using (family_id = (select private.my_family_id()))
  with check (family_id = (select private.my_family_id()));

alter publication supabase_realtime add table public.tree_photos;
