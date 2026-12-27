"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFamily } from "./family-context";
import { cameraDate, photoType, shrinkPhoto, UnreadablePhoto } from "@/lib/shrink-photo";
import type { TreePhoto, TreePhotoFile } from "@/lib/types";

const PHOTO = "id, person_ids, story_ids, kind, title, caption, taken, place, source, created_at";
const FILE = "id, photo_id, position, original_path, screen_path, thumb_path";
const MAX_BYTES = 25 * 1024 * 1024;
const STEPS = 4; // read, original, two copies
export const SIGNED_SECONDS = 600;

// Short-lived links to private pictures. New paths are signed as they show up; all of them again
// a little before they run out, while someone is looking, or when they come back to the app.
export function useSigned(paths: string[]): Record<string, string> {
  const { supabase } = useFamily();
  const [links, setLinks] = useState<Record<string, { url: string; at: number }>>({});
  const known = useRef(links);
  const key = [...new Set(paths)].sort().join("\n");
  useEffect(() => {
    if (!key) return;
    let here = true;
    const sign = async () => {
      if (document.visibilityState === "hidden") return;
      const old = Date.now() - (SIGNED_SECONDS - 120) * 1000;
      const list = key.split("\n").filter((p) => !(known.current[p]?.at > old));
      if (!list.length) return;
      const at = Date.now();
      const { data } = await supabase.storage.from("tree").createSignedUrls(list, SIGNED_SECONDS);
      if (!here || !data) return;
      known.current = { ...known.current, ...Object.fromEntries(data.flatMap((x) => (x.path && x.signedUrl ? [[x.path, { url: x.signedUrl, at }]] : []))) };
      setLinks(known.current);
    };
    sign();
    const timer = setInterval(sign, 30_000);
    document.addEventListener("visibilitychange", sign);
    return () => {
      here = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sign);
    };
  }, [supabase, key]);
  return useMemo(() => Object.fromEntries(Object.entries(links).map(([p, l]) => [p, l.url])), [links]);
}

type Fields = Partial<Omit<TreePhoto, "id" | "created_at" | "files">>;
type Job = { file: File; photo: string; position: number; fields: Fields | null }; // fields: null = the photo exists

export type Album = ReturnType<typeof useAlbum>;

