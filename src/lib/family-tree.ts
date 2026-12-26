import { fmtDate } from "./dates";
import { fold } from "./people";
import type { Member, TreeData, TreeParent, TreePerson, TreeStory, TreeUnion } from "./types";

// The family tree (/tree, connector get_family_tree / update_family_tree).
// No React here, and Supabase only in loadTree / saveTree: the app and the
// connector change a copy of the tree with the same functions, then save the difference.

type T = (key: string, vars?: Record<string, string | number>) => string;

export const PARENT_KINDS = ["birth", "adoptive", "step"] as const;
export const UNION_KINDS = ["married", "partners"] as const;
export const TREE_DATE = /^[~<>]?\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
export const EMPTY_TREE: TreeData = { people: [], parents: [], unions: [], stories: [] };

// ---- Names and dates

export const treeName = (p: TreePerson) => [p.first_names, p.last_name ?? p.married_name].filter(Boolean).join(" ") || "?";
export const isDead = (p: TreePerson) => p.deceased || !!p.death;
const year = (d: string | null) => (d ? Number(d.replace(/^[~<>]/, "").slice(0, 4)) : null);
// Sortable whatever the precision: "~1932" → "1932".
const sortKey = (d: string | null) => d?.replace(/^[~<>]/, "") ?? "9999";
const shortYear = (d: string) => (/^[~<>]/.test(d) ? d[0] : "") + year(d);

// "1932 – 2004", "~1932", "1932 – †", "† 2004"
export function lifespan(p: TreePerson) {
  if (p.birth) return p.death ? `${shortYear(p.birth)} – ${shortYear(p.death)}` : isDead(p) ? `${shortYear(p.birth)} – †` : shortYear(p.birth);
  return p.death ? `† ${shortYear(p.death)}` : isDead(p) ? "†" : "";
}

// "around 1932", "14 May 1932", "before 1950"
export function treeDateText(d: string, t: T) {
  const raw = d.replace(/^[~<>]/, "");
  const date =
    raw.length === 4 ? raw : fmtDate(`${raw.length === 7 ? `${raw}-01` : raw}T12:00:00`, raw.length === 7 ? { month: "long", year: "numeric" } : { day: "numeric", month: "long", year: "numeric" });
  return d[0] === "~" ? t("around {date}", { date }) : d[0] === "<" ? t("before {date}", { date }) : d[0] === ">" ? t("after {date}", { date }) : date;
}

const realDay = (iso: string) => iso.length < 10 || new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso;

// What people type → a tree date: "14/05/1932", "05/1932", "vers 1932", "before 1950". null = not understood.
export function parseTreeDate(input: string): string | null {
  let s = fold(input);
  let mark = "";
  const m = s.match(/^(~|<|>|vers|environ|env\.?|about|around|circa|ca\.?|c\.|omkring|cirka|avant|before|fore|apres|after|efter)\s*(?=\d)/);
  if (m) {
    mark = /^(<|avant|before|fore)/.test(m[1]) ? "<" : /^(>|apres|after|efter)/.test(m[1]) ? ">" : "~";
    s = s.slice(m[0].length);
  }
  const parts = s.split(/[/.\-\s]+/).filter(Boolean);
  if (!parts.length || parts.length > 3 || parts.some((x) => !/^\d+$/.test(x))) return null;
  if (parts[0].length !== 4) parts.reverse();
  const out = mark + parts.map((x, i) => (i ? x.padStart(2, "0") : x)).join("-");
  return TREE_DATE.test(out) && realDay(out.replace(/^[~<>]/, "")) ? out : null;
}

// ---- Who is whose

const byBirth = (a: TreePerson, b: TreePerson) => sortKey(a.birth).localeCompare(sortKey(b.birth)) || a.created_at.localeCompare(b.created_at);

export type TreeIndex = ReturnType<typeof indexTree>;
export function indexTree(data: TreeData) {
  const byId = new Map(data.people.map((p) => [p.id, p]));
  const up = new Map<string, TreeParent[]>();
  const down = new Map<string, TreeParent[]>();
  for (const l of data.parents) {
    up.set(l.child_id, [...(up.get(l.child_id) ?? []), l]);
    down.set(l.parent_id, [...(down.get(l.parent_id) ?? []), l]);
  }
  const get = (ids: string[]) => [...new Set(ids)].map((id) => byId.get(id)).filter((p): p is TreePerson => !!p);
  // Father on the left, mother on the right, as trees are usually drawn. Step-parents are left out.
  const parents = (id: string) =>
    get((up.get(id) ?? []).filter((l) => l.kind !== "step").map((l) => l.parent_id)).sort((a, b) => (a.sex === "m" ? 0 : a.sex ? 2 : 1) - (b.sex === "m" ? 0 : b.sex ? 2 : 1));
  const children = (id: string) => get((down.get(id) ?? []).filter((l) => l.kind !== "step").map((l) => l.child_id)).sort(byBirth);
  const stepParents = (id: string) => get((up.get(id) ?? []).filter((l) => l.kind === "step").map((l) => l.parent_id));
  const siblings = (id: string) => get(parents(id).flatMap((p) => children(p.id).map((c) => c.id)).filter((x) => x !== id)).sort(byBirth);
  const unionOf = (a: string, b: string) => data.unions.find((u) => (u.a_id === a && u.b_id === b) || (u.a_id === b && u.b_id === a));
  // Recorded couples, then the other parent of their children.
  const partners = (id: string) =>
    get([
      ...data.unions
        .filter((u) => u.a_id === id || u.b_id === id)
        .sort((a, b) => sortKey(a.start_date).localeCompare(sortKey(b.start_date)))
        .map((u) => (u.a_id === id ? u.b_id : u.a_id)),
      ...children(id).flatMap((c) => parents(c.id).map((p) => p.id)).filter((x) => x !== id),
    ]);
  return { byId, parents, children, stepParents, siblings, partners, unionOf };
}

