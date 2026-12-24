"use client";

import { LocateFixed, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFamily } from "./family-context";
import { PageHeader } from "./page-header";
import { Sheet } from "./sheet";
import { useToast } from "./toast";
import { PersonDetail, PersonForm, TreeFace, type Relation } from "./tree-person";
import {
  addPerson,
  cloneTree,
  diffTree,
  EMPTY_TREE,
  indexTree,
  layoutTree,
  lifespan,
  linkParent,
  linkSiblings,
  loadTree,
  questions,
  saveTree,
  seedFamily,
  setUnion,
  TILE,
  treeName,
  type Gap,
} from "@/lib/family-tree";
import { matches } from "@/lib/people";
import type { TreeData, TreePerson } from "@/lib/types";

const TABLES = ["tree_people", "tree_parents", "tree_unions", "tree_stories"];
const ZOOMS = { min: 0.35, max: 1.4 };

type Open = { id: string } | { add: Relation; to: string | null };

// The family tree: one person in the middle, ancestors above, descendants
// below, brothers and sisters beside. Tap a tile for the details, from there
// put someone else in the middle. Fills up live while someone talks to Hem.
export function FamilyTree() {
  const { supabase, family, profile, members, me, kids, t } = useFamily();
  const toast = useToast();
  const [data, setData] = useState<TreeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"tree" | "people" | "ask">("tree");
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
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

  // Signed links to the portraits, asked again only when the set changes.
  const paths = (data?.people ?? []).map((p) => p.photo_path).filter(Boolean).sort().join("\n");
  useEffect(() => {
    if (!paths) return;
    supabase.storage
      .from("tree")
      .createSignedUrls(paths.split("\n"), 6 * 3600)
      .then(({ data }) => setPhotos(Object.fromEntries((data ?? []).flatMap((x) => (x.path && x.signedUrl ? [[x.path, x.signedUrl]] : [])))));
  }, [supabase, paths]);

  const tree = data ?? EMPTY_TREE;
  const ix = useMemo(() => indexTree(tree), [tree]);
  const ofMember = (id?: string) => tree.people.find((p) => p.member_id === id && id)?.id;
  // By default a child: both parents' sides show at once.
  const focus = (picked && ix.byId.has(picked) ? picked : null) ?? ofMember(kids[0]?.id) ?? ofMember(me?.id) ?? tree.people[0]?.id ?? null;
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
  const empty = data && data.people.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        module="tree"
        back="/"
        backLabel={t("Home")}
        title={t("Family tree")}
        action={!empty && data && <button className="btn" onClick={() => setOpen({ add: "alone", to: null })}>+ {t("Person")}</button>}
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
          <div className="grid grid-cols-3 rounded-full bg-accent-soft p-1 text-sm">
            {(["tree", "people", "ask"] as const).map((x) => (
              <button key={x} aria-pressed={tab === x} onClick={() => setTab(x)} className={`min-h-9 rounded-full ${tab === x ? "bg-[var(--pill)] font-semibold shadow-sm" : "text-muted"}`}>
                {x === "tree" ? t("Tree") : x === "people" ? t("People") : t("To ask")}
              </button>
            ))}
          </div>
          {tab === "tree" && focus && (
            <Canvas data={tree} focus={focus} photos={photos} onOpen={(id) => setOpen({ id })} onAddParent={(sex) => setOpen({ add: sex === "f" ? "mother" : sex === "m" ? "father" : "parent", to: focus })} />
          )}
          {tab === "people" && <PeopleList data={tree} photos={photos} onOpen={(id) => setOpen({ id })} />}
          {tab === "ask" && <ToAsk data={tree} onOpen={(id) => setOpen({ id })} />}
        </>
      )}

      <Sheet open={!!open && ("add" in open || !!current)} onClose={() => setOpen(null)} title={current ? treeName(current) : t("New person")}>
        {current && (
          <PersonDetail
            key={current.id}
            person={current}
            data={tree}
            ix={ix}
            mine={mine}
            photos={photos}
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

// The drawing, in a box you drag around; pinch or − / + to zoom.
function Canvas({ data, focus, photos, onOpen, onAddParent }: { data: TreeData; focus: string; photos: Record<string, string>; onOpen: (id: string) => void; onAddParent: (sex: "f" | "m" | "n") => void }) {
  const { memberById, t } = useFamily();
  const box = useRef<HTMLDivElement>(null);
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const [zoom, setZoom] = useState(0.8);
  const { nodes, lines, width, height } = useMemo(() => layoutTree(data, focus), [data, focus]);
  const people = useMemo(() => new Map(data.people.map((p) => [p.id, p])), [data]);
  const pad = 24;
  const middle = nodes.find((n) => n.id === focus);

  const recenter = useCallback(() => {
    const el = box.current;
    if (!el || !middle) return;
    el.scrollLeft = (middle.x + TILE.w / 2) * zoom + pad - el.clientWidth / 2;
    el.scrollTop = (middle.y + TILE.h / 2) * zoom + pad - el.clientHeight * 0.6;
  }, [middle, zoom]);
  // Someone else in the middle, or a new branch that moved them: bring them back into view.
  const spot = `${focus}:${middle?.x}:${middle?.y}`;
  useLayoutEffect(() => {
    recenter();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- not on every zoom step
  }, [spot]);

  // Zooming keeps what is in the middle of the box in the middle.
  const zoomTo = (z: number) => {
    const next = Math.min(ZOOMS.max, Math.max(ZOOMS.min, z));
    const el = box.current;
    if (el) {
      const at = (scroll: number, size: number) => ((scroll + size / 2 - pad) / zoom) * next + pad - size / 2;
      const [left, top] = [at(el.scrollLeft, el.clientWidth), at(el.scrollTop, el.clientHeight)];
      requestAnimationFrame(() => {
        el.scrollLeft = left;
        el.scrollTop = top;
      });
    }
    setZoom(next);
  };
  const spread = (e: React.TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);

  return (
    // data-sheet: pulling the tree down must not refresh the page.
    <div data-sheet className="card relative overflow-hidden p-0">
      <div
        ref={box}
        className="h-[calc(100dvh-21rem)] min-h-80 overflow-auto overscroll-contain"
        style={{ touchAction: "pan-x pan-y" }}
        onTouchStart={(e) => (pinch.current = e.touches.length === 2 ? { dist: spread(e), zoom } : null)}
        onTouchMove={(e) => pinch.current && e.touches.length === 2 && zoomTo((pinch.current.zoom * spread(e)) / pinch.current.dist)}
        onTouchEnd={() => (pinch.current = null)}
      >
        <div className="relative mx-auto" style={{ width: width * zoom + 2 * pad, height: height * zoom + 2 * pad + 48 /* clear of the zoom buttons */ }}>
          <div className="absolute origin-top-left" style={{ left: pad, top: pad, width, height, transform: `scale(${zoom})` }}>
            <svg aria-hidden width={width} height={height} className="absolute inset-0 overflow-visible">
              {lines.map((l, i) => (
                <path key={i} d={l.d} fill="none" stroke="var(--muted)" strokeOpacity={0.55} strokeWidth={2} strokeLinecap="round" strokeDasharray={l.dashed ? "2 6" : undefined} />
              ))}
            </svg>
            {nodes.map((n) => {
              const style = { left: n.x, top: n.y, width: TILE.w, height: TILE.h };
              if (!n.id)
                return (
                  <button key={n.key} style={style} onClick={() => onAddParent(n.ghost!)} className="absolute rounded-2xl border-2 border-dashed border-border bg-surface text-sm text-muted">
                    + {n.ghost === "f" ? t("Mother") : n.ghost === "m" ? t("Father") : t("Parent")}
                  </button>
                );
              const p = people.get(n.id)!;
              const color = memberById(p.member_id)?.color;
              return (
                <button
                  key={n.key}
                  style={{ ...style, borderColor: n.id === focus ? "var(--foreground)" : color ?? "var(--border)" }}
                  onClick={() => onOpen(p.id)}
                  className="absolute flex items-center gap-2 rounded-2xl border-2 bg-surface px-2 text-left"
                >
                  <TreeFace person={p} url={p.photo_path ? photos[p.photo_path] : undefined} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[0.82rem] font-semibold leading-tight">{p.first_names ?? "?"}</span>
                    {(p.last_name ?? p.married_name) && <span className="block truncate text-[0.72rem] leading-tight">{p.last_name ?? p.married_name}</span>}
                    <span className="block truncate text-[0.72rem] tabular-nums text-muted">{lifespan(p)}</span>
                  </span>
                  {n.hidden > 0 && (
                    <span title={t("{n} more relatives", { n: n.hidden })} className="absolute -right-2 -top-2 rounded-full bg-foreground px-1.5 py-0.5 text-[0.65rem] font-semibold leading-none text-background">
                      +{n.hidden}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="glass absolute bottom-3 right-3 flex rounded-full">
        <button className="grid h-11 w-11 place-items-center" aria-label={t("Zoom out")} onClick={() => zoomTo(zoom - 0.15)}><Minus size={18} /></button>
        <button className="grid h-11 w-11 place-items-center" aria-label={t("Back to the middle")} onClick={recenter}><LocateFixed size={18} /></button>
        <button className="grid h-11 w-11 place-items-center" aria-label={t("Zoom in")} onClick={() => zoomTo(zoom + 0.15)}><Plus size={18} /></button>
      </div>
    </div>
  );
}

function PeopleList({ data, photos, onOpen }: { data: TreeData; photos: Record<string, string>; onOpen: (id: string) => void }) {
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
              <TreeFace person={p} url={p.photo_path ? photos[p.photo_path] : undefined} />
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
