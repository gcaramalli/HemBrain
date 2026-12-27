"use client";

import { ArrowLeft, FileText, ImagePlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmButton } from "./confirm-button";
import { useFamily } from "./family-context";
import { PhotoViewer } from "./photo-viewer";
import { TreeFace } from "./tree-person";
import type { Album } from "./use-album";
import { SeeOriginal, TranslatingNote, type Translations } from "./use-translations";
import { dateInput, lifespan, parseTreeDate, treeDateText, treeName, type TreeIndex } from "@/lib/family-tree";
import { matches } from "@/lib/people";
import { storyPreview } from "@/lib/tree-stories";
import type { TreePerson, TreePhoto, TreeStory } from "@/lib/types";

// HEIC named on purpose: otherwise an iPhone sends a converted copy instead of the original.
const ACCEPT = "image/*,image/heic,image/heif";

export const photoName = (p: TreePhoto, t: ReturnType<typeof useFamily>["t"]) => p.title ?? p.caption ?? (p.kind === "document" ? t("Document") : t("Photo"));

function FilePick({ label, disabled, className, onFiles }: { label: React.ReactNode; disabled?: boolean; className: string; onFiles: (files: File[]) => void }) {
  return (
    <label className={`${className} ${disabled ? "opacity-60" : "cursor-pointer"} focus-within:outline-2 focus-within:outline-offset-2`}>
      {label}
      <input
        type="file"
        accept={ACCEPT}
        multiple
        className="sr-only"
        disabled={disabled}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = ""; // the same photo can be picked again
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}

// What is being sent, and what couldn't be.
export function SendStatus({ album }: { album: Album }) {
  const { t } = useFamily();
  const { sending, failed, error } = album;
  if (!sending && !error) return null;
  return (
    <div role="status" className="flex flex-col gap-2 text-sm">
      {sending && (
        <>
          <span className="text-muted">{t("Sending… keep the app open.")}</span>
          <progress className="h-2 w-full accent-foreground" value={sending.done} max={sending.total} aria-label={t("Sending… keep the app open.")} />
        </>
      )}
      {!sending && error && <span className="text-danger">{failed.length > 1 ? t("{n} photos weren't sent.", { n: failed.length }) : ""} {error}</span>}
      {!sending && failed.length > 0 && <button className="btn-ghost self-start" onClick={album.retry}>{t("Try again")}</button>}
    </div>
  );
}

// Small copies side by side, and the way to add more. `fields` = what new ones start with
// (who is in them, the story they illustrate); onAdded = the new ones, to describe.
export function PhotoGrid({ album, tr, photos, fields, onOpen, onAdded }: { album: Album; tr: Translations; photos: TreePhoto[]; fields: Partial<Pick<TreePhoto, "person_ids" | "story_ids">>; onOpen: (id: string) => void; onAdded: (ids: string[]) => void }) {
  const { t } = useFamily();
  const [chosen, setChosen] = useState<File[] | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  async function add(files: File[], asPages: boolean) {
    setChosen(null);
    const ids = await album.add(files, fields, asPages);
    if (here.current && ids.length) onAdded(ids); // gone to another page meanwhile: don't pull them back
  }
  return (
    <div className="flex flex-col gap-2.5">
      <div className="grid grid-cols-3 gap-2">
        <FilePick
          disabled={!!album.sending}
          className="grid aspect-square place-items-center rounded-2xl border-2 border-dashed border-border p-2 text-center text-sm text-muted"
          label={<span className="flex flex-col items-center gap-1.5"><ImagePlus size={24} />{t("Add photos")}</span>}
          onFiles={(files) => (files.length > 1 ? setChosen(files) : add(files, false))}
        />
        {photos.map((p) => <PhotoTile key={p.id} photo={tr.photo(p)} album={album} onOpen={() => onOpen(p.id)} />)}
      </div>
      {chosen && (
        <div className="flex flex-col gap-2 rounded-2xl bg-accent-soft p-3">
          <p className="text-sm font-semibold">{t("These {n} images are…", { n: chosen.length })}</p>
          <button className="btn" onClick={() => add(chosen, false)}>{t("{n} different photos", { n: chosen.length })}</button>
          <button className="btn-ghost" onClick={() => add(chosen, true)}>{t("The pages of one document")}</button>
          <button className="min-h-11 text-sm text-muted" onClick={() => setChosen(null)}>{t("Cancel")}</button>
        </div>
      )}
      <SendStatus album={album} />
    </div>
  );
}

function PhotoTile({ photo: p, album, onOpen }: { photo: TreePhoto; album: Album; onOpen: () => void }) {
  const { t } = useFamily();
  const url = p.files[0] && album.thumbs[p.files[0].thumb_path];
  const badge = "absolute rounded-full bg-foreground px-2 py-1 text-xs font-semibold leading-none text-background";
  return (
    <button onClick={onOpen} aria-label={photoName(p, t)} className="relative aspect-square overflow-hidden rounded-2xl bg-accent-soft">
      {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise */}
      {url && <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />}
      {!p.files.length && <span className="line-clamp-4 px-2 text-xs text-muted">{photoName(p, t)}</span>}
      {p.files.length > 1 && <span className={`${badge} right-1 top-1 flex items-center gap-1`}><FileText size={12} />{p.files.length}</span>}
      {!p.files.length ? <span className={`${badge} inset-x-1 bottom-1 truncate`}>{t("No image yet")}</span> : !p.person_ids.length && p.kind === "photo" ? <span className={`${badge} inset-x-1 bottom-1 truncate`}>{t("Who is it?")}</span> : null}
    </button>
  );
}

// Everything in the album, those waiting for their image first.
export function PhotosTab({ album, tr, onOpen, onAdded }: { album: Album; tr: Translations; onOpen: (id: string) => void; onAdded: (ids: string[]) => void }) {
  const { t } = useFamily();
  const waiting = album.photos.filter((p) => !p.files.length);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">{t("Tag everyone in a photo: it then shows on each of their pages.")}</p>
      {waiting.length > 0 && (
        <section className="card flex flex-col gap-1">
          <h2 className="eyebrow">{t("Waiting for their image")} · {waiting.length}</h2>
          {waiting.map((p) => (
            <div key={p.id} className="flex items-center gap-3 border-b border-border py-2 last:border-0">
              <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(p.id)}>
                <span className="line-clamp-2 font-medium leading-snug">{photoName(tr.photo(p), t)}</span>
                {p.taken && <span className="block text-sm text-muted">{treeDateText(p.taken, t)}</span>}
              </button>
              <FilePick className="btn shrink-0 text-sm" disabled={!!album.sending} label={t("Add the image")} onFiles={async (files) => { await album.addPages(p, files); }} />
            </div>
          ))}
        </section>
      )}
      <PhotoGrid album={album} tr={tr} photos={album.photos.filter((p) => p.files.length)} fields={{}} onOpen={onOpen} onAdded={onAdded} />
    </div>
  );
}