// Distance to every ancestor, themselves included (0).
function ancestorsOf(ix: TreeIndex, id: string) {
  const dist = new Map([[id, 0]]);
  const queue = [id];
  for (let i = 0; i < queue.length; i++) {
    for (const p of ix.parents(queue[i])) {
      if (dist.has(p.id)) continue;
      dist.set(p.id, dist.get(queue[i])! + 1);
      queue.push(p.id);
    }
  }
  return dist;
}

// f / m / n = the word for a woman, a man, or when we don't know. Translated with t().
const KIN = {
  parent: { f: "Mother", m: "Father", n: "Parent" },
  grandparent: { f: "Grandmother", m: "Grandfather", n: "Grandparent" },
  greatGrandparent: { f: "Great-grandmother", m: "Great-grandfather", n: "Great-grandparent" },
  ancestor: { f: "Ancestor", m: "Ancestor", n: "Ancestor" },
  child: { f: "Daughter", m: "Son", n: "Child" },
  grandchild: { f: "Granddaughter", m: "Grandson", n: "Grandchild" },
  greatGrandchild: { f: "Great-granddaughter", m: "Great-grandson", n: "Great-grandchild" },
  descendant: { f: "Descendant", m: "Descendant", n: "Descendant" },
  sibling: { f: "Sister", m: "Brother", n: "Brother or sister" },
  half: { f: "Half-sister", m: "Half-brother", n: "Half-sibling" },
  aunt: { f: "Aunt", m: "Uncle", n: "Aunt or uncle" },
  greatAunt: { f: "Great-aunt", m: "Great-uncle", n: "Great-aunt or great-uncle" },
  niece: { f: "Niece", m: "Nephew", n: "Niece or nephew" },
  cousin: { f: "Cousin (she)", m: "Cousin (he)", n: "Cousin" },
  relative: { f: "Relative", m: "Relative", n: "Relative" },
  partner: { f: "Partner (she)", m: "Partner (he)", n: "Partner" },
} as const;

// What `id` is to `from` ("Grandmother"), as an English key for t(); null when not related.
export function kinship(ix: TreeIndex, id: string, from: string): string | null {
  const p = ix.byId.get(id);
  if (!p || id === from) return null;
  const word = (k: keyof typeof KIN) => KIN[k][p.sex ?? "n"];
  const mine = ancestorsOf(ix, from);
  const theirs = ancestorsOf(ix, id);
  let best: [number, number] | null = null;
  for (const [a, up] of mine) {
    const dn = theirs.get(a);
    if (dn !== undefined && (!best || up + dn < best[0] + best[1])) best = [up, dn];
  }
  if (!best) return ix.partners(from).some((x) => x.id === id) ? word("partner") : null;
  const [up, dn] = best;
  if (dn === 0) return word(up === 1 ? "parent" : up === 2 ? "grandparent" : up === 3 ? "greatGrandparent" : "ancestor");
  if (up === 0) return word(dn === 1 ? "child" : dn === 2 ? "grandchild" : dn === 3 ? "greatGrandchild" : "descendant");
  if (up === 1 && dn === 1) {
    const a = ix.parents(from);
    const b = ix.parents(id);
    return word(a.length === 2 && b.length === 2 && a.some((x) => !b.includes(x)) ? "half" : "sibling");
  }
  if (dn === 1) return word(up === 2 ? "aunt" : up === 3 ? "greatAunt" : "relative");
  if (up === 1) return word(dn === 2 ? "niece" : "relative");
  return word(up === 2 && dn === 2 ? "cousin" : "relative");
}

// ---- What is left to ask, closest generations first

export type Gap = "name" | "birth_name" | "parents" | "birth" | "birth_place" | "death" | "story";
export type Question = { person: TreePerson; check: string | null; gaps: Gap[] };

export function questions(data: TreeData, thisYear = new Date().getFullYear()): Question[] {
  const ix = indexTree(data);
  // How far from the family's own members: their parents and grandparents come first.
  const dist = new Map(data.people.filter((p) => p.member_id).map((p) => [p.id, 0]));
  const queue = [...dist.keys()];
  for (let i = 0; i < queue.length; i++) {
    for (const p of [...ix.parents(queue[i]), ...ix.children(queue[i]), ...ix.partners(queue[i])]) {
      if (dist.has(p.id)) continue;
      dist.set(p.id, dist.get(queue[i])! + 1);
      queue.push(p.id);
    }
  }
  const told = new Set(data.stories.flatMap((s) => s.person_ids));
  return data.people
    .map((p) => {
      const gaps: Gap[] = [];
      if (!p.first_names) gaps.push("name");
      else if (!p.last_name) gaps.push(p.married_name ? "birth_name" : "name");
      if (ix.parents(p.id).length < 2) gaps.push("parents");
      if (!p.birth) gaps.push("birth");
      if (!p.birth_place) gaps.push("birth_place");
      if (!p.death && (p.deceased || (year(p.birth) ?? thisYear) < thisYear - 105)) gaps.push("death");
      if (!told.has(p.id) && !p.member_id) gaps.push("story");
      return { person: p, check: p.to_check, gaps };
    })
    .filter((q) => q.check || q.gaps.length)
    .sort((a, b) => Number(!!b.check) - Number(!!a.check) || (dist.get(a.person.id) ?? 99) - (dist.get(b.person.id) ?? 99));
}

// ---- Drawing: ancestors above, descendants below, brothers and sisters beside the person in the middle

// A portrait with the name under it; `mid` = the height of the face, where couples are joined.
export const TILE = { w: 112, h: 146, mid: 46, gapX: 16, gapY: 48 };
export type TreeNode = { key: string; x: number; y: number; id: string | null; ghost?: "f" | "m" | "n"; hidden: number };
export type TreeLine = { d: string; dashed?: boolean; to?: string }; // to = the child it leads to

