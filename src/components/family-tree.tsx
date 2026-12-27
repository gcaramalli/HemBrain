"use client";

import { LocateFixed, Minus, Plus, Scan } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFamily } from "./family-context";
import { PageHeader } from "./page-header";
import { Sheet } from "./sheet";
import { useToast } from "./toast";
import { branchPaint, PersonDetail, PersonForm, TreeFace, type Relation } from "./tree-person";
import { photoName, PhotoDetail, PhotosTab } from "./tree-photos";
import { useAlbum, useSigned } from "./use-album";
import { useTranslations } from "./use-translations";
import {
  addPerson,
  branchesOf,
  cloneTree,
  diffTree,
  EMPTY_TREE,
  indexTree,
  lifespan,
  linkParent,
  linkSiblings,
  loadTree,
  questions,
  saveTree,
  seedFamily,
  setUnion,
  treeName,
  type Gap,
} from "@/lib/family-tree";
import { matches } from "@/lib/people";
import { layoutTree, TILE } from "@/lib/tree-layout";
import type { Translatable } from "@/lib/tree-translate";
import type { TreeData, TreePerson } from "@/lib/types";

const TABLES = ["tree_people", "tree_parents", "tree_unions", "tree_stories"];
const ZOOMS = { min: 0.22, max: 1.4 };
const FAR = 0.62; // under this zoom a tile is only a face and a first name

// from = whose page the photo was opened from: closing it goes back there. next = others just
// added with it (empty = it was the last one; none = it isn't new).
type Open = { id: string } | { photo: string; from?: string; next?: string[] } | { add: Relation; to: string | null };

