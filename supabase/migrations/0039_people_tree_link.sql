-- A contact (`people`: tastes, gifts, how to write to them) can point at the same
-- person in the family tree. Optional: most contacts are friends, and most of the
-- tree are people nobody buys a gift for. Matching by name alone made duplicates.
-- Deleting the contact never touches the tree; removing someone from the tree
-- only clears the link (the column list keeps family_id as it is).
alter table public.people add column tree_person_id uuid;
alter table public.people add constraint people_tree_person
  foreign key (family_id, tree_person_id) references public.tree_people (family_id, id)
  on delete set null (tree_person_id);
create unique index people_tree_person_once on public.people (tree_person_id) where tree_person_id is not null;