const MAX_UP = 7;
const MAX_DOWN = 6;

export function layoutTree(data: TreeData, focus: string) {
  const ix = indexTree(data);
  const { w: W, h: H, mid: MID, gapX: GX, gapY: GY } = TILE;
  const nodes: TreeNode[] = [];
  const lines: TreeLine[] = [];
  const put = (id: string | null, cx: number, y: number, key: string, ghost?: "f" | "m" | "n") => nodes.push({ key, id, x: cx - W / 2, y, ghost, hidden: 0 });
  type Block = { w: number; draw: (x: number, y: number) => number }; // draw → the person's centre
  const total = (bs: Block[]) => bs.reduce((n, b) => n + b.w, 0) + Math.max(0, bs.length - 1) * GX;

  // From (x, y) down to a bar, along it, and down to a child: one line with round corners.
  const elbow = (x: number, y: number, barY: number, cx: number, childY: number, to: string, dashed?: boolean) => {
    const r = Math.min(14, Math.abs(cx - x) / 2, barY - y, childY - barY);
    const dir = Math.sign(cx - x);
    const d =
      Math.abs(cx - x) < 1
        ? `M${x} ${y}L${cx} ${childY}`
        : `M${x} ${y}L${x} ${barY - r}Q${x} ${barY} ${x + dir * r} ${barY}L${cx - dir * r} ${barY}Q${cx} ${barY} ${cx} ${barY + r}L${cx} ${childY}`;
    lines.push({ d, to, dashed });
  };
  // Where the children of a couple (or of one parent) hang from.
  const stem = (centres: number[], y: number) => {
    const [a, b] = [Math.min(...centres), Math.max(...centres)];
    if (centres.length > 1) lines.push({ d: `M${a} ${y + MID}L${b} ${y + MID}` });
    return { x: (a + b) / 2, y: centres.length > 1 ? y + MID : y + H };
  };

  // A person's ancestors, each couple side by side over its child. Returns the row of parents.
  function parentRow(id: string, depth: number, path: string[]) {
    const known = depth >= MAX_UP ? [] : ix.parents(id).filter((p) => !path.includes(p.id));
    const blocks: Block[] = known.map((p) => ancestor(p.id, depth + 1, [...path, p.id]));
    if (depth === 0 && known.length < 2) {
      const ghost = (g: "f" | "m" | "n"): Block => ({ w: W, draw: (x, y) => (put(null, x + W / 2, y, `ghost-${g}`, g), x + W / 2) });
      const sex = known[0]?.sex;
      if (!known.length) blocks.push(ghost("m"), ghost("f"));
      else if (sex === "f") blocks.unshift(ghost("m"));
      else blocks.push(ghost(sex === "m" ? "f" : "n"));
    }
    return blocks;
  }
  // y = the top of the person's own tile; ancestors go up from there.
  function ancestor(id: string, depth: number, path: string[]): Block {
    const row = parentRow(id, depth, path);
    return {
      w: Math.max(W, total(row)),
      draw(x, y) {
        let cx = x + Math.max(W, total(row)) / 2;
        if (row.length) {
          const from = drawParents(row, x + (Math.max(W, total(row)) - total(row)) / 2, y);
          cx = from.x;
          elbow(from.x, from.y, y - GY / 2, cx, y, id);
        }
        put(id, cx, y, path.join("/"));
        return cx;
      },
    };
  }
  function drawParents(row: Block[], x: number, childY: number) {
    const y = childY - GY - H;
    const centres = row.map((b) => {
      const cx = b.draw(x, y);
      x += b.w + GX;
      return cx;
    });
    return stem(centres, y);
  }

  // A person, their partners beside them, and under each couple its children.
  function descendants(id: string, depth: number, path: string[]): Block & { unit: number; left: number; right: number } {
    const partners = ix.partners(id).filter((p) => !path.includes(p.id)).map((p) => p.id);
    const unit = partners.length > 1 ? [partners[0], id, ...partners.slice(1)] : [id, ...partners];
    const kids = depth >= MAX_DOWN ? [] : ix.children(id).filter((c) => !path.includes(c.id));
    // In tile order so lines don't cross; children with nobody else known hang from the person alone.
    const groups = unit
      .map((who) => ({
        who,
        blocks: kids
          .filter((c) => {
            const other = ix.parents(c.id).find((p) => p.id !== id && unit.includes(p.id))?.id;
            return (other ?? id) === who;
          })
          .map((c) => ({ id: c.id, block: descendants(c.id, depth + 1, [...path, c.id]) })),
      }))
      .filter((g) => g.blocks.length);
    const unitW = unit.length * W + (unit.length - 1) * GX;
    const kidsW = total(groups.flatMap((g) => g.blocks.map((b) => b.block)));
    const w = Math.max(unitW, kidsW);
    const at = (who: string) => (w - unitW) / 2 + unit.indexOf(who) * (W + GX) + W / 2;
    return {
      w,
      unit: at(id),
      left: (w - unitW) / 2,
      right: (w + unitW) / 2,
      draw(x, y) {
        for (const who of unit) {
          put(who, x + at(who), y, `${path.join("/")}${who === id ? "" : `+${who}`}`);
          if (who !== id) lines.push({ d: `M${x + at(id)} ${y + MID}L${x + at(who)} ${y + MID}`, dashed: ix.unionOf(id, who)?.ended });
        }
        let kx = x + (w - kidsW) / 2;
        groups.forEach((g, i) => {
          // Each couple has its own bar height, so two families never look like one.
          const barY = y + H + GY / 2 + (i - (groups.length - 1) / 2) * 9;
          const side = unit.indexOf(g.who) < unit.indexOf(id) ? 1 : -1;
          const from = g.who === id ? x + at(id) : x + at(g.who) + (side * (W + GX)) / 2;
          for (const { id: kid, block } of g.blocks) {
            const cx = block.draw(kx, y + H + GY);
            elbow(from, g.who === id ? y + H : y + MID, barY, cx, y + H + GY, kid);
            kx += block.w + GX;
          }
        });
        return x + at(id);
      },
    };
  }

  const me = ix.byId.get(focus);
  if (!me) return { nodes, lines, width: 0, height: 0 };
  // Parents first: the person stands under the middle of the couple.
  const barY = -GY / 2;
  const row = parentRow(focus, 0, [focus]);
  const from = drawParents(row, 0, 0);
  const cx = from.x;
  const own = descendants(focus, 0, [focus]);
  own.draw(cx - own.unit, 0);
  elbow(from.x, from.y, barY, cx, 0, focus);
  const sibs = ix.siblings(focus);
  const older = sibs.filter((s) => byBirth(s, me) < 0);
  const step = W + GX;
  sibs.forEach((s) => {
    const i = older.indexOf(s);
    const sx =
      i >= 0
        ? cx - own.unit + own.left - (older.length - i) * step + W / 2
        : cx - own.unit + own.right + (sibs.indexOf(s) - older.length + 1) * step - W / 2;
    const half = (kinship(ix, s.id, focus) ?? "").startsWith("Half");
    put(s.id, sx, 0, `sibling/${s.id}`);
    elbow(from.x, from.y, barY, sx, 0, s.id, half);
  });

  // How many close relatives of each tile are not drawn: "there is more here".
  const drawn = new Set(nodes.map((n) => n.id));
  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const seen = new Map<string, number>();
  for (const n of nodes) {
    n.x -= minX;
    n.y -= minY;
    if (!n.id) continue;
    // Keyed by person, so a tile glides to its new place when someone else takes the middle.
    const times = seen.get(n.id) ?? 0;
    seen.set(n.id, times + 1);
    n.key = times ? `${n.id}/${times}` : n.id;
    const near = new Set([...ix.parents(n.id), ...ix.children(n.id), ...ix.partners(n.id), ...ix.siblings(n.id)].map((p) => p.id));
    n.hidden = [...near].filter((id) => !drawn.has(id)).length;
  }
  return {
    nodes,
    lines: lines.map((l) => ({ ...l, d: shift(l.d, -minX, -minY) })),
    width: Math.max(...nodes.map((n) => n.x)) + W,
    height: Math.max(...nodes.map((n) => n.y)) + H,
  };
}

