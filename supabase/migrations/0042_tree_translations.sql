-- Family tree: stories, captions and notes in the reader's language. The words as they were
-- told stay where they are; a translation is kept beside them, one per text and language, and
-- made again when the text changes. Only adds: nothing existing is changed.
create table public.tree_translations (
  family_id uuid not null default private.my_family_id() references public.families(id) on delete cascade,
  item_id uuid not null, -- a row of tree_stories, tree_photos or tree_people
  lang text not null check (lang in ('en', 'fr', 'sv')),
  source_hash text not null check (char_length(source_hash) <= 40), -- of the text translated: another one = out of date
  -- {"title": "…", "body": "…"}; null = the text is already in this language.
  fields jsonb,
  created_at timestamptz not null default now(),
  primary key (family_id, item_id, lang)
);

alter table public.tree_translations enable row level security;
create policy "family all" on public.tree_translations for all
  using (family_id = (select private.my_family_id()))
  with check (family_id = (select private.my_family_id()));
grant select, insert, update, delete on public.tree_translations to authenticated, service_role;

-- What is deleted doesn't live on in another language.
create function private.forget_translations() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.tree_translations where family_id = old.family_id and item_id = old.id;
  return old;
end $$;
create trigger forget_translations after delete on public.tree_stories for each row execute function private.forget_translations();
create trigger forget_translations after delete on public.tree_photos for each row execute function private.forget_translations();
create trigger forget_translations after delete on public.tree_people for each row execute function private.forget_translations();