// The family tree: someone's direct line (parents, grandparents…), or the whole
// family around them. Tap a tile for the details, an empty place to fill it. Fills up live while someone talks to Hem.
export function FamilyTree() {
  const { supabase, family, profile, members, me, kids, t } = useFamily();
  const toast = useToast();
  const [data, setData] = useState<TreeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"tree" | "people" | "photos" | "ask">("tree");
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const album = useAlbum();
  const focusKey = `tree-focus:${profile.id}`;

  const load = useCallback(async () => {
    try {
      setData(await loadTree(supabase, family.id));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [supabase, family.id]);

  useEffect(() => {
    try {
      setPicked(localStorage.getItem(focusKey));
    } catch {}
    // The link Hem gives for a photo still waiting for its image.
    const photo = new URLSearchParams(window.location.search).get("photo");
    if (photo) {
      setTab("photos");
      setOpen({ photo });
      window.history.replaceState(null, "", window.location.pathname);
    }
    load();
    // An answer told to Hem writes several rows: reload once they have all landed.
    let timer: ReturnType<typeof setTimeout>;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 400);
    };
    const channel = supabase.channel("family-tree");
    for (const table of TABLES) channel.on("postgres_changes", { event: "*", schema: "public", table }, soon);
    channel.subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [supabase, load, focusKey]);

  const photos = useSigned((data?.people ?? []).flatMap((p) => p.photo_path ?? []));
  const tree = data ?? EMPTY_TREE;
  const ix = useMemo(() => indexTree(tree), [tree]);
  const ofMember = (id?: string) => tree.people.find((p) => p.member_id === id && id)?.id;
  // By default a child: both parents' sides show at once. The branch colours are always theirs, whoever is in the middle.
  const home = ofMember(kids[0]?.id) ?? ofMember(me?.id) ?? tree.people[0]?.id ?? null;
  const focus = (picked && ix.byId.has(picked) ? picked : null) ?? home;
  const branches = useMemo(() => (home ? branchesOf(ix, home) : null), [ix, home]);
  const paint = useCallback((id: string) => branchPaint(branches?.of(id) ?? []), [branches]);
  const mine = ofMember(me?.id) ?? null;

  function center(id: string) {
    setPicked(id);
    try {
      localStorage.setItem(focusKey, id);
    } catch {}
    setTab("tree");
    setOpen(null);
  }

  // Every edit works on a copy, then saves the difference. Undo = the difference the other way.
  async function change(edit: (d: TreeData) => void, undo?: string): Promise<string | null> {
    const before = tree;
    const after = cloneTree(before);
    try {
      edit(after);
      await saveTree(supabase, family.id, diffTree(before, after), profile.id);
    } catch (e) {
      load();
      return (e as Error).message;
    }
    setData(after);
    if (undo)
      toast(undo, async () => {
        try {
          await saveTree(supabase, family.id, diffTree(after, before), profile.id);
        } catch (e) {
          toast((e as Error).message);
        }
        load();
      });
    return null;
  }

  async function add(fields: Partial<TreePerson>, rel: Relation, to: string | null) {
    let made = "";
    const problem = await change((d) => {
      const p = addPerson(d, fields);
      made = p.id;
      if (!to) return;
      if (rel === "parent") linkParent(d, to, p.id);
      if (rel === "partner") setUnion(d, to, p.id);
      if (rel === "sibling") linkSiblings(d, to, p.id);
      if (rel === "child") {
        linkParent(d, p.id, to);
        // With a single partner, the child is theirs too; otherwise it is set from the child's page.
        const partners = indexTree(d).partners(to);
        if (partners.length === 1) linkParent(d, p.id, partners[0].id);
      }
    });
    if (!problem) setOpen({ id: made });
    return problem;
  }

  const current = open && "id" in open ? ix.byId.get(open.id) : undefined;
  const photo = open && "photo" in open ? album.photos.find((p) => p.id === open.photo) : undefined;
  const next = open && "photo" in open ? open.next : undefined;
  const closePhoto = () => setOpen(open && "photo" in open && open.from ? { id: open.from } : null);
  const empty = data && data.people.length === 0;
  // What is on screen, to read in one's own language.
  const pictures = album.photos.filter((x) => (photo ? x.id === photo.id : !x.files.length && (current ? x.person_ids.includes(current.id) : tab === "photos")));
  const onScreen: Translatable[] = [
    ...tree.stories.filter((s) => (current ? s.person_ids.includes(current.id) : !!photo?.story_ids.includes(s.id))).map((row) => ({ kind: "story" as const, row })),
    ...pictures.map((row) => ({ kind: "photo" as const, row })),
    ...tree.people.filter((p) => p.id === current?.id || (tab === "ask" && p.to_check)).map((row) => ({ kind: "person" as const, row })),
  ];
  const tr = useTranslations(onScreen);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        module="tree"
        back="/"
        backLabel={t("Home")}
        title={t("Family tree")}
        action={!empty && data && <button className="btn" aria-label={t("New person")} onClick={() => setOpen({ add: "alone", to: null })}><Plus size={18} /></button>}
      />

      {error && <p className="card text-sm text-danger">{error}</p>}

      {empty && (
        <div className="card flex flex-col gap-3">
          <p>{t("Start with the family you know, then go up one generation at a time.")}</p>
          <p className="text-sm text-muted">
            {t("The easiest way: talk to Hem from Claude. “My grandmother Lucia was born in Bastia around 1932, she had two brothers…” and the tiles appear here.")}
          </p>
          <button className="btn self-start" onClick={async () => { const problem = await change((d) => seedFamily(d, members)); if (problem) setError(problem); }}>
            {t("Start with us")}
          </button>
        </div>
      )}

      {data && !empty && (
        <>
          <div className="grid grid-cols-4 rounded-full bg-accent-soft p-1 text-sm">
            {(["tree", "people", "photos", "ask"] as const).map((x) => (
              <button key={x} aria-pressed={tab === x} onClick={() => setTab(x)} className={`min-h-9 rounded-full ${tab === x ? "bg-[var(--pill)] font-semibold shadow-sm" : "text-muted"}`}>
                {x === "tree" ? t("Tree") : x === "people" ? t("People") : x === "photos" ? t("Photos") : t("To ask")}
              </button>
            ))}
          </div>
          {tab === "tree" && branches && branches.heads.length > 0 && (
            <div className="-mx-4 -mb-1 flex gap-2 overflow-x-auto px-4">
              {home && focus !== home && <button className="chip-toggle chip-on" onClick={() => center(home)}>{ix.byId.get(home)!.first_names}</button>}
              {branches.heads.map(({ branch, person }) => (
                <button key={person.id} className={`chip-toggle ${focus === person.id ? "font-semibold" : ""}`} aria-pressed={focus === person.id} onClick={() => center(person.id)}>
                  <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: `var(--branch-${branch})` }} />
                  {treeName(person)}
                </button>
              ))}
            </div>
          )}
          {tab === "tree" && focus && (
            <Canvas data={tree} focus={focus} photos={photos} paint={paint} onOpen={(id) => setOpen({ id })} onAddParent={(child, sex) => setOpen({ add: sex === "f" ? "mother" : sex === "m" ? "father" : "parent", to: child })} />
          )}
          {tab === "people" && <PeopleList data={tree} photos={photos} paint={paint} onOpen={(id) => setOpen({ id })} />}
          {tab === "photos" && (
            <PhotosTab album={album} tr={tr} onOpen={(id) => setOpen({ photo: id })} onAdded={([first, ...next]) => setOpen({ photo: first, next })} />
          )}
          {tab === "ask" && <ToAsk data={{ ...tree, people: tree.people.map(tr.person) }} onOpen={(id) => setOpen({ id })} />}
        </>
      )}

      <Sheet open={!!open && ("add" in open || !!current || !!photo)} onClose={photo ? closePhoto : () => setOpen(null)} title={photo ? photoName(tr.photo(photo), t) : current ? treeName(current) : t("New person")}>
        {photo && (
          <PhotoDetail key={photo.id} photo={photo} album={album} tr={tr} people={tree.people} stories={tree.stories} ix={ix} portraits={photos} paint={paint} fresh={!!next} left={next?.length ?? 0} onPerson={(id) => setOpen({ id })} onNext={() => next?.length && setOpen({ ...open, photo: next[0], next: next.slice(1) })} onClose={closePhoto} />
        )}
        {current && (
          <PersonDetail
            key={current.id}
            person={current}
            data={tree}
            ix={ix}
            mine={mine}
            album={album}
            tr={tr}
            onPhoto={(id) => setOpen({ photo: id, from: current.id })}
            onAdded={([first, ...next]) => setOpen({ photo: first, from: current.id, next })}
            photos={photos}
            paint={paint}
            centered={current.id === focus}
            onOpen={(id) => setOpen({ id })}
            onCenter={() => center(current.id)}
            onAdd={(rel) => setOpen({ add: rel, to: current.id })}
            onChange={change}
            onClose={() => setOpen(null)}
          />
        )}
        {open && "add" in open && (
          <PersonForm
            key={`${open.add}-${open.to}`}
            relation={open.to ? { kind: open.add, to: ix.byId.get(open.to)! } : undefined}
            onSave={(fields) => add(fields, open.add === "mother" || open.add === "father" ? "parent" : open.add, open.to)}
          />
        )}
      </Sheet>
    </div>
  );
}