// Every number pair in a path is an absolute point.
const shift = (d: string, dx: number, dy: number) => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${+x + dx} ${+y + dy}`);

// ---- Branches: each of the four grandparents of `home` has a colour, shared by all their ancestors

// Who belongs to which of the four branches (0-1 the father's side, 2-3 the mother's). An aunt
// has both of her parents'. People who only married in, and `home`'s own generation, have no single side.
export function branchesOf(ix: TreeIndex, home: string) {
  const seeds = new Map<string, number[]>();
  const heads: { branch: number; person: TreePerson }[] = [];
  // Two people in father / mother order; one alone goes to the side their sex says.
  const slots = (list: TreePerson[]) => list.slice(0, 2).map((p, i) => ({ p, slot: list.length === 1 ? (p.sex === "f" ? 1 : 0) : i }));
  for (const { p: parent, slot } of slots(ix.parents(home))) {
    seeds.set(parent.id, [slot * 2, slot * 2 + 1]);
    for (const g of slots(ix.parents(parent.id))) {
      const branch = slot * 2 + g.slot;
      heads.push({ branch, person: g.p });
      for (const id of ancestorsOf(ix, g.p.id).keys()) if (!seeds.has(id)) seeds.set(id, [branch]);
    }
  }
  const done = new Map<string, number[]>();
  const of = (id: string): number[] => {
    const known = seeds.get(id) ?? done.get(id);
    if (known) return known;
    done.set(id, []); // guards against a loop
    const all = [...new Set(ix.parents(id).flatMap((p) => of(p.id)))].sort();
    done.set(id, all);
    return all;
  };
  return { heads, of };
}

// ---- Changing a copy of the tree

export const cloneTree = (d: TreeData): TreeData => structuredClone(d);

export function addPerson(d: TreeData, fields: Partial<TreePerson>): TreePerson {
  const p: TreePerson = {
    id: crypto.randomUUID(),
    member_id: null,
    first_names: null,
    last_name: null,
    married_name: null,
    nickname: null,
    sex: null,
    birth: null,
    birth_place: null,
    death: null,
    death_place: null,
    deceased: false,
    occupation: null,
    notes: null,
    to_check: null,
    photo_path: null,
    created_at: new Date().toISOString(),
    ...fields,
  };
  d.people.push(p);
  return p;
}

export function removePerson(d: TreeData, id: string) {
  d.people = d.people.filter((p) => p.id !== id);
  d.parents = d.parents.filter((l) => l.child_id !== id && l.parent_id !== id);
  d.unions = d.unions.filter((u) => u.a_id !== id && u.b_id !== id);
  d.stories.forEach((s) => (s.person_ids = s.person_ids.filter((x) => x !== id)));
}

// Someone we know nothing about: only there to tie brothers and sisters together.
const isPlaceholder = (d: TreeData, id: string) => {
  const p = d.people.find((x) => x.id === id);
  return !!p && !p.first_names && !p.last_name && !p.married_name && !p.nickname && !p.birth && !p.death && !p.notes && !p.member_id && !p.photo_path;
};

export function linkParent(d: TreeData, childId: string, parentId: string, kind: TreeParent["kind"] = "birth") {
  const label = (id: string) => treeName(d.people.find((p) => p.id === id)!);
  if (childId === parentId) throw new Error(`${label(childId)} can't be their own parent.`);
  if (ancestorsOf(indexTree(d), parentId).has(childId)) throw new Error(`${label(childId)} is already an ancestor of ${label(parentId)}: can't be their child too.`);
  const link = d.parents.find((l) => l.child_id === childId && l.parent_id === parentId);
  if (link) {
    link.kind = kind;
    return;
  }
  // The real parent takes the unknown one's place, for all the brothers and sisters at once.
  const unknown = kind === "birth" && !isPlaceholder(d, parentId) ? d.parents.find((l) => l.child_id === childId && l.kind === "birth" && isPlaceholder(d, l.parent_id)) : undefined;
  const kids = unknown ? d.parents.filter((l) => l.parent_id === unknown.parent_id).map((l) => l.child_id) : [childId];
  if (unknown) removePerson(d, unknown.parent_id);
  for (const kid of kids) {
    if (kid === parentId || d.parents.some((l) => l.child_id === kid && l.parent_id === parentId)) continue;
    const birth = d.parents.filter((l) => l.child_id === kid && l.kind === "birth");
    if (kind === "birth" && birth.length >= 2)
      throw new Error(`${label(kid)} already has two birth parents (${birth.map((l) => label(l.parent_id)).join(" and ")}). Remove the wrong one first, or use kind adoptive / step.`);
    d.parents.push({ child_id: kid, parent_id: parentId, kind });
  }
}