// The tree's photos and documents, each tagged with everyone in it, and the way to add to them.
export function useAlbum() {
  const { supabase, family, t } = useFamily();
  const [photos, setPhotos] = useState<TreePhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<Job[]>([]);
  const thumbs = useSigned(photos.flatMap((p) => p.files.map((f) => f.thumb_path)));

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from("tree_photos").select(PHOTO).eq("family_id", family.id).order("created_at", { ascending: false }),
      supabase.from("tree_photo_files").select(FILE).eq("family_id", family.id).order("position").order("created_at"),
    ]);
    const problem = a.error ?? b.error;
    if (problem) return setError(problem.message);
    const files = (b.data ?? []) as TreePhotoFile[];
    setPhotos((a.data ?? []).map((p) => ({ ...p, files: files.filter((f) => f.photo_id === p.id) })) as TreePhoto[]);
  }, [supabase, family.id]);

  useEffect(() => {
    load();
    let timer: ReturnType<typeof setTimeout>;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 400);
    };
    const channel = supabase.channel("tree-photos");
    for (const table of ["tree_photos", "tree_photo_files"]) channel.on("postgres_changes", { event: "*", schema: "public", table }, soon);
    channel.subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [supabase, load]);

  // Straight from the phone to the private bucket: the original as it is, and two copies drawn here.
  async function send(job: Job, step: () => void) {
    const bucket = supabase.storage.from("tree");
    const id = crypto.randomUUID();
    const at = `${family.id}/photos/${job.photo}/${id}`;
    const type = await photoType(job.file);
    if (!type) throw new UnreadablePhoto();
    if (job.file.size > MAX_BYTES) throw new Error(t("It is over 25 MB."));
    const [screen, thumb] = await shrinkPhoto(job.file, 2400, 480);
    const camera_at = cameraDate(new Uint8Array(await job.file.arrayBuffer()));
    step();
    const paths = { original_path: `${at}/original.${type.ext}`, screen_path: `${at}/screen.jpg`, thumb_path: `${at}/thumb.jpg` };
    try {
      for (const [path, body, mime] of [[paths.original_path, job.file, type.mime], [paths.screen_path, screen, "image/jpeg"], [paths.thumb_path, thumb, "image/jpeg"]] as const) {
        // Re-wrapped: a File keeps its own type, which phones leave empty for HEIC.
        const { error } = await bucket.upload(path, new Blob([body], { type: mime }), { contentType: mime });
        if (error) throw error;
        step();
      }
      if (job.fields) {
        const { error } = await supabase.from("tree_photos").upsert({ ...job.fields, id: job.photo, family_id: family.id }, { onConflict: "id", ignoreDuplicates: true });
        if (error) throw error;
      }
      const { error } = await supabase.from("tree_photo_files").insert({ id, family_id: family.id, photo_id: job.photo, position: job.position, camera_at, ...paths });
      if (error) throw error;
      // The one-time link Hem gave for this photo has nothing left to wait for.
      if (!job.fields) await supabase.from("tree_photos").update({ upload_key: null }).eq("id", job.photo).not("upload_key", "is", null);
    } catch (e) {
      await bucket.remove(Object.values(paths)).catch(() => {});
      throw e;
    }
  }

  // One after the other: a phone has neither the memory nor the network for more.
  async function run(jobs: Job[]): Promise<string[]> {
    const made = new Set<string>();
    const lost: Job[] = [];
    let problem: string | null = null;
    setError(null);
    setFailed([]);
    setSending({ done: 0, total: jobs.length * STEPS });
    for (const [i, job] of jobs.entries()) {
      let k = 0;
      try {
        await send(job, () => setSending({ done: i * STEPS + ++k, total: jobs.length * STEPS }));
        made.add(job.photo);
      } catch (e) {
        lost.push(job);
        problem = e instanceof UnreadablePhoto ? t("This photo can't be read. Try another one, or a JPEG.") : `${t("The photo couldn't be sent.")} ${(e as Error).message}`;
      }
      setSending({ done: (i + 1) * STEPS, total: jobs.length * STEPS });
    }
    await load();
    setSending(null);
    setFailed(lost);
    setError(problem);
    return [...made];
  }

  // New ones: a photo per image, or one document whose pages are the images in the order chosen.
  const add = (files: File[], fields: Fields, asPages = false) => {
    const doc = crypto.randomUUID();
    return run(files.map((file, i) => ({ file, photo: asPages ? doc : crypto.randomUUID(), position: asPages ? i : 0, fields: { ...fields, kind: asPages ? "document" : "photo" } })));
  };
  const addPages = (photo: TreePhoto, files: File[]) => {
    const next = Math.max(-1, ...photo.files.map((f) => f.position)) + 1;
    return run(files.map((file, i) => ({ file, photo: photo.id, position: next + i, fields: null })));
  };

  async function update(id: string, fields: Fields): Promise<string | null> {
    const { error } = await supabase.from("tree_photos").update(fields).eq("id", id);
    if (!error) setPhotos((all) => all.map((p) => (p.id === id ? { ...p, ...fields } : p)));
    return error?.message ?? null;
  }

  const dropFiles = (files: TreePhotoFile[]) => supabase.storage.from("tree").remove(files.flatMap((f) => [f.original_path, f.screen_path, f.thumb_path].filter((x) => x !== null)));

  async function remove(photo: TreePhoto): Promise<string | null> {
    const { error } = await supabase.from("tree_photos").delete().eq("id", photo.id);
    if (error) return error.message;
    setPhotos((all) => all.filter((p) => p.id !== photo.id));
    if (photo.files.length) await dropFiles(photo.files);
    return null;
  }

  async function removePage(file: TreePhotoFile): Promise<string | null> {
    const { error } = await supabase.from("tree_photo_files").delete().eq("id", file.id);
    if (error) return error.message;
    await dropFiles([file]);
    await load();
    return null;
  }

  // One place earlier. Pages are numbered again, so the order holds whatever the numbers were.
  async function pageEarlier(photo: TreePhoto, i: number): Promise<string | null> {
    const files = [...photo.files];
    [files[i - 1], files[i]] = [files[i], files[i - 1]];
    for (const [position, f] of files.entries()) {
      if (f.position === position) continue;
      const { error } = await supabase.from("tree_photo_files").update({ position }).eq("id", f.id);
      if (error) return error.message;
    }
    await load();
    return null;
  }

  return { photos, thumbs, error, sending, failed, retry: () => run(failed), add, addPages, update, remove, removePage, pageEarlier };
}
