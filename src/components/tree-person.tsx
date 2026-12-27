"use client";

import { Camera, ChevronDown } from "lucide-react";
import { useState } from "react";
import { useFamily } from "./family-context";
import { PortraitCropper } from "./photo-viewer";
import { PhotoGrid } from "./tree-photos";
import type { Album } from "./use-album";
import { SeeOriginal, TranslatingNote, type Translations } from "./use-translations";
import { dateInput, isDead, kinship, lifespan, linkParent, parseTreeDate, removePerson, setUnion, treeDateText, treeName, type TreeIndex } from "@/lib/family-tree";
import { fold } from "@/lib/people";
import { storiesInOrder, storyPreview } from "@/lib/tree-stories";
import type { TreeData, TreePerson, TreeUnion } from "@/lib/types";

export type Relation = "parent" | "mother" | "father" | "partner" | "child" | "sibling" | "alone";
type Change = (edit: (d: TreeData) => void, undo?: string) => Promise<string | null>;

// The colour of a branch, or the blend of two (a parent, an aunt). Grey where all sides meet; none for who married in.
export function branchPaint(branches: number[]): string | undefined {
  if (!branches.length) return undefined;
  if (branches.length > 2) return "var(--muted)";
  const [a, b] = branches.map((x) => `var(--branch-${x})`);
  return b ? `color-mix(in srgb, ${a}, ${b})` : a;
}

// Portrait in a ring of the branch's colour, or the initials on its tint.
export function TreeFace({ person, url, size = 38, color, ring }: { person: TreePerson; url?: string; size?: number; color?: string; ring?: boolean }) {
  const { memberById } = useFamily();
  const tone = color ?? memberById(person.member_id)?.color ?? "var(--muted)";
  const initials = [person.first_names, person.last_name ?? person.married_name].map((x) => x?.[0]).filter(Boolean).join("") || "?";
  const line = Math.max(2, Math.round(size / 26));
  const style = {
    width: size,
    height: size,
    border: `${line}px solid ${tone}`,
    // The person in the middle: a second ring, in ink.
    boxShadow: ring ? `0 0 0 ${line}px var(--background), 0 0 0 ${line * 2}px var(--foreground)` : size > 60 ? "var(--lift)" : undefined,
  };
  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise
  if (url) return <img src={url} alt="" style={style} className={`shrink-0 rounded-full bg-surface object-cover ${isDead(person) ? "grayscale" : ""}`} />;
  return (
    <span
      aria-hidden
      style={{ ...style, fontSize: size * 0.32, background: `linear-gradient(160deg, color-mix(in srgb, ${tone} 14%, var(--surface)), color-mix(in srgb, ${tone} 34%, var(--surface)))` }}
      className="grid shrink-0 place-items-center rounded-full font-bold leading-none tracking-tight"
    >
      {initials}
    </span>
  );
}