export function linkParents(d: TreeData, childId: string, parentIds: string[], kind: TreeParent["kind"] = "birth") {
  // Those who shared the unknown parent get every parent named now, not only the first.
  const shared = d.parents.find((l) => l.child_id === childId && l.kind === "birth" && isPlaceholder(d, l.parent_id));
  const kids = kind === "birth" && shared ? d.parents.filter((l) => l.parent_id === shared.parent_id).map((l) => l.child_id) : [childId];
  for (const parent of parentIds) for (const kid of kids) linkParent(d, kid, parent, kind);
}

export function linkSiblings(d: TreeData, a: string, b: string) {
  if (a === b) return;
  const birth = (id: string) => d.parents.filter((l) => l.child_id === id && l.kind !== "step");
  const [pa, pb] = [birth(a), birth(b)];
  if (pa.some((x) => pb.some((y) => y.parent_id === x.parent_id))) return;
  const [from, to] = pa.length ? [pa, b] : [pb, a];
  if (pa.length && pb.length) {
    // One of the two only had an unknown parent: they join the known family.
    const known = pa.every((l) => isPlaceholder(d, l.parent_id)) ? pb : pb.every((l) => isPlaceholder(d, l.parent_id)) ? pa : null;
    if (!known) throw new Error(`${treeName(d.people.find((p) => p.id === a)!)} and ${treeName(d.people.find((p) => p.id === b)!)} have different parents. For a half-sibling, give the parent they share in "parents".`);
    return linkParents(d, known === pa ? b : a, known.map((l) => l.parent_id));
  }
  if (from.length) return from.forEach((l) => linkParent(d, to, l.parent_id, l.kind));
  const unknown = addPerson(d, {});
  d.parents.push({ child_id: a, parent_id: unknown.id, kind: "birth" }, { child_id: b, parent_id: unknown.id, kind: "birth" });
}

export function setUnion(d: TreeData, a: string, b: string, fields: Partial<Omit<TreeUnion, "id" | "a_id" | "b_id">> = {}) {
  if (a === b) throw new Error("A couple needs two different people.");
  let u = indexTree(d).unionOf(a, b);
  if (!u) {
    u = { id: crypto.randomUUID(), a_id: a, b_id: b, kind: "married", start_date: null, place: null, ended: false, end_date: null };
    d.unions.push(u);
  }
  return Object.assign(u, fields);
}

// The same person entered twice: `keep` takes what it lacks, all the links and the stories.
export function mergePeople(d: TreeData, keepId: string, dropId: string) {
  const keep = d.people.find((p) => p.id === keepId)!;
  const drop = d.people.find((p) => p.id === dropId)!;
  if (keepId === dropId) throw new Error("These are already the same entry.");
  if (keep.member_id && drop.member_id) throw new Error("These are two different members of the family.");
  const ix = indexTree(d);
  if (ancestorsOf(ix, keepId).has(dropId) || ancestorsOf(ix, dropId).has(keepId)) throw new Error("One is an ancestor of the other: they can't be the same person.");
  const texts = { notes: [keep.notes, drop.notes].filter(Boolean).join("\n") || null, to_check: [keep.to_check, drop.to_check].filter(Boolean).join("\n") || null };
  for (const [k, v] of Object.entries(drop)) if ((keep as Record<string, unknown>)[k] == null) (keep as Record<string, unknown>)[k] = v;
  Object.assign(keep, texts, { deceased: keep.deceased || drop.deceased });
  const swap = (id: string) => (id === dropId ? keepId : id);
  const links = d.parents.filter((l) => l.child_id === dropId || l.parent_id === dropId);
  const unions = d.unions.filter((u) => u.a_id === dropId || u.b_id === dropId);
  d.stories.forEach((s) => (s.person_ids = [...new Set(s.person_ids.map(swap))]));
  removePerson(d, dropId);
  for (const l of links) linkParent(d, swap(l.child_id), swap(l.parent_id), l.kind);
  // New rows: the old ones go away with the person dropped.
  for (const u of unions) if (swap(u.a_id) !== swap(u.b_id) && !indexTree(d).unionOf(swap(u.a_id), swap(u.b_id))) d.unions.push({ ...u, id: crypto.randomUUID(), a_id: swap(u.a_id), b_id: swap(u.b_id) });
}

type SeedMember = Pick<Member, "id" | "name" | "birthdate" | "profile_id">;
export const personOfMember = (m: SeedMember): Partial<TreePerson> => ({ member_id: m.id, first_names: m.name, birth: m.birthdate });

