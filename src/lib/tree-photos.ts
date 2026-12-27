import "server-only";
import { randomBytes } from "node:crypto";
import { cameraDate } from "@/lib/shrink-photo";
import { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;

// Photos described through the connector, whose file comes afterwards: Claude can't hand a chat
// attachment to a personal connector. It gets a secret address to send the picture to, for that
// one photo and for a day; or the user adds the image in the app, signed in.
export const PHOTO_LINK_HOURS = 24;

// The end of its life (seconds, in hex), then the secret: a photo can wait for months and get a new one.
export const newPhotoKey = () => Math.floor(Date.now() / 1000 + PHOTO_LINK_HOURS * 3600).toString(16) + randomBytes(24).toString("base64url");

async function awaitedPhoto(key: string) {
  if (!/^[0-9a-f]{8}[\w-]{32}$/.test(key) || parseInt(key.slice(0, 8), 16) * 1000 < Date.now()) return null;
  const { data } = await createAdminClient().from("tree_photos").select("id, family_id, person_ids, as_portrait").eq("upload_key", key).maybeSingle();
  return data;
}

// Redrawn at our sizes: upright, and without what the phone hid inside (where it was taken).
// Throws when it isn't a picture we can read.
async function redraw(file: Buffer, size: number) {
  const { default: sharp } = await import("sharp"); // only when a picture comes in
  return sharp(file, { limitInputPixels: 100e6 }).rotate().resize(size, size, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 85 }).toBuffer();
}

// The person's portrait: its own copy, so deleting the photo from the album leaves it, and the other way round.
export async function setPortrait(db: Db, family: string, person: string, picture: Buffer) {
  const { data: before } = await db.from("tree_people").select("photo_path").eq("id", person).eq("family_id", family).maybeSingle();
  if (!before) return;
  const bucket = db.storage.from("tree");
  const path = `${family}/${person}/${crypto.randomUUID()}.jpg`;
  const up = await bucket.upload(path, await redraw(picture, 800), { contentType: "image/jpeg" });
  if (up.error) throw up.error;
  const { error } = await db.from("tree_people").update({ photo_path: path }).eq("id", person).eq("family_id", family);
  if (error) throw error;
  if (before.photo_path) await bucket.remove([before.photo_path]);
}

const ORIGINALS: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp" };

// One image of a photo or document: page `page` of `of`. The address works until all are in;
// the same page sent twice counts once, so Claude can safely try again.
export async function receivePhoto(key: string, file: Buffer, page = 1, of = 1): Promise<"ok" | "gone" | "unreadable"> {
  const photo = await awaitedPhoto(key);
  if (!photo) return "gone";
  const db = createAdminClient();
  const family_id = photo.family_id;
  const pages = async () => {
    const { data, error } = await db.from("tree_photo_files").select("position").eq("family_id", family_id).eq("photo_id", photo.id);
    if (error) throw error;
    return new Set(data.map((f) => f.position));
  };
  if (!(await pages()).has(page - 1)) {
    let screen: Buffer, thumb: Buffer, format: string | undefined;
    try {
      const { default: sharp } = await import("sharp");
      format = (await sharp(file).metadata()).format;
      [screen, thumb] = await Promise.all([redraw(file, 2400), redraw(file, 480)]);
    } catch {
      return "unreadable";
    }
    const bucket = db.storage.from("tree");
    const id = crypto.randomUUID();
    const at = `${family_id}/photos/${photo.id}/${id}`;
    const ext = format && ORIGINALS[format];
    const paths = { original_path: ext ? `${at}/original.${ext}` : null, screen_path: `${at}/screen.jpg`, thumb_path: `${at}/thumb.jpg` };
    const put = async (path: string, body: Buffer, contentType: string) => {
      const { error } = await bucket.upload(path, body, { contentType });
      if (error) throw error;
    };
    try {
      await Promise.all([ext && put(paths.original_path!, file, `image/${format}`), put(paths.screen_path, screen, "image/jpeg"), put(paths.thumb_path, thumb, "image/jpeg")]);
      const { error } = await db.from("tree_photo_files").insert({ id, family_id, photo_id: photo.id, position: page - 1, camera_at: cameraDate(file), ...paths });
      if (error) throw error;
    } catch (e) {
      await bucket.remove([`${at}/screen.jpg`, `${at}/thumb.jpg`, ...(paths.original_path ? [paths.original_path] : [])]).catch(() => {});
      throw e;
    }
    if (page === 1 && photo.as_portrait && photo.person_ids.length === 1) await setPortrait(db, family_id, photo.person_ids[0], file);
  }
  if ((await pages()).size >= of) {
    const { error } = await db.from("tree_photos").update({ upload_key: null }).eq("id", photo.id).eq("family_id", family_id);
    if (error) throw error;
  }
  return "ok";
}
