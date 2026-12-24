"use client";

import { Camera } from "lucide-react";
import { useState } from "react";
import { useFamily } from "./family-context";
import { isDead, kinship, lifespan, linkParent, parseTreeDate, removePerson, setUnion, treeDateText, treeName, type TreeIndex } from "@/lib/family-tree";
import type { TreeData, TreePerson, TreeUnion } from "@/lib/types";

export type Relation = "parent" | "mother" | "father" | "partner" | "child" | "sibling" | "alone";
type Change = (edit: (d: TreeData) => void, undo?: string) => Promise<string | null>;

// Portrait, or the initials.
export function TreeFace({ person, url, size = 38 }: { person: TreePerson; url?: string; size?: number }) {
  const { memberById } = useFamily();
  const color = memberById(person.member_id)?.color ?? "#5f9e52";
  const initials = [person.first_names, person.last_name ?? person.married_name].map((x) => x?.[0]).filter(Boolean).join("") || "?";
  const style = { width: size, height: size };
  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise
  if (url) return <img src={url} alt="" style={style} className={`shrink-0 rounded-full object-cover ${isDead(person) ? "grayscale" : ""}`} />;
  return (
    <span aria-hidden style={{ ...style, background: `color-mix(in srgb, ${color} 20%, var(--surface))` }} className="grid shrink-0 place-items-center rounded-full text-xs font-semibold">
      {initials}
    </span>
  );
}

// A photo from the phone, brought down to a portrait of at most 800 px.
async function portrait(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 800 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("photo"))), "image/jpeg", 0.85));
}

export function PersonDetail({
  person: p,
  data,
  ix,
  mine,
  photos,
  centered,
  onOpen,
  onCenter,
  onAdd,
  onChange,
  onClose,
}: {
  person: TreePerson;
  data: TreeData;
  ix: TreeIndex;
  mine: string | null; // my own entry, to say what they are to me
  photos: Record<string, string>;
  centered: boolean;
  onOpen: (id: string) => void;
  onCenter: () => void;
  onAdd: (rel: Relation) => void;
  onChange: Change;
  onClose: () => void;
}) {
  const { supabase, family, t } = useFamily();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kin = mine ? kinship(ix, p.id, mine) : null;
  const parents = ix.parents(p.id);
  const partners = ix.partners(p.id);
  const stories = data.stories.filter((s) => s.person_ids.includes(p.id));
  const when = (date: string | null, place: string | null) => [date && treeDateText(date, t), place].filter(Boolean).join(", ");
  const facts = [
    [t("Born"), when(p.birth, p.birth_place)],
    [t("Died"), when(p.death, p.death_place) || (p.deceased ? t("date unknown") : "")],
    [t("Married name"), p.last_name ? p.married_name : null],
    [t("Known as"), p.nickname],
    [t("Occupation"), p.occupation],
  ].filter(([, v]) => v) as [string, string][];

  async function savePhoto(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const path = `${family.id}/${p.id}/${crypto.randomUUID()}.jpg`;
      const up = await supabase.storage.from("tree").upload(path, await portrait(file), { contentType: "image/jpeg" });
      if (up.error) throw up.error;
      const problem = await onChange((d) => void (d.people.find((x) => x.id === p.id)!.photo_path = path));
      await supabase.storage.from("tree").remove(problem ? [path] : p.photo_path ? [p.photo_path] : []);
      if (problem) setError(problem);
    } catch {
      setError(t("This photo can't be used. Try another one."));
    }
    setBusy(false);
  }

  const edit = (fn: (d: TreeData) => void, undo?: string) => onChange(fn, undo).then(setError);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4">
        <label className="relative cursor-pointer" aria-label={t("Change the photo")}>
          <TreeFace person={p} url={p.photo_path ? photos[p.photo_path] : undefined} size={84} />
          <span className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full bg-foreground text-background"><Camera size={14} /></span>
          <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={(e) => savePhoto(e.target.files?.[0])} />
        </label>
        <div className="min-w-0">
          {kin && <p className="font-medium">{t(kin)}</p>}
          <p className="text-muted">{lifespan(p)}</p>
          {busy && <p className="text-sm text-muted">{t("Saving…")}</p>}
        </div>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}

      {!centered && <button className="btn" onClick={onCenter}>{t("See the tree from here")}</button>}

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
      {p.notes && <p className="whitespace-pre-wrap">{p.notes}</p>}
      {p.to_check && (
        <p className="rounded-2xl bg-accent-soft px-4 py-3 text-sm">
          <span className="font-semibold">{t("To check:")}</span> {p.to_check}
        </p>
      )}

      <Relatives title={t("Parents")} people={parents} photos={photos} onOpen={onOpen} add={parents.length < 2 ? () => onAdd("parent") : undefined} />
      <Relatives title={t("Step-parents")} people={ix.stepParents(p.id)} photos={photos} onOpen={onOpen} />
      <Relatives title={t("Brothers and sisters")} people={ix.siblings(p.id)} photos={photos} onOpen={onOpen} add={() => onAdd("sibling")} />
      <Relatives title={t("Partners")} people={partners} photos={photos} onOpen={onOpen} add={() => onAdd("partner")} />
      <Relatives title={t("Children")} people={ix.children(p.id)} photos={photos} onOpen={onOpen} add={() => onAdd("child")} />

      <Stories person={p} stories={stories} onChange={edit} />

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