// An empty tree starts with the family itself: the kids under their parents.
export function seedFamily(d: TreeData, members: SeedMember[]) {
  const made = members.map((m) => ({ m, p: addPerson(d, personOfMember(m)) }));
  const adults = made.filter((x) => x.m.profile_id);
  if (adults.length > 2) return; // more accounts than two parents: don't guess who is whose
  for (const kid of made.filter((x) => !x.m.profile_id)) for (const a of adults) linkParent(d, kid.p.id, a.p.id);
}

// Things that can't be right, to ask again rather than to refuse.
export function oddities(d: TreeData, ids?: Set<string>): string[] {
  const ix = indexTree(d);
  const out: string[] = [];
  for (const p of d.people) {
    const b = year(p.birth);
    const x = year(p.death);
    const concerned = !ids || ids.has(p.id);
    if (concerned && b && x && x < b) out.push(`${treeName(p)} dies (${p.death}) before being born (${p.birth}).`);
    if (concerned && b && x && x - b > 110) out.push(`${treeName(p)} would have lived ${x - b} years.`);
    for (const c of ix.children(p.id)) {
      if (ids && !ids.has(p.id) && !ids.has(c.id)) continue;
      const cb = year(c.birth);
      if (!cb) continue;
      if (b && cb - b < 14) out.push(`${treeName(p)} (born ${p.birth}) would be ${cb - b} at the birth of ${treeName(c)} (${c.birth}).`);
      if (b && p.sex === "f" && cb - b > 55) out.push(`${treeName(p)} would be ${cb - b} at the birth of ${treeName(c)}.`);
      if (x && cb > x + 1) out.push(`${treeName(c)} (born ${c.birth}) after the death of ${treeName(p)} (${p.death}).`);
    }
  }
  return out;
}

// ---- Finding someone by name: trees are full of namesakes, so never guess

export type Found = { hit: TreePerson } | { several: TreePerson[] } | null;
export function findInTree(people: TreePerson[], name: string): Found {
  const byId = people.find((p) => p.id === name.trim());
  if (byId) return { hit: byId };
  const n = fold(name).replace(/\s+/g, " ");
  if (!n) return null;
  const answer = (list: TreePerson[]): Found => (list.length === 1 ? { hit: list[0] } : list.length ? { several: list } : null);
  const full = (p: TreePerson) => {
    const firsts = [p.first_names, p.first_names?.split(/\s+/)[0], p.nickname].filter(Boolean);
    return [...firsts.flatMap((f) => [p.last_name, p.married_name].filter(Boolean).map((l) => fold(`${f} ${l}`))), ...firsts.map((f) => fold(f!))];
  };
  const words = (p: TreePerson) => fold([p.first_names, p.last_name, p.married_name, p.nickname].filter(Boolean).join(" ")).split(/\s+/);
  return answer(people.filter((p) => full(p).includes(n))) ?? answer(people.filter((p) => n.split(" ").every((w) => words(p).includes(w))));
}

// "Marie-Louise" and "Marie Louise" are written both ways.
const given = (s: string | null) => fold(s ?? "").replace(/[\s-]+/g, " ");

// Entries that may be the same person: same first name, and nothing that tells them apart.
// A double name counts whole ("Marie-Louise" isn't "Marie-Christine"), and nobody is their own ancestor.
export function lookalikes(d: TreeData, p: TreePerson) {
  const ix = indexTree(d);
  const usual = (x: TreePerson) => given(x.first_names?.trim().split(/\s+/)[0] ?? null);
  const same = (a: string | null, b: string | null) => !a || !b || fold(a) === fold(b);
  const near = (a: number | null, b: number | null) => !a || !b || Math.abs(a - b) <= 3;
  const line = (a: string, b: string) => ancestorsOf(ix, a).has(b) || ancestorsOf(ix, b).has(a);
  return d.people.filter(
    (x) =>
      x.id !== p.id &&
      !!usual(x) &&
      (usual(x) === usual(p) || given(x.first_names) === given(p.first_names)) &&
      same(x.last_name, p.last_name) &&
      near(year(x.birth), year(p.birth)) &&
      !line(x.id, p.id) &&
      !ix.stepParents(x.id).includes(p) &&
      !ix.stepParents(p.id).includes(x),
  );
}

// Who in the tree a contact's name may be: everyone it matches, and those whose surname
// isn't known yet ("Marie-Louise Bermond" may be our "Marie-Louise").
export function namesakes(people: TreePerson[], name: string): TreePerson[] {
  const found = findInTree(people, name);
  const n = given(name);
  const more = people.filter((p) => {
    const first = given(p.first_names);
    return first && (n === first || (n.startsWith(`${first} `) && !p.last_name && !p.married_name));
  });
  return [...new Set([...(found ? ("hit" in found ? [found.hit] : found.several) : []), ...more])];
}

// ---- One interview turn, as the connector sends it

export type TreeInput = {
  people?: ({
    name: string;
    ref?: string;
    new?: boolean;
    parents?: string[];
    parent_kind?: TreeParent["kind"];
    children?: string[];
    siblings?: string[];
    notes_mode?: "add" | "replace" | "clear";
  } & Partial<Record<"first_names" | "last_name" | "married_name" | "nickname" | "birth" | "birth_place" | "death" | "death_place" | "occupation" | "notes" | "to_check", string>> & {
      sex?: "f" | "m";
      deceased?: boolean;
    })[];
  couples?: { a: string; b: string; kind?: TreeUnion["kind"]; start?: string; place?: string; ended?: boolean; end?: string }[];
  stories?: { about: string[]; text: string; title?: string; period?: string; told_by?: string }[];
  told_by?: string;
};