export function PersonDetail({
  person: p,
  data,
  ix,
  mine,
  album,
  tr,
  photos,
  paint,
  centered,
  onOpen,
  onPhoto,
  onAdded,
  onCenter,
  onAdd,
  onChange,
  onClose,
}: {
  person: TreePerson;
  data: TreeData;
  ix: TreeIndex;
  mine: string | null; // my own entry, to say what they are to me
  album: Album;
  tr: Translations;
  photos: Record<string, string>; // portraits
  paint: (id: string) => string | undefined;
  centered: boolean;
  onOpen: (id: string) => void;
  onPhoto: (id: string) => void;
  onAdded: (ids: string[]) => void; // photos just sent, to describe
  onCenter: () => void;
  onAdd: (rel: Relation) => void;
  onChange: Change;
  onClose: () => void;
}) {
  const { supabase, family, t } = useFamily();
  // Choosing the portrait: true = which photo, an id = framing the face in it.
  const [portrait, setPortrait] = useState<boolean | string>(false);
  const [error, setError] = useState<string | null>(null);
  const theirs = album.photos.filter((x) => x.person_ids.includes(p.id));
  const framing = theirs.find((x) => x.id === portrait)?.files[0];
  const kin = mine ? kinship(ix, p.id, mine) : null;
  const parents = ix.parents(p.id);
  const partners = ix.partners(p.id);
  const stories = data.stories.filter((s) => s.person_ids.includes(p.id));
  const told = tr.person(p); // to read; the form below edits p
  const facts = [
    [t("Occupation"), told.occupation],
    [t("Married name"), p.last_name ? p.married_name : null],
    [t("Known as"), p.nickname],
  ].filter(([, v]) => v) as [string, string][];
  const life = lifeEvents(p, ix, t);

  async function savePortrait(face: Blob) {
    const path = `${family.id}/${p.id}/${crypto.randomUUID()}.jpg`;
    const up = await supabase.storage.from("tree").upload(path, face, { contentType: "image/jpeg" });
    if (up.error) throw up.error;
    const problem = await onChange((d) => void (d.people.find((x) => x.id === p.id)!.photo_path = path));
    await supabase.storage.from("tree").remove(problem ? [path] : p.photo_path ? [p.photo_path] : []);
    if (problem) throw new Error(problem);
    setPortrait(false);
  }

  const edit = (fn: (d: TreeData) => void, undo?: string) => onChange(fn, undo).then(setError);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-3 text-center">
        <button className="relative" aria-label={t("Change the photo")} aria-expanded={!!portrait} onClick={() => setPortrait(!portrait)}>
          <TreeFace person={p} url={p.photo_path ? photos[p.photo_path] : undefined} color={paint(p.id)} size={132} />
          <span className="absolute bottom-0 right-0 grid h-9 w-9 place-items-center rounded-full border-2 border-surface bg-foreground text-background"><Camera size={16} /></span>
        </button>
        <p className="text-muted">{[kin && t(kin), lifespan(p)].filter(Boolean).join(" · ")}</p>
        {!centered && <button className="btn" onClick={onCenter}>{t("See the tree from here")}</button>}
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}

      {portrait && (
        <section className="rounded-2xl border border-border p-4">
          {framing ? (
            <PortraitCropper file={framing} onSave={savePortrait} onCancel={() => setPortrait(true)} />
          ) : (
            <>
              <h3 className="mb-2 font-semibold">{t("Which photo for the portrait?")}</h3>
              <PhotoGrid album={album} tr={tr} photos={theirs.filter((x) => x.files.length)} fields={{ person_ids: [p.id] }} onOpen={setPortrait} onAdded={([first]) => setPortrait(first)} />
            </>
          )}
        </section>
      )}
      {!portrait && (
        <section>
          <h3 className="eyebrow mb-2">{t("Photos")}</h3>
          <PhotoGrid album={album} tr={tr} photos={theirs} fields={{ person_ids: [p.id] }} onOpen={onPhoto} onAdded={onAdded} />
        </section>
      )}

      <Stories person={p} stories={stories} album={album} tr={tr} onPhoto={onPhoto} onAdded={onAdded} ix={ix} photos={photos} paint={paint} onOpen={onOpen} onChange={edit} />

      {life.length > 0 && (
        <section>
          <h3 className="eyebrow mb-2">{t("Their life")}</h3>
          <ol>
            {life.map((e, i) => (
              <li key={e.key} className="relative flex gap-3 pb-3 last:pb-0">
                {i < life.length - 1 && <span aria-hidden className="absolute bottom-0 left-[5px] top-4 w-0.5 bg-border" />}
                <span aria-hidden className="relative mt-1.5 h-3 w-3 shrink-0 rounded-full" style={{ background: paint(p.id) ?? "var(--muted)" }} />
                <span className="min-w-0">
                  <span className="block font-medium leading-snug">{e.what}</span>
                  {e.detail && <span className="block text-sm text-muted">{e.detail}</span>}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-sm text-muted">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {told.notes && <p className="whitespace-pre-wrap">{told.notes}</p>}
      {p.to_check && (
        <p className="rounded-2xl bg-accent-soft px-4 py-3 text-sm">
          <span className="font-semibold">{t("To check:")}</span> {told.to_check}
        </p>
      )}
      <SeeOriginal tr={tr} item={{ kind: "person", row: p }} />

      <Relatives title={t("Parents")} people={parents} photos={photos} paint={paint} onOpen={onOpen} add={parents.length < 2 ? () => onAdd("parent") : undefined} />
      <Relatives title={t("Step-parents")} people={ix.stepParents(p.id)} photos={photos} paint={paint} onOpen={onOpen} />
      <Relatives title={t("Brothers and sisters")} people={ix.siblings(p.id)} photos={photos} paint={paint} onOpen={onOpen} add={() => onAdd("sibling")} />
      <Relatives title={t("Partners")} people={partners} photos={photos} paint={paint} onOpen={onOpen} add={() => onAdd("partner")} />
      <Relatives title={t("Children")} people={ix.children(p.id)} photos={photos} paint={paint} onOpen={onOpen} add={() => onAdd("child")} />

      <details>
        <summary className="cursor-pointer text-sm font-semibold">{t("Edit")}</summary>
        <div className="mt-3 flex flex-col gap-6">
          <PersonForm initial={p} onSave={(fields) => onChange((d) => void Object.assign(d.people.find((x) => x.id === p.id)!, fields))} />
          {partners.map((x) => (
            <CoupleForm
              key={x.id}
              other={x}
              union={ix.unionOf(p.id, x.id)}
              onSave={(fields) => onChange((d) => void setUnion(d, p.id, x.id, fields))}
              onRemove={() => edit((d) => void (d.unions = d.unions.filter((u) => ![u.a_id, u.b_id].every((id) => id === p.id || id === x.id))), t("Couple removed"))}
            />
          ))}
          <LinkParent person={p} data={data} parents={[...parents, ...ix.stepParents(p.id)]} onChange={edit} />
          <button
            type="button"
            className="btn-ghost self-start text-danger"
            onClick={async () => {
              const problem = await onChange((d) => removePerson(d, p.id), t("{name} removed", { name: treeName(p) }));
              if (problem) setError(problem);
              else onClose();
            }}
          >
            {t("Remove from the tree")}
          </button>
        </div>
      </details>
    </div>
  );
}

// Their own dates only, in order: born, couples, children, died. What has no date is left out,
// except a birthplace or a wedding place, worth knowing without the year.
function lifeEvents(p: TreePerson, ix: TreeIndex, t: ReturnType<typeof useFamily>["t"]) {
  const born = p.birth;
  const line = (date: string | null, place?: string | null) => [date && treeDateText(date, t), place].filter(Boolean).join(", ");
  const events: { key: string; at: string; what: string; detail: string }[] = [];
  if (born || p.birth_place) events.push({ key: "birth", at: "0000", what: t("Born"), detail: line(born, p.birth_place) });
  for (const x of ix.partners(p.id)) {
    const u = ix.unionOf(p.id, x.id);
    if (u && (u.start_date || u.place)) events.push({ key: u.id, at: u.start_date ?? "5000", what: u.kind === "married" ? t("Married {name}", { name: treeName(x) }) : t("Together with {name}", { name: treeName(x) }), detail: line(u.start_date, u.place) });
    if (u?.end_date) events.push({ key: `${u.id}-end`, at: u.end_date, what: t("Separated"), detail: line(u.end_date) });
  }
  for (const c of ix.children(p.id)) if (c.birth) events.push({ key: c.id, at: c.birth, what: t("Birth of {name}", { name: c.first_names ?? "?" }), detail: line(c.birth, c.birth_place) });
  if (p.death || p.death_place || p.deceased) events.push({ key: "death", at: "9999", what: t("Died"), detail: line(p.death, p.death_place) || t("date unknown") });
  const day = (at: string) => at.replace(/^[~<>]/, "");
  return events.sort((a, b) => day(a.at).localeCompare(day(b.at)));
}

function Relatives({ title, people, photos, paint, onOpen, add }: { title: string; people: TreePerson[]; photos: Record<string, string>; paint: (id: string) => string | undefined; onOpen: (id: string) => void; add?: () => void }) {
  const { t } = useFamily();
  if (!people.length && !add) return null;
  return (
    <section>
      <h3 className="eyebrow mb-1.5">{title}</h3>
      <div className="flex flex-wrap gap-2">
        {people.map((x) => (
          <button key={x.id} onClick={() => onOpen(x.id)} className="flex min-h-11 max-w-full items-center gap-2 rounded-full bg-accent-soft py-1 pl-1 pr-4 text-left">
            <TreeFace person={x} url={x.photo_path ? photos[x.photo_path] : undefined} color={paint(x.id)} size={36} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium leading-tight">{treeName(x)}</span>
              <span className="block text-xs leading-tight text-muted">{lifespan(x)}</span>
            </span>
          </button>
        ))}
        {add && <button onClick={add} className="min-h-11 rounded-full border border-dashed border-border px-4 text-sm text-muted">+ {t("Add")}</button>}
      </div>
    </section>
  );
}

const FOLDED = 5; // stories shown before "all of them"

// Snippets of memory: what it is about, its first words, who tells it and when; a tap unfolds the whole story. One about
// several people is on each of their pages, with the others' faces to go to them.
function Stories({ person, stories, album, tr, onPhoto, onAdded, ix, photos, paint, onOpen, onChange }: {
  person: TreePerson;
  stories: TreeData["stories"];
  album: Album;
  tr: Translations;
  onPhoto: (id: string) => void;
  onAdded: (ids: string[]) => void;
  ix: TreeIndex;
  photos: Record<string, string>;
  paint: (id: string) => string | undefined;
  onOpen: (id: string) => void;
  onChange: (edit: (d: TreeData) => void, undo?: string) => Promise<void>;
}) {
  const { t } = useFamily();
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [body, setBody] = useState("");
  const [by, setBy] = useState("");
  const color = paint(person.id) ?? "var(--muted)";
  const sorted = storiesInOrder(stories);
  // Someone of the family, or a document ("Military record")?
  const byPerson = (teller: string) => [...ix.byId.values()].some((x) => !!x.first_names && fold(teller).split(/[\s,]+/)[0] === fold(x.first_names).split(/\s+/)[0]);
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="eyebrow">{t("Stories")}{stories.length > 1 && ` · ${stories.length}`}</h3>
      <TranslatingNote tr={tr} />
      {(all ? sorted : sorted.slice(0, FOLDED)).map((s) => {
        const read = tr.story(s);
        const { title, excerpt } = storyPreview(read);
        const unfolded = open === s.id;
        // Folded: "By Andrée · Around 1936", without what is in brackets.
        const said = (x: string | null) => (unfolded ? x : x?.replace(/\s*\([^)]*\)/g, "").trim());
        const teller = said(read.told_by);
        const source = [teller && (byPerson(s.told_by!) ? t("By {name}", { name: teller }) : teller), said(read.period)].filter(Boolean).join(" · ");
        const pictures = album.photos.filter((x) => x.story_ids.includes(s.id));
        const cover = pictures.find((x) => x.files.length)?.files[0].thumb_path;
        const others = s.person_ids.map((id) => ix.byId.get(id)).filter((x): x is TreePerson => !!x && x.id !== person.id);
        return (
          <article key={s.id} className="overflow-hidden rounded-2xl" style={{ background: `color-mix(in srgb, ${color} 13%, var(--surface))` }}>
            <button className="flex w-full items-center text-left" aria-expanded={unfolded} onClick={() => setOpen(unfolded ? null : s.id)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise */}
              {!unfolded && cover && album.thumbs[cover] && <img src={album.thumbs[cover]} alt="" className="w-24 shrink-0 self-stretch object-cover" />}
              <span className="flex min-w-0 flex-1 flex-col px-4 py-3">
              <span className="flex w-full items-start gap-3">
                <span className={`min-w-0 flex-1 font-semibold leading-snug ${unfolded ? "" : "line-clamp-2"}`}>{title}</span>
                <ChevronDown aria-hidden size={18} className={`mt-0.5 shrink-0 text-muted transition-transform motion-reduce:transition-none ${unfolded ? "rotate-180" : ""}`} />
              </span>
              {!unfolded && excerpt && <span className="w-full truncate text-[0.95rem]">{excerpt}</span>}
              {(source || (!unfolded && others.length > 0)) && (
                <span className="mt-1 flex min-h-6 w-full items-center gap-3 text-sm text-muted">
                  <span className={`min-w-0 flex-1 ${unfolded ? "" : "truncate"}`}>{source}</span>
                  {!unfolded && others.length > 0 && (
                    <span aria-hidden className="flex shrink-0 -space-x-1.5">
                      {others.slice(0, 3).map((x) => <TreeFace key={x.id} person={x} url={x.photo_path ? photos[x.photo_path] : undefined} color={paint(x.id)} size={24} />)}
                      {others.length > 3 && <span className="grid h-6 min-w-6 place-items-center rounded-full bg-surface px-1 text-xs font-semibold">+{others.length - 3}</span>}
                    </span>
                  )}
                </span>
              )}
              </span>
            </button>
            {unfolded && (
              <div className="flex flex-col gap-3 px-4 pb-4">
                <p className="whitespace-pre-wrap break-words text-[1.05rem] leading-relaxed">{read.body}</p>
                <SeeOriginal tr={tr} item={{ kind: "story", row: s }} />
                <PhotoGrid album={album} tr={tr} photos={pictures} fields={{ person_ids: s.person_ids, story_ids: [s.id] }} onOpen={onPhoto} onAdded={onAdded} />
                {others.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {others.map((x) => (
                      <button key={x.id} onClick={() => onOpen(x.id)} className="flex min-h-11 max-w-full items-center gap-2 rounded-full bg-surface py-1 pl-1 pr-4 text-left">
                        <TreeFace person={x} url={x.photo_path ? photos[x.photo_path] : undefined} color={paint(x.id)} size={32} />
                        <span className="truncate text-sm font-medium">{treeName(x)}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 text-sm text-muted">
                  <span>{s.told_on && t("Written down on {date}", { date: treeDateText(s.told_on, t) })}</span>
                  <button className="min-h-11 shrink-0 px-1 text-danger" onClick={() => onChange((d) => void (d.stories = d.stories.filter((x) => x.id !== s.id)), t("Deleted"))}>{t("Delete")}</button>
                </div>
              </div>
            )}
          </article>
        );
      })}
      {sorted.length > FOLDED && (
        <button className="btn-ghost self-start" onClick={() => setAll(!all)}>{all ? t("Show fewer") : t("See all {n} stories", { n: sorted.length })}</button>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const story = { id: crypto.randomUUID(), person_ids: [person.id], title: null, body: body.trim(), period: null, told_by: by.trim() || null, told_on: new Date().toLocaleDateString("sv"), created_at: new Date().toISOString() };
          await onChange((d) => void d.stories.push(story));
          setBody("");
        }}
      >
        <textarea className={`input ${body ? "min-h-28" : ""}`} rows={1} placeholder={t("A story, a memory, how they met…")} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} />
        {body.trim() && (
          <div className="flex gap-2">
            <input className="input flex-1" placeholder={t("Told by")} maxLength={120} value={by} onChange={(e) => setBy(e.target.value)} />
            <button className="btn shrink-0">{t("Add")}</button>
          </div>
        )}
      </form>
    </section>
  );
}

export function PersonForm({ initial, relation, onSave }: { initial?: TreePerson; relation?: { kind: Relation; to: TreePerson }; onSave: (fields: Partial<TreePerson>) => Promise<string | null> }) {
  const { t } = useFamily();
  const text = (k: "first_names" | "last_name" | "married_name" | "nickname" | "birth_place" | "death_place" | "occupation" | "notes" | "to_check") => initial?.[k] ?? "";
  const [d, setD] = useState({
    first_names: text("first_names"),
    // A brother or a child usually has the same birth name; easy to change.
    last_name: initial ? text("last_name") : relation?.kind === "sibling" || relation?.kind === "father" ? relation.to.last_name ?? "" : "",
    married_name: text("married_name"),
    nickname: text("nickname"),
    birth: dateInput(initial?.birth ?? null),
    birth_place: text("birth_place"),
    death: dateInput(initial?.death ?? null),
    death_place: text("death_place"),
    occupation: text("occupation"),
    notes: text("notes"),
    to_check: text("to_check"),
  });
  const [sex, setSex] = useState(initial?.sex ?? (relation?.kind === "mother" ? "f" : relation?.kind === "father" ? "m" : null));
  const [dead, setDead] = useState(initial ? isDead(initial) : false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const dates = { birth: d.birth.trim() ? parseTreeDate(d.birth) : null, death: dead && d.death.trim() ? parseTreeDate(d.death) : null };
    if ((d.birth.trim() && !dates.birth) || (dead && d.death.trim() && !dates.death)) return setMessage(t("Write the date as 1932, 05/1932, 14/05/1932 or ~1932."));
    const clean = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.trim() || null]));
    setBusy(true);
    const problem = await onSave({ ...clean, ...dates, death_place: dead ? d.death_place.trim() || null : null, sex, deceased: dead });
    setBusy(false);
    setMessage(problem ?? (initial ? t("Saved") : null));
  }

  const field = (k: keyof typeof d, label: string, max = 200) => (
    <label className="block">
      <span className="label">{label}</span>
      <input className="input" maxLength={max} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
    </label>
  );
  const kinds: Record<Relation, string> = {
    parent: t("Parent of {name}", { name: relation ? treeName(relation.to) : "" }),
    mother: t("Mother of {name}", { name: relation ? treeName(relation.to) : "" }),
    father: t("Father of {name}", { name: relation ? treeName(relation.to) : "" }),
    partner: t("Partner of {name}", { name: relation ? treeName(relation.to) : "" }),
    child: t("Child of {name}", { name: relation ? treeName(relation.to) : "" }),
    sibling: t("Brother or sister of {name}", { name: relation ? treeName(relation.to) : "" }),
    alone: "",
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      {relation && <p className="text-muted">{kinds[relation.kind]}</p>}
      <div className="grid grid-cols-2 gap-3">
        {field("first_names", t("First names"), 120)}
        {field("last_name", t("Birth name"), 120)}
      </div>
      <div className="flex gap-2">
        {(["f", "m"] as const).map((x) => (
          <button type="button" key={x} aria-pressed={sex === x} onClick={() => setSex(sex === x ? null : x)} className={`chip-toggle ${sex === x ? "chip-on" : ""}`}>
            {x === "f" ? t("Woman") : t("Man")}
          </button>
        ))}
        <button type="button" aria-pressed={dead} onClick={() => setDead(!dead)} className={`chip-toggle ${dead ? "chip-on" : ""}`}>{t("Deceased")}</button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {field("birth", t("Born (1932, ~1932…)"), 40)}
        {field("birth_place", t("Birthplace"))}
        {dead && field("death", t("Died (date or year)"), 40)}
        {dead && field("death_place", t("Place of death"))}
        {field("married_name", t("Married name"), 120)}
        {field("nickname", t("Known as"), 80)}
      </div>
      {field("occupation", t("Occupation"))}
      {field("to_check", t("Not sure of, or left to ask"), 1000)}
      <label className="block">
        <span className="label">{t("Notes")}</span>
        <textarea className="input min-h-20" maxLength={4000} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />
      </label>
      {message && <p role="status" className="text-sm">{message}</p>}
      <button className="btn" disabled={busy || !(d.first_names.trim() || d.last_name.trim() || d.married_name.trim() || initial)}>{t("Save")}</button>
    </form>
  );
}

function CoupleForm({ other, union, onSave, onRemove }: { other: TreePerson; union?: TreeUnion; onSave: (f: Partial<TreeUnion>) => Promise<string | null>; onRemove: () => void }) {
  const { t } = useFamily();
  const [kind, setKind] = useState(union?.kind ?? "married");
  const [ended, setEnded] = useState(union?.ended ?? false);
  const [start, setStart] = useState(dateInput(union?.start_date ?? null));
  const [place, setPlace] = useState(union?.place ?? "");
  const [message, setMessage] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3 border-t border-border pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const date = start.trim() ? parseTreeDate(start) : null;
        if (start.trim() && !date) return setMessage(t("Write the date as 1932, 05/1932, 14/05/1932 or ~1932."));
        setMessage((await onSave({ kind, ended, start_date: date, place: place.trim() || null })) ?? t("Saved"));
      }}
    >
      <h3 className="font-semibold">{t("With {name}", { name: treeName(other) })}</h3>
      <div className="flex flex-wrap gap-2">
        {(["married", "partners"] as const).map((x) => (
          <button type="button" key={x} aria-pressed={kind === x} onClick={() => setKind(x)} className={`chip-toggle ${kind === x ? "chip-on" : ""}`}>
            {x === "married" ? t("Married") : t("Not married")}
          </button>
        ))}
        <button type="button" aria-pressed={ended} onClick={() => setEnded(!ended)} className={`chip-toggle ${ended ? "chip-on" : ""}`}>{t("Separated")}</button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="label">{t("Since (date or year)")}</span><input className="input" maxLength={40} value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="block"><span className="label">{t("Place")}</span><input className="input" maxLength={200} value={place} onChange={(e) => setPlace(e.target.value)} /></label>
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}
      <div className="flex gap-2">
        <button className="btn-ghost">{t("Save")}</button>
        {union && <button type="button" className="btn-ghost text-danger" onClick={onRemove}>{t("Remove couple")}</button>}
      </div>
    </form>
  );
}

