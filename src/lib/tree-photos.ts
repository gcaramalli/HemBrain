import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// Photos described through the connector, whose file comes afterwards through a one-time link:
// Claude can't hand a chat attachment to a personal connector. Whoever has the link can add
// that one picture, nothing else, and only once.
export const PHOTO_LINK_HOURS = 24;

export const treePhotoPath = (family: string, id: string, small = false) => `${family}/photos/${id}${small ? "-s" : ""}.jpg`;

export async function awaitedPhoto(key: string) {
  if (!/^[\w-]{32}$/.test(key)) return null;
  const { data } = await createAdminClient()
    .from("tree_photos")
    .select("id, family_id, person_ids, caption, as_portrait, created_by")
    .eq("upload_key", key)
    .gt("created_at", new Date(Date.now() - PHOTO_LINK_HOURS * 3600e3).toISOString())
    .maybeSingle();
  return data;
}

// Redrawn at our sizes: upright, and without what the phone hid inside (where it was taken).
// Throws when it isn't a picture we can read.
async function redraw(file: Buffer, size: number) {
  const { default: sharp } = await import("sharp"); // only when a picture comes in
  return sharp(file, { limitInputPixels: 100e6 }).rotate().resize(size, size, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 85 }).toBuffer();
}

export async function receivePhoto(key: string, file: Buffer): Promise<"ok" | "gone" | "unreadable"> {
  const photo = await awaitedPhoto(key);
  if (!photo) return "gone";
  let sizes: Buffer[];
  try {
    sizes = await Promise.all([2000, 480, 800].map((s) => redraw(file, s)));
  } catch {
    return "unreadable";
  }
  const db = createAdminClient();
  const bucket = db.storage.from("tree");
  const put = async (path: string, body: Buffer) => {
    const { error } = await bucket.upload(path, body, { contentType: "image/jpeg", upsert: true });
    if (error) throw error;
  };
  const paths = { screen_path: treePhotoPath(photo.family_id, photo.id), thumb_path: treePhotoPath(photo.family_id, photo.id, true) };
  await Promise.all([put(paths.screen_path, sizes[0]), put(paths.thumb_path, sizes[1])]);
  const listed = await db.from("tree_photo_files").insert({ family_id: photo.family_id, photo_id: photo.id, ...paths });
  if (listed.error) throw listed.error;
  const { error } = await db.from("tree_photos").update({ upload_key: null }).eq("id", photo.id).eq("family_id", photo.family_id);
  if (error) throw error;

  // Its own copy: deleting the photo from the album leaves the portrait, and the other way round.
  const person = photo.as_portrait && photo.person_ids.length === 1 ? photo.person_ids[0] : null;
  if (person) {
    const { data: before } = await db.from("tree_people").select("photo_path").eq("id", person).eq("family_id", photo.family_id).maybeSingle();
    if (before) {
      const path = `${photo.family_id}/${person}/${crypto.randomUUID()}.jpg`;
      await put(path, sizes[2]);
      const { error } = await db.from("tree_people").update({ photo_path: path }).eq("id", person).eq("family_id", photo.family_id);
      if (error) throw error;
      if (before.photo_path) await bucket.remove([before.photo_path]);
    }
  }
  return "ok";
}