const FIELDS = ["first_names", "last_name", "married_name", "nickname", "birth", "birth_place", "death", "death_place", "occupation", "to_check"] as const;

// Works everything out on a copy: an unclear name stops it before anything is written.
export function applyInput(before: TreeData, input: TreeInput, members: SeedMember[], today: string) {
  const d = cloneTree(before);
  if (!d.people.length) seedFamily(d, members);
  const refs = new Map<string, string>();
  const matched = new Map<string, string>(); // what was said → who it was taken for

  const describe = (p: TreePerson) => [treeName(p) === "?" ? "(unknown parent)" : treeName(p), lifespan(p) && `(${lifespan(p)})`, `id ${p.id}`].filter(Boolean).join(" ");
  const make = (name: string, forceNew = false, given: { first_names?: string; last_name?: string } = {}) => {
    // First name / surname as given, else the first word and the rest.
    const words = name.trim().split(/\s+/);
    const surname = given.last_name?.trim();
    const cut = surname && fold(name).endsWith(` ${fold(surname)}`) ? name.trim().slice(0, -surname.length).trim() : null;
    const first = given.first_names?.trim() || cut || (surname ? name.trim() : words[0]);
    const last = surname || (given.first_names ? null : words.slice(1).join(" ") || null);
    // "Guillaume" or "Guillaume Martin" when that member of the family isn't in the tree yet.
    const member = forceNew ? undefined : members.find((m) => fold(m.name) === fold(words[0]) && !d.people.some((p) => p.member_id === m.id));
    return addPerson(d, { ...(member ? personOfMember(member) : {}), first_names: first, last_name: last });
  };
  const resolve = (name: string): TreePerson => {
    const ref = refs.get(fold(name));
    if (ref) return d.people.find((p) => p.id === ref)!;
    const found = findInTree(d.people, name);
    if (found && "several" in found) throw new Error(`Several people match "${name}": ${found.several.map(describe).join("; ")}. Ask which one, then pass the id. Nothing was saved.`);
    const p = found?.hit ?? make(name);
    if (found) matched.set(name, describe(p));
    return p;
  };
  const date = (v: string, what: string) => {
    const out = v.trim() ? parseTreeDate(v) : null;
    if (v.trim() && !out) throw new Error(`Can't read the ${what} date "${v}". Use 1932, 1932-05, 1932-05-14, or ~1932 (about), <1932 (before), >1932 (after). Nothing was saved.`);
    return out;
  };

  // Everyone first, so links can name people described later in the same call.
  const described = (input.people ?? []).map((x) => {
    // The same newcomer described twice in one call is one person.
    const p = x.new ? make(x.name, true, x) : (() => {
      const known = refs.has(fold(x.name)) || findInTree(d.people, x.name);
      return known ? resolve(x.name) : make(x.name, false, x);
    })();
    // A namesake is the classic mistake of a tree: a name that contradicts the one
    // on file means someone else, unless the entry was given by its id.
    if (!x.new && x.name.trim() !== p.id) {
      const other = (["last_name", "first_names"] as const).find((f) => x[f]?.trim() && p[f] && fold(x[f]!) !== fold(p[f]!) && !fold(x[f]!).startsWith(`${fold(p[f]!)} `));
      if (other) throw new Error(`"${x.name}" matches ${describe(p)}, whose ${other} is "${p[other]}", not "${x[other]}". Same person: pass that id as name. Someone else: pass new: true. Nothing was saved.`);
    }
    refs.set(fold(x.ref ?? x.name), p.id);
    for (const f of FIELDS) {
      const v = x[f];
      if (v !== undefined) p[f] = f === "birth" || f === "death" ? date(v, f) : v.trim() || null;
    }
    // Notes add up over the interview. Losing some takes an explicit mode: an empty text alone does nothing.
    const note = x.notes?.trim();
    if (x.notes_mode === "clear") {
      if (note) throw new Error(`notes_mode "clear" empties the notes of ${describe(p)}: leave notes out, or use "replace". Nothing was saved.`);
      p.notes = null;
    } else if (x.notes_mode === "replace") {
      if (!note) throw new Error(`notes_mode "replace" needs the new notes of ${describe(p)}. To empty them, use "clear". Nothing was saved.`);
      p.notes = note;
    } else if (note && !p.notes?.includes(note)) p.notes = p.notes ? `${p.notes}\n${note}` : note;
    if (x.sex) p.sex = x.sex;
    if (x.deceased !== undefined) p.deceased = x.deceased;
    if (p.death) p.deceased = true;
    return { x, p };
  });
  // Parents before siblings: a brother then gets the parents just given.
  for (const { x, p } of described) if (x.parents?.length) linkParents(d, p.id, x.parents.map((n) => resolve(n).id), x.parent_kind);
  for (const { x, p } of described) for (const n of x.children ?? []) linkParents(d, resolve(n).id, [p.id], x.parent_kind);
  for (const { x, p } of described) for (const n of x.siblings ?? []) linkSiblings(d, p.id, resolve(n).id);
  for (const c of input.couples ?? []) {
    setUnion(d, resolve(c.a).id, resolve(c.b).id, {
      ...(c.kind ? { kind: c.kind } : {}),
      ...(c.start !== undefined ? { start_date: date(c.start, "wedding") } : {}),
      ...(c.place !== undefined ? { place: c.place.trim() || null } : {}),
      ...(c.ended !== undefined ? { ended: c.ended } : {}),
      ...(c.end !== undefined ? { end_date: date(c.end, "end"), ended: true } : {}),
    });
  }
  for (const s of input.stories ?? []) {
    d.stories.push({
      id: crypto.randomUUID(),
      person_ids: [...new Set(s.about.map((n) => resolve(n).id))],
      title: s.title?.trim() || null,
      body: s.text.trim(),
      period: s.period?.trim() || null,
      told_by: (s.told_by ?? input.told_by)?.trim() || null,
      told_on: today,
      created_at: new Date().toISOString(),
    });
  }

  const diff = diffTree(before, d);
  const touched = new Set([...diff.newPeople, ...diff.changedPeople].map((p) => p.id));
  for (const l of diff.links) touched.add(l.child_id).add(l.parent_id);
  return {
    after: d,
    diff,
    created: diff.newPeople.map(describe),
    updated: diff.changedPeople.map(describe),
    matched: Object.fromEntries(matched),
    odd: oddities(d, touched),
    // Two newcomers who look alike are one pair, not two.
    maybeSame: diff.newPeople.flatMap((p, i) => lookalikes(d, p).filter((x) => !diff.newPeople.slice(0, i).includes(x)).map((x) => `${describe(p)} ↔ ${describe(x)}`)),
  };
}