// One photo or document: its pages, who is in it, the stories it illustrates, what we know about it.
export function PhotoDetail({
  photo,
  album,
  tr,
  people,
  stories,
  ix,
  portraits,
  paint,
  fresh,
  left,
  onPerson,
  onNext,
  onClose,
}: {
  photo: TreePhoto;
  album: Album;
  tr: Translations;
  people: TreePerson[];
  stories: TreeStory[];
  ix: TreeIndex;
  portraits: Record<string, string>;
  paint: (id: string) => string | undefined;
  fresh: boolean; // just added: its details are open, to fill in
  left: number; // others just added, still to describe
  onPerson: (id: string) => void;
  onNext: () => void;
  onClose: () => void;
}) {
  const { t } = useFamily();
  const [viewing, setViewing] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [d, setD] = useState({ title: photo.title ?? "", caption: photo.caption ?? "", taken: dateInput(photo.taken), place: photo.place ?? "", source: photo.source ?? "" });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tagged = photo.person_ids.map((id) => ix.byId.get(id)).filter((p): p is TreePerson => !!p);
  // Before typing: the close family of those already there, most likely in the photo too.
  const offered = useMemo(() => {
    const free = (p: TreePerson) => !photo.person_ids.includes(p.id) && !!(p.first_names || p.last_name || p.married_name);
    if (q.trim()) return people.filter((p) => free(p) && matches([treeName(p), p.married_name, p.nickname].join(" "), q)).slice(0, 12);
    const near = photo.person_ids.flatMap((id) => [...ix.partners(id), ...ix.children(id), ...ix.siblings(id), ...ix.parents(id)]);
    return [...new Set(near.length ? near : people)].filter(free).slice(0, 8);
  }, [q, people, ix, photo.person_ids]);
  const linked = stories.filter((s) => photo.story_ids.includes(s.id));
  const about = (s: TreeStory) => s.person_ids.some((id) => photo.person_ids.includes(id));
  const others = stories.filter((s) => !photo.story_ids.includes(s.id)).sort((a, b) => Number(about(b)) - Number(about(a)));

  const doing = async (work: Promise<string | null>) => {
    setBusy(true);
    const problem = await work;
    setMessage(problem);
    setBusy(false);
    return problem;
  };
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const taken = d.taken.trim() ? parseTreeDate(d.taken) : null;
    if (d.taken.trim() && !taken) return setMessage(t("Write the date as 1932, 05/1932, 14/05/1932 or ~1932."));
    const own = (x: string) => x.trim() || null;
    const problem = await doing(album.update(photo.id, { title: own(d.title), caption: own(d.caption), taken, place: own(d.place), source: own(d.source) }));
    if (problem) return;
    if (left > 0) onNext();
    else setMessage(t("Saved"));
  }
  const field = (k: keyof typeof d, label: string, max: number) => (
    <label className="block">
      <span className="label">{label}</span>
      <input className="input" maxLength={max} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
    </label>
  );
  const read = tr.photo(photo); // to read; the form edits photo
  const shown = [photo.taken && treeDateText(photo.taken, t), photo.place, read.source].filter(Boolean).join(" · ");

  return (
    <div className="flex flex-col gap-5">
      <figure className="flex flex-col gap-2">
        {photo.files.length > 0 ? (
          <div className="-mx-5 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5">
            {photo.files.map((f, i) => (
              <button key={f.id} onClick={() => setViewing(i)} aria-label={t("Full screen")} className={`shrink-0 snap-center overflow-hidden rounded-2xl bg-accent-soft ${photo.files.length > 1 ? "w-[82%]" : "w-full"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise */}
                {album.thumbs[f.thumb_path] && <img src={album.thumbs[f.thumb_path]} alt="" className="h-72 w-full object-contain" />}
              </button>
            ))}
          </div>
        ) : (
          <FilePick
            disabled={!!album.sending}
            className="grid h-44 place-items-center rounded-2xl border-2 border-dashed border-border text-center"
            label={<span className="flex flex-col items-center gap-2 font-semibold"><ImagePlus size={28} />{t("Add the image")}</span>}
            onFiles={(files) => album.addPages(photo, files)}
          />
        )}
        <SendStatus album={album} />
        {(read.caption || shown) && (
          <figcaption>
            {read.caption && <span className="block whitespace-pre-wrap">{read.caption}</span>}
            {shown && <span className="block text-sm text-muted">{shown}</span>}
          </figcaption>
        )}
        <SeeOriginal tr={tr} item={{ kind: "photo", row: photo }} />
        <TranslatingNote tr={tr} />
      </figure>
      {viewing !== null && <PhotoViewer files={photo.files} start={viewing} title={photoName(photo, t)} thumbs={album.thumbs} onClose={() => setViewing(null)} />}

      <section className="flex flex-col gap-2.5">
        <h3 className="eyebrow">{photo.kind === "document" ? t("Who it is about") : t("In this photo")}</h3>
        {tagged.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {tagged.map((p) => (
              <span key={p.id} className="flex min-h-11 max-w-full items-center rounded-full bg-accent-soft">
                <button onClick={() => onPerson(p.id)} className="flex min-w-0 items-center gap-2 py-1 pl-1 text-left">
                  <TreeFace person={p} url={p.photo_path ? portraits[p.photo_path] : undefined} color={paint(p.id)} size={36} />
                  <span className="truncate text-sm font-medium">{treeName(p)}</span>
                </button>
                <button className="grid h-11 w-10 shrink-0 place-items-center text-muted" disabled={busy} aria-label={t("Remove {name} from this photo", { name: treeName(p) })} onClick={() => doing(album.update(photo.id, { person_ids: photo.person_ids.filter((x) => x !== p.id) }))}>✕</button>
              </span>
            ))}
          </div>
        )}
        <input className="input" placeholder={tagged.length ? t("Who else? Search a name…") : t("Who is it? Search a name…")} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          {offered.map((p) => (
            <button key={p.id} className="chip-toggle" disabled={busy} onClick={() => { setQ(""); doing(album.update(photo.id, { person_ids: [...photo.person_ids, p.id] })); }}>
              + {treeName(p)}
              {lifespan(p) && <span className="text-muted">{lifespan(p)}</span>}
            </button>
          ))}
          {q.trim() && offered.length === 0 && <p className="text-sm text-muted">{t("Nobody matches.")}</p>}
        </div>
      </section>

      <section className="flex flex-col gap-2.5">
        <h3 className="eyebrow">{t("Stories it illustrates")}</h3>
        {linked.map((s) => (
          <div key={s.id} className="flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-accent-soft pl-4">
            <span className="min-w-0 truncate text-sm font-medium">{storyPreview(tr.story(s)).title}</span>
            <button className="grid h-11 w-10 shrink-0 place-items-center text-muted" disabled={busy} aria-label={t("Unlink")} onClick={() => doing(album.update(photo.id, { story_ids: photo.story_ids.filter((x) => x !== s.id) }))}>✕</button>
          </div>
        ))}
        {others.length > 0 && (
          <select className="input" value="" disabled={busy} aria-label={t("Link a story…")} onChange={(e) => doing(album.update(photo.id, { story_ids: [...photo.story_ids, e.target.value] }))}>
            <option value="">{t("Link a story…")}</option>
            {others.map((s) => <option key={s.id} value={s.id}>{storyPreview(tr.story(s)).title}</option>)}
          </select>
        )}
      </section>

      <details open={fresh || undefined}>
        <summary className="cursor-pointer text-sm font-semibold">{t("Title, date and details")}</summary>
        <form className="mt-3 flex flex-col gap-3" onSubmit={save}>
          <div className="flex gap-2">
            {(["photo", "document"] as const).map((k) => (
              <button type="button" key={k} aria-pressed={photo.kind === k} disabled={busy} onClick={() => doing(album.update(photo.id, { kind: k }))} className={`chip-toggle ${photo.kind === k ? "chip-on" : ""}`}>
                {k === "photo" ? t("Photo") : t("Document")}
              </button>
            ))}
          </div>
          {field("title", t("Title"), 200)}
          <div className="grid grid-cols-2 gap-3">
            {field("taken", t("When (1932, ~1932…)"), 40)}
            {field("place", t("Place"), 200)}
          </div>
          <label className="block">
            <span className="label">{t("What is happening, who is where")}</span>
            <textarea className="input" rows={2} maxLength={1000} value={d.caption} onChange={(e) => setD({ ...d, caption: e.target.value })} />
          </label>
          {field("source", t("Where it comes from (an album, archives…)"), 300)}
          <button className="btn" disabled={busy}>{left > 0 ? t("Save, then the next one ({n} left)", { n: left }) : t("Save")}</button>
        </form>
      </details>
      {message && <p role="status" className="text-sm">{message}</p>}

      {photo.files.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">{t("Pages")}</summary>
          <ol className="mt-3 flex flex-col gap-2">
            {photo.files.map((f, i) => (
              <li key={f.id} className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise */}
                <img src={album.thumbs[f.thumb_path]} alt="" className="h-14 w-14 rounded-xl bg-accent-soft object-cover" />
                <span className="flex-1 text-sm">{t("Page {n} of {total}", { n: i + 1, total: photo.files.length })}</span>
                <button className="grid h-11 w-11 place-items-center text-muted disabled:opacity-30" disabled={busy || i === 0} aria-label={t("Move page {n} earlier", { n: i + 1 })} onClick={() => doing(album.pageEarlier(photo, i))}><ArrowLeft size={18} className="rotate-90" /></button>
                <ConfirmButton className="min-h-11 text-sm" armed={t("Tap again to delete")} onConfirm={() => void doing(album.removePage(f))}>{t("Remove")}</ConfirmButton>
              </li>
            ))}
          </ol>
          <FilePick className="btn-ghost mt-3 inline-flex text-sm" disabled={!!album.sending} label={t("Add pages")} onFiles={(files) => album.addPages(photo, files)} />
        </details>
      )}

      <ConfirmButton
        className="btn-ghost self-start"
        armed={t("Tap again to delete")}
        onConfirm={async () => {
          if (!(await doing(album.remove(photo)))) onClose();
        }}
      >
        {photo.kind === "document" ? t("Delete this document") : t("Delete this photo")}
      </ConfirmButton>
    </div>
  );
}
