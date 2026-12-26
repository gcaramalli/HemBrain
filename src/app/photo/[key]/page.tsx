import type { Metadata } from "next";
import { PhotoDrop } from "./photo-drop";
import { treeName } from "@/lib/family-tree";
import { isLocale } from "@/lib/i18n";
import { createAdminClient } from "@/lib/supabase/admin";
import { awaitedPhoto } from "@/lib/tree-photos";
import type { TreePerson } from "@/lib/types";

export const metadata: Metadata = { title: "Hembrain", robots: { index: false }, referrer: "no-referrer" };

// Public: the one-time link Hem gives for a photo it has already described. Often opened
// from the Claude app, where nobody is signed in to Hembrain.
export default async function PhotoPage({ params }: PageProps<"/photo/[key]">) {
  const photo = await awaitedPhoto((await params).key);
  const db = createAdminClient();
  const [people, profile] = await Promise.all([
    photo?.person_ids.length ? db.from("tree_people").select("id, first_names, last_name, married_name, nickname").eq("family_id", photo.family_id).in("id", photo.person_ids) : null,
    photo?.created_by ? db.from("profiles").select("locale").eq("id", photo.created_by).maybeSingle() : null,
  ]);
  const locale = profile?.data?.locale;
  return <PhotoDrop ready={!!photo} caption={photo?.caption ?? null} names={((people?.data ?? []) as TreePerson[]).map(treeName)} locale={isLocale(locale) ? locale : null} />;
}