// ---- Loading and saving

export function diffTree(a: TreeData, b: TreeData) {
  const changed = <R,>(xs: R[], ys: R[], key: (r: R) => string) => {
    const old = new Map(xs.map((x) => [key(x), JSON.stringify(x)]));
    return ys.filter((y) => old.has(key(y)) && old.get(key(y)) !== JSON.stringify(y));
  };
  const missing = <R,>(xs: R[], ys: R[], key: (r: R) => string) => {
    const have = new Set(ys.map(key));
    return xs.filter((x) => !have.has(key(x)));
  };
  const id = (r: { id: string }) => r.id;
  const pair = (l: TreeParent) => `${l.child_id}|${l.parent_id}`;
  return {
    newPeople: missing(b.people, a.people, id),
    changedPeople: changed(a.people, b.people, id),
    gonePeople: missing(a.people, b.people, id),
    links: [...missing(b.parents, a.parents, pair), ...changed(a.parents, b.parents, pair)],
    goneLinks: missing(a.parents, b.parents, pair),
    unions: [...missing(b.unions, a.unions, id), ...changed(a.unions, b.unions, id)],
    goneUnions: missing(a.unions, b.unions, id),
    stories: [...missing(b.stories, a.stories, id), ...changed(a.stories, b.stories, id)],
    goneStories: missing(a.stories, b.stories, id),
  };
}

export type TreeDiff = ReturnType<typeof diffTree>;

// Structural, so the browser client (RLS) and the connector's (service role) both fit.
type Result<D = unknown> = PromiseLike<{ data: D; error: { message: string } | null }>;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = { from: (table: any) => any };

const COLUMNS = {
  people: "id, member_id, first_names, last_name, married_name, nickname, sex, birth, birth_place, death, death_place, deceased, occupation, notes, to_check, photo_path, created_at",
  parents: "child_id, parent_id, kind",
  unions: "id, a_id, b_id, kind, start_date, place, ended, end_date",
  stories: "id, person_ids, title, body, period, told_by, told_on, created_at",
};

// PostgREST returns 1000 rows at most: read page after page.
async function all<R>(db: Db, table: string, columns: string, familyId: string, order: string[]): Promise<R[]> {
  const rows: R[] = [];
  for (;;) {
    let q = db.from(table).select(columns).eq("family_id", familyId);
    for (const o of order) q = q.order(o);
    const { data, error } = await (q.range(rows.length, rows.length + 999) as Result<R[] | null>);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return rows;
  }
}

export async function loadTree(db: Db, familyId: string): Promise<TreeData> {
  const [people, parents, unions, stories] = await Promise.all([
    all<TreePerson>(db, "tree_people", COLUMNS.people, familyId, ["created_at", "id"]),
    all<TreeParent>(db, "tree_parents", COLUMNS.parents, familyId, ["child_id", "parent_id"]),
    all<TreeUnion>(db, "tree_unions", COLUMNS.unions, familyId, ["created_at", "id"]),
    all<TreeStory>(db, "tree_stories", COLUMNS.stories, familyId, ["created_at", "id"]),
  ]);
  return { people, parents, unions, stories };
}

// Writes only what changed. New people go in first and are taken back if a later
// step fails, so a refused change doesn't leave strangers in the tree.
export async function saveTree(db: Db, familyId: string, diff: TreeDiff, createdBy: string | null) {
  const run = async (q: Result) => {
    const { error } = await q;
    if (error) throw new Error(error.message);
  };
  const own = <R extends object>(rows: R[], extra: object = {}) => rows.map((r) => ({ ...r, family_id: familyId, ...extra }));
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  if (diff.newPeople.length) await run(db.from("tree_people").insert(own(diff.newPeople, { created_by: createdBy })));
  try {
    for (const l of diff.goneLinks) await run(db.from("tree_parents").delete().eq("family_id", familyId).eq("child_id", l.child_id).eq("parent_id", l.parent_id));
    if (diff.goneUnions.length) await run(db.from("tree_unions").delete().eq("family_id", familyId).in("id", ids(diff.goneUnions)));
    if (diff.goneStories.length) await run(db.from("tree_stories").delete().eq("family_id", familyId).in("id", ids(diff.goneStories)));
    if (diff.gonePeople.length) await run(db.from("tree_people").delete().eq("family_id", familyId).in("id", ids(diff.gonePeople)));
    for (const { id, ...fields } of diff.changedPeople) await run(db.from("tree_people").update({ ...fields, updated_at: new Date().toISOString() }).eq("family_id", familyId).eq("id", id));
    if (diff.links.length) await run(db.from("tree_parents").upsert(own(diff.links)));
    if (diff.unions.length) await run(db.from("tree_unions").upsert(own(diff.unions)));
    if (diff.stories.length) await run(db.from("tree_stories").upsert(own(diff.stories)));
  } catch (e) {
    if (diff.newPeople.length) await db.from("tree_people").delete().eq("family_id", familyId).in("id", ids(diff.newPeople));
    throw e;
  }
}