// Parents already in the tree: link one, or undo a wrong link.
function LinkParent({ person, data, parents, onChange }: { person: TreePerson; data: TreeData; parents: TreePerson[]; onChange: (edit: (d: TreeData) => void, undo?: string) => Promise<void> }) {
  const { t } = useFamily();
  const others = data.people.filter((x) => x.id !== person.id && !parents.includes(x)).sort((a, b) => treeName(a).localeCompare(treeName(b)));
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <h3 className="font-semibold">{t("Parents")}</h3>
      {parents.map((x) => (
        <div key={x.id} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate">{treeName(x)}</span>
          <button type="button" className="shrink-0 text-sm text-danger" onClick={() => onChange((d) => void (d.parents = d.parents.filter((l) => !(l.child_id === person.id && l.parent_id === x.id))), t("Link removed"))}>
            {t("Unlink")}
          </button>
        </div>
      ))}
      {others.length > 0 && (
        <select className="input" value="" aria-label={t("Link someone already in the tree…")} onChange={(e) => onChange((d) => linkParent(d, person.id, e.target.value))}>
          <option value="">{t("Link someone already in the tree…")}</option>
          {others.map((x) => <option key={x.id} value={x.id}>{[treeName(x), lifespan(x)].filter(Boolean).join(" · ")}</option>)}
        </select>
      )}
    </div>
  );
}
