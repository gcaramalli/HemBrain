"use client";

import { ImagePlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ConfirmButton } from "./confirm-button";
import { useFamily } from "./family-context";
import { TreeFace } from "./tree-person";
import { dateInput, lifespan, parseTreeDate, treeDateText, treeName, type TreeIndex } from "@/lib/family-tree";
import { matches } from "@/lib/people";
import { shrinkPhoto, UnreadablePhoto } from "@/lib/shrink-photo";
import type { TreePerson, TreePhoto } from "@/lib/types";

const COLUMNS = "id, person_ids, caption, taken, place, created_at";
const SIGNED = 6 * 3600;

export type Album = ReturnType<typeof useAlbum>;

// The tree's photos, each tagged with everyone who is in it.
export function useAlbum() {
  const { supabase, family, t } = useFamily();
  const [photos, setPhotos] = useState<TreePhoto[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0); // photos still being sent
  const path = useCallback((id: string, small = false) => `${family.id}/photos/${id}${small ? "-s" : ""}.jpg`, [family.id]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("tree_photos").select(COLUMNS).eq("family_id", family.id).is("upload_key", null).order("created_at", { ascending: false });
    if (error) return setError(error.message);
    setPhotos((data ?? []) as TreePhoto[]);
  }, [supabase, family.id]);

  useEffect(() => {
    load();
    let timer: ReturnType<typeof setTimeout>;
    const channel = supabase
      .channel("tree-photos")
      .on("postgres_changes", { event: "*", schema: "public", table: "tree_photos" }, () => {
        clearTimeout(timer);
        timer = setTimeout(load, 400);
      })
      .subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [supabase, load]);

  // Signed links to the small copies, asked again only when the set changes.
  const ids = photos.map((p) => p.id).sort().join("\n");
  useEffect(() => {
    if (!ids) return;
    const list = ids.split("\n");
    supabase.storage
      .from("tree")
      .createSignedUrls(list.map((id) => path(id, true)), SIGNED)
      .then(({ data }) => setThumbs(Object.fromEntries((data ?? []).flatMap((x, i) => (x.signedUrl ? [[list[i], x.signedUrl]] : [])))));
  }, [supabase, ids, path]);

  // Sends the files one by one, tagged with `people`. Returns the ids of those that made it.
  async function add(files: File[], people: string[]) {
    const made: string[] = [];
    let problem: string | null = null;
    const bucket = supabase.storage.from("tree");
    setError(null);
    setLeft(files.length);
    for (const [i, file] of files.entries()) {
      const id = crypto.randomUUID();
      const both = [path(id), path(id, true)];
      try {
        const [large, small] = await shrinkPhoto(file, 2000, 480);
        for (const [k, blob] of [large, small].entries()) {
          const { error } = await bucket.upload(both[k], blob, { contentType: "image/jpeg" });
          if (error) throw error;
        }
        const { error } = await supabase.from("tree_photos").insert({ id, family_id: family.id, person_ids: people });
        if (error) throw error;
        made.push(id);
      } catch (e) {
        // Which one of the two it is changes what to do about it.
        problem = e instanceof UnreadablePhoto ? t("This photo can't be read. Try another one, or a JPEG.") : `${t("The photo couldn't be sent.")} ${(e as Error).message}`;
        await bucket.remove(both).catch(() => {});
      }
      setLeft(files.length - i - 1);
    }
    await load();
    setError(problem);
    return made;
  }

  async function update(id: string, fields: Partial<TreePhoto>): Promise<string | null> {
    const { error } = await supabase.from("tree_photos").update(fields).eq("id", id);
    if (!error) setPhotos((all) => all.map((p) => (p.id === id ? { ...p, ...fields } : p)));
    return error?.message ?? null;
  }

  async function remove(id: string): Promise<string | null> {
    const { error } = await supabase.from("tree_photos").delete().eq("id", id);
    if (error) return error.message;
    setPhotos((all) => all.filter((p) => p.id !== id));
    await supabase.storage.from("tree").remove([path(id), path(id, true)]);
    return null;
  }

  const open = useCallback(async (id: string) => (await supabase.storage.from("tree").createSignedUrl(path(id), SIGNED)).data?.signedUrl ?? null, [supabase, path]);
  return { photos, thumbs, error, left, add, update, remove, open };
}

// Small copies side by side, and the way to add more. `people` = who new ones are tagged with.
export function PhotoGrid({ album, photos, people, onOpen }: { album: Album; photos: TreePhoto[]; people: string[]; onOpen: (id: string) => void }) {
  const { t } = useFamily();
  const sending = album.left > 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-2">
        <label className={`grid aspect-square place-items-center rounded-2xl border-2 border-dashed border-border p-2 text-center text-sm text-muted ${sending ? "" : "cursor-pointer"}`}>
          <span className="flex flex-col items-center gap-1.5">
            <ImagePlus size={24} />
            <span role="status">{sending ? t("{n} to send…", { n: album.left }) : t("Add photos")}</span>
          </span>
          <input
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            disabled={sending}
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = ""; // the same photo can be picked again
              if (!files.length) return;
              const made = await album.add(files, people);
              // A single one: straight to who else is in it.
              if (made.length === 1) onOpen(made[0]);
            }}
          />
        </label>
        {photos.map((p) => (
          <button key={p.id} onClick={() => onOpen(p.id)} aria-label={p.caption ?? t("Photo")} className="relative aspect-square overflow-hidden rounded-2xl bg-accent-soft">
            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise */}
            {album.thumbs[p.id] && <img src={album.thumbs[p.id]} alt="" loading="lazy" className="h-full w-full object-cover" />}
            {p.person_ids.length === 0 && <span className="absolute inset-x-1 bottom-1 truncate rounded-full bg-foreground px-2 py-1 text-xs font-semibold leading-none text-background">{t("Who is it?")}</span>}
          </button>
        ))}
      </div>
      {album.error && <p className="text-sm text-danger">{album.error}</p>}
    </div>
  );
}