type Paint = (id: string) => string | undefined;

// The drawing, on the page itself: opens on the whole tree, drag and pinch from there.
// Far away a tile is a face and a first name; closer, the full name and the years.
function Canvas({
  data,
  focus,
  photos,
  paint,
  onOpen,
  onAddParent,
}: {
  data: TreeData;
  focus: string;
  photos: Record<string, string>;
  paint: Paint;
  onOpen: (id: string) => void;
  onAddParent: (child: string, sex: "f" | "m" | "n") => void;
}) {
  const { t } = useFamily();
  const box = useRef<HTMLDivElement>(null);
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // null = the whole tree in view; a number once someone zooms.
  const [chosen, setChosen] = useState<number | null>(null);
  const [mode, setMode] = useState<"line" | "all">("line");
  // Ancestors whose brothers and sisters are unfolded.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const { nodes, lines, width, height } = useMemo(() => layoutTree(data, focus, mode, opened), [data, focus, mode, opened]);
  const people = useMemo(() => new Map(data.people.map((p) => [p.id, p])), [data]);
  const pad = 20;
  const below = 56; // clear of the zoom buttons
  const clamp = (z: number) => Math.min(ZOOMS.max, Math.max(ZOOMS.min, z));
  const fit = Math.min(1, clamp(Math.min((size.w - 2 * pad) / width, (size.h - pad - below) / height)));
  const zoom = chosen ?? fit;
  const far = zoom < FAR;
  // A tree smaller than the box sits in its middle.
  const left = Math.max(pad, (size.w - width * zoom) / 2);
  const top = Math.max(pad, (size.h - below + pad - height * zoom) / 2);
  const middle = nodes.find((n) => n.id === focus);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // What should be at the middle of the box after the next drawing, in tree coordinates.
  const aim = useRef<{ x: number; y: number } | null>(null);
  const person = middle && { x: middle.x + TILE.w / 2, y: middle.y + TILE.h / 2 };
  const spot = `${focus}:${middle?.x}:${middle?.y}:${width}`;
  // Whoever was just unfolded stays in view, rather than the one in the middle.
  const keep = useRef<string | null>(null);
  const last = useRef("");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !size.w) return;
    if (last.current !== spot) {
      // Someone else in the middle, or a new branch that moved them.
      last.current = spot;
      const kept = nodes.find((n) => n.id && n.id === keep.current);
      aim.current = kept ? { x: kept.x + TILE.w / 2, y: kept.y + TILE.h / 2 } : (person ?? null);
      keep.current = null;
    }
    if (!aim.current) return;
    el.scrollLeft = aim.current.x * zoom + left - el.clientWidth / 2;
    el.scrollTop = aim.current.y * zoom + top - el.clientHeight / 2;
    aim.current = null;
  });

  // Zooming keeps what is in the middle of the box in the middle.
  const zoomTo = (z: number) => {
    const el = box.current;
    if (el) aim.current = { x: (el.scrollLeft + el.clientWidth / 2 - left) / zoom, y: (el.scrollTop + el.clientHeight / 2 - top) / zoom };
    setChosen(clamp(z));
  };
  const spread = (e: React.TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  const whole = chosen === null;
  const fold = (id: string) => {
    keep.current = id;
    setOpened((was) => {
      const now = new Set(was);
      if (!now.delete(id)) now.add(id);
      return now;
    });
  };

  return (
    // data-sheet: pulling the tree down must not refresh the page.
    <div data-sheet className="relative -mx-4">
      <div
        ref={box}
        className="h-[calc(100dvh-23.25rem)] min-h-80 overflow-auto overscroll-contain [scrollbar-width:none]"
        style={{ touchAction: "pan-x pan-y" }}
        onTouchStart={(e) => (pinch.current = e.touches.length === 2 ? { dist: spread(e), zoom } : null)}
        onTouchMove={(e) => pinch.current && e.touches.length === 2 && zoomTo((pinch.current.zoom * spread(e)) / pinch.current.dist)}
        onTouchEnd={() => (pinch.current = null)}
      >
        <div className="relative" style={{ width: Math.max(size.w, width * zoom + 2 * pad), height: Math.max(size.h, height * zoom + pad + below) }}>
          <div className="absolute origin-top-left" style={{ left, top, width, height, transform: `scale(${zoom})`, visibility: size.w ? undefined : "hidden" }}>
            <svg key={spot} aria-hidden width={width} height={height} className="tree-lines absolute inset-0 overflow-visible">
              {[...lines].sort((a, b) => Number(!!a.over) - Number(!!b.over)).map((l, i) => (
                <Fragment key={i}>
                {l.over && <path d={l.d} fill="none" stroke="var(--background)" strokeWidth={14} />}
                <path
                  d={l.d}
                  fill="none"
                  // A line takes the colour of the branch it leads up to; solid, so overlaps don't darken.
                  stroke={`color-mix(in srgb, ${(l.to && paint(l.to)) ?? "var(--muted)"} 60%, var(--background))`}
                  strokeWidth={far ? 4 : 2.5}
                  strokeLinecap="round"
                  strokeDasharray={l.dashed ? "2 8" : undefined}
                />
                </Fragment>
              ))}
            </svg>
            {nodes.map((n) => {
              const style = { left: n.x, top: n.y, width: TILE.w, height: TILE.h };
              if (!n.id) {
                const child = people.get(n.child!)!;
                const label = (sex: "f" | "m" | "n") => (sex === "f" ? t("Mother") : sex === "m" ? t("Father") : t("Parent"));
                const say = (sex: "f" | "m" | "n") => `${t("Add a parent")}: ${label(sex)}, ${treeName(child)}`;
                if (n.ghost !== "both") {
                  const sex = n.ghost!;
                  return (
                    <button key={n.key} style={style} aria-label={say(sex)} onClick={() => onAddParent(n.child!, sex)} className="absolute flex flex-col items-center gap-2 pt-1 text-muted">
                      <span className="grid h-[84px] w-[84px] place-items-center rounded-full border-2 border-dashed border-muted bg-background"><Plus size={28} /></span>
                      <span className={far ? "text-xl" : "text-sm"}>{label(sex)}</span>
                    </button>
                  );
                }
                // Both missing: two small places side by side, so an unknown generation doesn't widen the tree.
                return (
                  <div key={n.key} style={style} className="absolute flex items-end">
                    {(["m", "f"] as const).map((sex) => (
                      <button key={sex} aria-label={say(sex)} onClick={() => onAddParent(n.child!, sex)} className="flex h-full flex-1 flex-col items-center justify-end gap-1 pb-1 text-muted">
                        {!far && <span className="text-[0.74rem]">{label(sex)}</span>}
                        <span className="grid h-12 w-12 place-items-center rounded-full border-2 border-dashed border-muted bg-background"><Plus size={20} /></span>
                      </button>
                    ))}
                  </div>
                );
              }
              const p = people.get(n.id)!;
              const years = lifespan(p);
              const first = p.first_names?.split(/\s+/)[0] ?? "?";
              const more = n.siblings;
              return (
                <Fragment key={n.key}>
                <button style={style} aria-label={[treeName(p), years].filter(Boolean).join(", ")} onClick={() => onOpen(p.id)} className="tree-tile absolute flex flex-col items-center text-center">
                  <TreeFace person={p} url={p.photo_path ? photos[p.photo_path] : undefined} color={paint(p.id)} size={92} ring={n.id === focus} />
                  {far ? (
                    // As big as the space between two tiles allows: this is read from afar.
                    <span className="mt-1 whitespace-nowrap font-bold leading-tight" style={{ fontSize: Math.min(30, 220 / Math.max(first.length, 1)) }}>{first}</span>
                  ) : (
                    <span className="mt-1.5 max-w-full truncate px-1 text-[0.95rem] font-bold leading-tight">{first}</span>
                  )}
                  {!far && <span className="max-w-full truncate px-1 text-[0.78rem] leading-tight">{p.last_name ?? p.married_name}</span>}
                  {!far && <span className="max-w-full truncate px-1 text-[0.74rem] leading-tight tabular-nums text-muted">{years}</span>}
                  {n.hidden > 0 && !far && (
                    <span title={t("{n} more relatives", { n: n.hidden })} className="absolute right-1 top-0 rounded-full bg-foreground px-1.5 py-1 text-[0.68rem] font-semibold leading-none text-background">
                      +{n.hidden}
                    </span>
                  )}
                </button>
                {more && (
                  <button
                    aria-expanded={opened.has(p.id)}
                    aria-label={`${treeName(p)}: ${more === 1 ? t("+ 1 brother or sister") : t("+ {n} brothers and sisters", { n: more })}`}
                    onClick={() => fold(p.id)}
                    // From afar: a big number on the corner of the portrait. Closer: the words, under the name.
                    style={far ? { left: n.x + TILE.w - 14, top: n.y - 8 } : { left: n.x + TILE.w / 2, top: n.y + TILE.h - 2 }}
                    // The invisible edge makes it easier to hit with a thumb.
                    className={`tree-tile absolute -translate-x-1/2 whitespace-nowrap rounded-full font-semibold leading-none after:absolute after:-inset-3 ${far ? "grid h-12 min-w-12 place-items-center bg-foreground px-1.5 text-[1.7rem] text-background" : "bg-accent-soft px-2 py-1.5 text-[0.66rem]"}`}
                  >
                    {opened.has(p.id) ? (far ? "−" : t("Fold")) : far ? `+${more}` : more === 1 ? t("+ 1 brother or sister") : t("+ {n} brothers and sisters", { n: more })}
                  </button>
                )}
                </Fragment>
              );
            })}
          </div>
        </div>
      </div>
      <button
        className="glass absolute bottom-2 left-4 h-11 rounded-full px-4 text-sm font-semibold"
        onClick={() => {
          setMode(mode === "line" ? "all" : "line");
          setChosen(null);
        }}
      >
        {mode === "line" ? t("The whole family") : t("Direct line")}
      </button>
      <div className="glass absolute bottom-2 right-4 flex rounded-full">
        <button className="grid h-11 w-11 place-items-center" aria-label={t("Zoom out")} onClick={() => zoomTo(zoom - 0.15)}><Minus size={18} /></button>
        <button
          className="grid h-11 w-11 place-items-center"
          aria-label={whole ? t("Back to the middle") : t("Whole tree")}
          onClick={() => {
            aim.current = person ?? null;
            setChosen(whole ? Math.max(0.8, fit) : null);
          }}
        >
          {whole ? <LocateFixed size={18} /> : <Scan size={18} />}
        </button>
        <button className="grid h-11 w-11 place-items-center" aria-label={t("Zoom in")} onClick={() => zoomTo(zoom + 0.15)}><Plus size={18} /></button>
      </div>
    </div>
  );
}

