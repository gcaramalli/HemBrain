-- Family tree photos, part 2: a title, documents of several pages, the stories a photo
-- illustrates, and the original kept as it came. Only adds: nothing existing is changed.
alter table public.tree_photos
  add column if not exists title text check (char_length(title) <= 200),
  add column if not exists kind text not null default 'photo' check (kind in ('photo', 'document')),
  -- Where it comes from: "Andrée's album", "Departmental archives".
  add column if not exists source text check (char_length(source) <= 300),
  -- Like person_ids: no foreign key, so removing a story never touches the photo.
  add column if not exists story_ids uuid[] not null default '{}';
alter table public.tree_photos add constraint tree_photos_family_id_key unique (family_id, id);

-- One row per image. A photo without any is waiting for its image.
create table public.tree_photo_files (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  photo_id uuid not null,
  position int not null default 0, -- the order of the pages
  -- In the private `tree` bucket: <family_id>/photos/<photo_id>/<file_id>/…
  original_path text, -- as it came from the phone; null for photos sent before 0041
  screen_path text not null,
  thumb_path text not null,
  -- When the camera took this picture. Never the date of the scene: these are photos of photos.
  camera_at timestamp,
  created_at timestamptz not null default now(),
  -- The photo is always one of the same family.
  foreign key (family_id, photo_id) references public.tree_photos (family_id, id) on delete cascade
);
create index tree_photo_files_photo on public.tree_photo_files (family_id, photo_id, position);

alter table public.tree_photo_files enable row level security;
create policy "family all" on public.tree_photo_files for all
  using (family_id = (select private.my_family_id()))
  with check (family_id = (select private.my_family_id()));

-- Said aloud: newer Supabase projects no longer open new tables to the API by themselves.
grant select, insert, update, delete on public.tree_photo_files to authenticated, service_role;

alter publication supabase_realtime add table public.tree_photo_files;

-- Photos sent before: their image is already there, list it. Safe to run again.
insert into public.tree_photo_files (family_id, photo_id, screen_path, thumb_path, created_at)
select p.family_id, p.id, p.family_id || '/photos/' || p.id || '.jpg', p.family_id || '/photos/' || p.id || '-s.jpg', p.created_at
from public.tree_photos p
where exists (select 1 from storage.objects o where o.bucket_id = 'tree' and o.name = p.family_id || '/photos/' || p.id || '.jpg')
  and not exists (select 1 from public.tree_photo_files f where f.photo_id = p.id);

-- Originals from an iPhone: up to 25 MB, HEIC included.
update storage.buckets
set file_size_limit = 26214400, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
where id = 'tree';