// One photo: who is in it (tap to go to them), and what we know about it.
export function PhotoDetail({
  photo,
  album,
  people,
  ix,
  portraits,
  paint,
  onPerson,
  onClose,
}: {
  photo: TreePhoto;
  album: Album;
  people: TreePerson[];
  ix: TreeIndex;
  portraits: Record<string, string>;
  paint: (id: string) => string | undefined;
  onPerson: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useFamily();
  const [url, setUrl] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [d, setD] = useState({ caption: photo.caption ?? "", taken: dateInput(photo.taken), place: photo.place ?? "" });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { open } = album;
  useEffect(() => {
    let here = true;
    open(photo.id).then((x) => here && setUrl(x));
    return () => void (here = false);
  }, [open, photo.id]);

  const tagged = photo.person_ids.map((id) => ix.byId.get(id)).filter((p): p is TreePerson => !!p);
  // Before typing: the close family of those already there, most likely in the photo too.
  const offered = useMemo(() => {
    const free = (p: TreePerson) => !photo.person_ids.includes(p.id) && !!(p.first_names || p.last_name || p.married_name);
    if (q.trim()) return people.filter((p) => free(p) && matches([treeName(p), p.married_name, p.nickname].join(" "), q)).slice(0, 12);
    const near = photo.person_ids.flatMap((id) => [...ix.partners(id), ...ix.children(id), ...ix.siblings(id), ...ix.parents(id)]);
    return [...new Set(near.length ? near : people)].filter(free).slice(0, 8);
  }, [q, people, ix, photo.person_ids]);

  const tag = async (person_ids: string[]) => {
    setBusy(true);
    setMessage(await album.update(photo.id, { person_ids }));
    setBusy(false);
    setQ("");
  };
  const shown = [photo.taken && treeDateText(photo.taken, t), photo.place].filter(Boolean).join(", ");
  const src = url ?? album.thumbs[photo.id];

  return (
    <div className="flex flex-col gap-5">
      <figure className="flex flex-col gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise */}
        {src ? <img src={src} alt={photo.caption ?? ""} className="max-h-[60dvh] w-full rounded-2xl bg-accent-soft object-contain" /> : <div className="aspect-[4/3] rounded-2xl bg-accent-soft" />}
        {(photo.caption || shown) && (
          <figcaption>
            {photo.caption && <span className="block whitespace-pre-wrap">{photo.caption}</span>}
            {shown && <span className="block text-sm text-muted">{shown}</span>}
          </figcaption>
        )}
      </figure>

      <section className="flex flex-col gap-2.5">
        <h3 className="eyebrow">{t("In this photo")}</h3>
        {tagged.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {tagged.map((p) => (
              <span key={p.id} className="flex min-h-11 max-w-full items-center rounded-full bg-accent-soft">
                <button onClick={() => onPerson(p.id)} className="flex min-w-0 items-center gap-2 py-1 pl-1 text-left">
                  <TreeFace person={p} url={p.photo_path ? portraits[p.photo_path] : undefined} color={paint(p.id)} size={36} />
                  <span className="truncate text-sm font-medium">{treeName(p)}</span>
                </button>
                <button className="grid h-11 w-10 shrink-0 place-items-center text-muted" disabled={busy} aria-label={t("Remove {name} from this photo", { name: treeName(p) })} onClick={() => tag(photo.person_ids.filter((x) => x !== p.id))}>✕</button>
              </span>
            ))}
          </div>
        )}
        <input className="input" placeholder={tagged.length ? t("Who else? Search a name…") : t("Who is it? Search a name…")} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          {offered.map((p) => (
            <button key={p.id} className="chip-toggle" disabled={busy} onClick={() => tag([...photo.person_ids, p.id])}>
              + {treeName(p)}
              {lifespan(p) && <span className="text-muted">{lifespan(p)}</span>}
            </button>
          ))}
          {q.trim() && offered.length === 0 && <p className="text-sm text-muted">{t("Nobody matches.")}</p>}
        </div>
      </section>

      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const taken = d.taken.trim() ? parseTreeDate(d.taken) : null;
          if (d.taken.trim() && !taken) return setMessage(t("Write the date as 1932, 05/1932, 14/05/1932 or ~1932."));
          setBusy(true);
          setMessage((await album.update(photo.id, { caption: d.caption.trim() || null, taken, place: d.place.trim() || null })) ?? t("Saved"));
          setBusy(false);
        }}
      >
        <label className="block">
          <span className="label">{t("What is happening, who is where")}</span>
          <textarea className="input" rows={2} maxLength={1000} value={d.caption} onChange={(e) => setD({ ...d, caption: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="label">{t("When (1932, ~1932…)")}</span><input className="input" maxLength={40} value={d.taken} onChange={(e) => setD({ ...d, taken: e.target.value })} /></label>
          <label className="block"><span className="label">{t("Place")}</span><input className="input" maxLength={200} value={d.place} onChange={(e) => setD({ ...d, place: e.target.value })} /></label>
        </div>
        {message && <p role="status" className="text-sm">{message}</p>}
        <button className="btn" disabled={busy}>{t("Save")}</button>
      </form>

      <ConfirmButton
        className="btn-ghost self-start"
        armed={t("Tap again to delete")}
        onConfirm={async () => {
          const problem = await album.remove(photo.id);
          if (problem) setMessage(problem);
          else onClose();
        }}
      >
        {t("Delete this photo")}
      </ConfirmButton>
    </div>
  );
}