function PeopleList({ data, photos, paint, onOpen }: { data: TreeData; photos: Record<string, string>; paint: Paint; onOpen: (id: string) => void }) {
  const { t } = useFamily();
  const [q, setQ] = useState("");
  const stories = (id: string) => data.stories.filter((s) => s.person_ids.includes(id));
  const shown = data.people
    .filter((p) => !q || matches([treeName(p), p.married_name, p.nickname, p.birth_place, p.death_place, p.occupation, p.notes, ...stories(p.id).map((s) => s.body)].join(" "), q))
    .sort((a, b) => treeName(a).localeCompare(treeName(b)));
  return (
    <div className="flex flex-col gap-3">
      <input className="input" placeholder={t("Search a name, a place, a story…")} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="card divide-y divide-border py-1">
        {shown.map((p) => (
          <li key={p.id}>
            <button className="flex w-full items-center gap-3 py-2.5 text-left" onClick={() => onOpen(p.id)}>
              <TreeFace person={p} url={p.photo_path ? photos[p.photo_path] : undefined} color={paint(p.id)} size={44} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{treeName(p)}</span>
                <span className="block truncate text-sm text-muted">{[lifespan(p), p.birth_place, p.occupation].filter(Boolean).join(" · ")}</span>
              </span>
              {stories(p.id).length > 0 && <span className="shrink-0 text-sm text-muted">{stories(p.id).length === 1 ? t("1 story") : t("{n} stories", { n: stories(p.id).length })}</span>}
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="py-2.5 text-sm text-muted">{t("Nobody matches.")}</li>}
      </ul>
    </div>
  );
}

// To keep at hand during the conversation: what the tree lacks, then what gets people talking.
function ToAsk({ data, onOpen }: { data: TreeData; onOpen: (id: string) => void }) {
  const { t } = useFamily();
  const gap: Record<Gap, string> = {
    name: t("full name"),
    birth_name: t("birth name"),
    parents: t("parents"),
    birth: t("birth date"),
    birth_place: t("birthplace"),
    death: t("date of death"),
    story: t("a story"),
  };
  const list = questions(data);
  const openers = [
    t("What did your parents do, and what were they like?"),
    t("Where did you grow up? What did the house look like?"),
    t("What did you eat on ordinary days, and at Christmas?"),
    t("How did you meet your husband or wife?"),
    t("What do you remember of your own grandparents?"),
    t("What changed your life the most?"),
    t("Who is in this photo? Where, and roughly when?"),
    t("What would you like the youngest ones to know?"),
  ];
  return (
    <div className="flex flex-col gap-4">
      <section className="card">
        <h2 className="h2">{t("To get them talking")}</h2>
        <p className="mt-1 text-sm text-muted">{t("One question at a time, let the silences be, and record it if they agree: the voice is worth as much as the dates.")}</p>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">{openers.map((x) => <li key={x}>{x}</li>)}</ul>
      </section>
      <section className="card py-2">
        <h2 className="h2 py-2">{t("What the tree is missing")}</h2>
        <ul className="divide-y divide-border">
          {list.map((q) => (
            <li key={q.person.id}>
              <button className="w-full py-2.5 text-left" onClick={() => onOpen(q.person.id)}>
                <span className="block font-medium">{treeName(q.person)}</span>
                {q.check && <span className="block text-sm">{q.check}</span>}
                {q.gaps.length > 0 && <span className="block text-sm text-muted">{q.gaps.map((g) => gap[g]).join(", ")}</span>}
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="py-2.5 text-sm text-muted">{t("Nothing: every tile is complete.")}</li>}
        </ul>
      </section>
    </div>
  );
}