function Relatives({ title, people, photos, onOpen, add }: { title: string; people: TreePerson[]; photos: Record<string, string>; onOpen: (id: string) => void; add?: () => void }) {
  const { t } = useFamily();
  if (!people.length && !add) return null;
  return (
    <section>
      <h3 className="eyebrow mb-1.5">{title}</h3>
      <div className="flex flex-wrap gap-2">
        {people.map((x) => (
          <button key={x.id} onClick={() => onOpen(x.id)} className="flex min-h-11 max-w-full items-center gap-2 rounded-full bg-accent-soft py-1 pl-1 pr-4 text-left">
            <TreeFace person={x} url={x.photo_path ? photos[x.photo_path] : undefined} size={34} />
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

function Stories({ person, stories, onChange }: { person: TreePerson; stories: TreeData["stories"]; onChange: (edit: (d: TreeData) => void, undo?: string) => Promise<void> }) {
  const { t } = useFamily();
  const [body, setBody] = useState("");
  const [by, setBy] = useState("");
  return (
    <section className="flex flex-col gap-3">
      <h3 className="eyebrow">{t("Stories")}</h3>
      {stories.map((s) => (
        <article key={s.id} className="rounded-2xl bg-accent-soft px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <p className="font-semibold">{[s.title, s.period].filter(Boolean).join(" · ")}</p>
            <button className="shrink-0 text-muted" aria-label={t("Delete")} onClick={() => onChange((d) => void (d.stories = d.stories.filter((x) => x.id !== s.id)), t("Deleted"))}>✕</button>
          </div>
          <p className="whitespace-pre-wrap">{s.body}</p>
          {s.told_by && <p className="mt-1 text-sm text-muted">{t("Told by {name}", { name: s.told_by })}{s.told_on ? `, ${treeDateText(s.told_on, t)}` : ""}</p>}
        </article>
      ))}
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const story = { id: crypto.randomUUID(), person_ids: [person.id], title: null, body: body.trim(), period: null, told_by: by.trim() || null, told_on: new Date().toLocaleDateString("sv"), created_at: new Date().toISOString() };
          await onChange((d) => void d.stories.push(story));
          setBody("");
        }}
      >
        <textarea className="input min-h-20" placeholder={t("A story, a memory, how they met…")} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} />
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

// Shown back in the form as people write dates: 14/05/1932, ~1932.
const dateInput = (d: string | null) => (d ? d.replace(/\d.*/, (iso) => iso.split("-").reverse().join("/")) : "");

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
