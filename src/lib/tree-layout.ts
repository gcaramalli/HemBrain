import { fatherAndMother } from "./family-line";
import { byBirth, indexTree, kinship } from "./family-tree";
import type { TreeData } from "./types";

// Where everyone goes on the drawing: ancestors above the root, descendants below.
// "line" = the direct line only, with its empty places; an ancestor's brothers and sisters
// show when that ancestor is in `opened`. "all" = also every uncle, cousin and descendant.

// A portrait with the name under it; `mid` = the height of the face, where couples are joined.
export const TILE = { w: 112, h: 146, mid: 46, gapX: 16, gapY: 56 };

export type TreeNode = {
  key: string;
  x: number;
  y: number;
  id: string | null; // null = an empty place
  ghost?: "f" | "m" | "n" | "both"; // which parent of `child` is missing
  child?: string;
  siblings?: number; // line: brothers and sisters, folded unless opened
  hidden: number; // all: close relatives not drawn
};
// to = the child it leads to; over = passes over the lines it crosses
export type TreeLine = { d: string; dashed?: boolean; to?: string; over?: boolean };

const { w: W, h: H, mid: MID, gapX: GX, gapY: GY } = TILE;
const STEP = W + GX;
const MAX_UP = 7;
const MAX_DOWN = 6;
const top = (row: number) => row * (H + GY);

// A piece of the drawing. `bars` = the horizontal lines in the gap above a row, which take room too.
type Piece = {
  nodes: { x: number; row: number; id: string | null; ghost?: TreeNode["ghost"]; child?: string; siblings?: number }[];
  lines: TreeLine[];
  bars: { row: number; from: number; to: number }[];
};
const piece = (...nodes: Piece["nodes"]): Piece => ({ nodes, lines: [], bars: [] });

// Every number pair in a path is a point.
const shift = (d: string, dx: number, dy: number) => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${+x + dx} ${+y + dy}`);

const moved = (p: Piece, dx: number): Piece => ({
  nodes: p.nodes.map((n) => ({ ...n, x: n.x + dx })),
  lines: p.lines.map((l) => ({ ...l, d: shift(l.d, dx, 0) })),
  bars: p.bars.map((b) => ({ ...b, from: b.from + dx, to: b.to + dx })),
});
const join = (...ps: Piece[]): Piece => ({ nodes: ps.flatMap((p) => p.nodes), lines: ps.flatMap((p) => p.lines), bars: ps.flatMap((p) => p.bars) });

// How far right of `a` the piece `b` must be so that nothing overlaps, row by row:
// a wide row above doesn't push apart what is narrow below. -Infinity = they share no row.
function clearance(a: Piece, b: Piece) {
  const right = new Map<string, number>();
  for (const n of a.nodes) right.set(`n${n.row}`, Math.max(right.get(`n${n.row}`) ?? -Infinity, n.x + STEP));
  for (const l of a.bars) right.set(`b${l.row}`, Math.max(right.get(`b${l.row}`) ?? -Infinity, l.to + 2 * GX));
  let dx = -Infinity;
  for (const n of b.nodes) dx = Math.max(dx, (right.get(`n${n.row}`) ?? -Infinity) - n.x);
  for (const l of b.bars) dx = Math.max(dx, (right.get(`b${l.row}`) ?? -Infinity) - l.from);
  return dx;
}

// From (x, y) down to the gap above `row`, along it, and down to the child: one line with round corners.
function elbow(p: Piece, x: number, y: number, row: number, cx: number, to: string, dashed?: boolean, nudge = 0) {
  const childY = top(row);
  const barY = childY - GY / 2 + nudge;
  const r = Math.min(14, Math.abs(cx - x) / 2, barY - y, childY - barY);
  const dir = Math.sign(cx - x);
  const d =
    Math.abs(cx - x) < 1
      ? `M${x} ${y}L${cx} ${childY}`
      : `M${x} ${y}L${x} ${barY - r}Q${x} ${barY} ${x + dir * r} ${barY}L${cx - dir * r} ${barY}Q${cx} ${barY} ${cx} ${barY + r}L${cx} ${childY}`;
  p.lines.push({ d, to, dashed });
  p.bars.push({ row, from: Math.min(x, cx), to: Math.max(x, cx) });
}

export function layoutTree(data: TreeData, root: string, mode: "line" | "all" = "line", opened: ReadonlySet<string> = new Set()) {
  const ix = indexTree(data);
  const nothing = { nodes: [] as TreeNode[], lines: [] as TreeLine[], width: 0, height: 0 };
  if (!ix.byId.has(root)) return nothing;
  const all = mode === "all";
  const slotsOf = (id: string) => fatherAndMother(data, ix, id, all).map((s) => s.person);

  // The direct line is drawn once per place; everyone else once at most.
  const line = new Set<string>();
  const climb = (id: string, depth: number) => {
    if (line.has(id) || depth > MAX_UP) return;
    line.add(id);
    for (const p of slotsOf(id)) if (p) climb(p.id, depth + 1);
  };
  climb(root, 0);
  const seen = new Set<string>();
  const siblingsOf = (id: string) => ix.siblings(id).filter((s) => !line.has(s.id));

  // Someone (at x = 0), their partners beside them, and under each couple its children.
  function descend(id: string, row: number, depth: number): Piece {
    seen.add(id);
    const partners = ix.partners(id).filter((p) => !line.has(p.id) && !seen.has(p.id)).map((p) => p.id);
    partners.forEach((p) => seen.add(p));
    const unit = partners.length > 1 ? [partners[0], id, ...partners.slice(1)] : [id, ...partners];
    const at = (who: string) => (unit.indexOf(who) - unit.indexOf(id)) * STEP;
    const out = piece(...unit.map((who) => ({ id: who, x: at(who), row })));
    for (const who of partners) out.lines.push({ d: `M${at(id)} ${top(row) + MID}L${at(who)} ${top(row) + MID}`, dashed: ix.unionOf(id, who)?.ended });
    if (depth >= MAX_DOWN) return out;
    // In tile order so lines don't cross; children whose other parent isn't here hang from the person alone.
    const kids = ix.children(id).filter((c) => !line.has(c.id) && !seen.has(c.id));
    const other = (kid: string) => ix.parents(kid).find((p) => p.id !== id && unit.includes(p.id))?.id ?? id;
    const groups = unit.map((who) => ({ who, kids: kids.filter((c) => other(c.id) === who) })).filter((g) => g.kids.length);
    const from = (who: string) => (who === id ? at(id) : at(who) + (Math.sign(at(id) - at(who)) * STEP) / 2);
    let below = piece();
    const spots: { id: string; x: number; group: number }[] = [];
    groups.forEach((g, group) =>
      g.kids.forEach((c) => {
        if (seen.has(c.id)) return;
        const block = descend(c.id, row + 1, depth + 1);
        const dx = spots.length ? clearance(below, block) : 0;
        below = join(below, moved(block, dx));
        spots.push({ id: c.id, x: dx, group });
      }),
    );
    if (!spots.length) return out;
    const stem = groups.length === 1 ? from(groups[0].who) : (at(unit[0]) + at(unit[unit.length - 1])) / 2;
    const dx = stem - (spots[0].x + spots[spots.length - 1].x) / 2;
    const whole = join(out, moved(below, dx));
    for (const s of spots) {
      const { who } = groups[s.group];
      // Each couple has its own bar height, so two families never look like one.
      elbow(whole, from(who), top(row) + (who === id ? H : MID), row + 1, s.x + dx, s.id, false, (s.group - (groups.length - 1) / 2) * 9);
      whole.lines[whole.lines.length - 1].over = who === id;
    }
    return whole;
  }

  // Someone of the direct line, everything above them, and their brothers and sisters: away from
  // the other parent, so that a couple stays side by side. Returns where they stand in the piece.
  function ascend(id: string, row: number, side: "left" | "right" | "both", path: string[]): { piece: Piece; x: number } {
    const me = ix.byId.get(id)!;
    const siblings = siblingsOf(id);
    let group = id === root && all ? descend(id, row, 0) : piece({ id, x: 0, row, siblings: !all && siblings.length ? siblings.length : undefined });
    const kids: { id: string; x: number; half?: boolean }[] = [{ id, x: 0 }];
    if (all || opened.has(id)) {
      const before = siblings.filter((s) => (side === "both" ? byBirth(s, me) < 0 : side === "left"));
      const put = (s: (typeof siblings)[number], left: boolean) => {
        if (seen.has(s.id)) return;
        const block = all ? descend(s.id, row, 0) : piece({ id: s.id, x: 0, row });
        const dx = left ? -clearance(block, group) : clearance(group, block);
        group = join(group, moved(block, dx));
        kids.push({ id: s.id, x: dx, half: (kinship(ix, s.id, id) ?? "").startsWith("Half") });
      };
      [...before].reverse().forEach((s) => put(s, true));
      siblings.filter((s) => !before.includes(s)).forEach((s) => put(s, false));
    }
    if (path.length > MAX_UP) return { piece: group, x: 0 };

    const xs = kids.map((k) => k.x);
    const stem = (Math.min(...xs) + Math.max(...xs)) / 2;
    const [father, mother] = slotsOf(id).map((p) => (p && !path.includes(p.id) ? p : null));
    const up = row - 1;
    // Empty places: all of them in the direct line; in the whole family only what is needed to hang brothers and sisters.
    const ghosts = !all || id === root || (!father && !mother && kids.length > 1);
    const hang = (whole: Piece, x: number, y: number) => {
      for (const k of kids) elbow(whole, x, y, row, k.x, k.id, k.half);
      return { piece: whole, x: 0 };
    };
    if (!father && !mother) {
      if (!ghosts) return { piece: group, x: 0 };
      return hang(join(group, piece({ id: null, ghost: "both", child: id, x: stem, row: up })), stem, top(up) + H - 36);
    }
    const known = (father ?? mother)!;
    const ghost = (sex: "f" | "m") => ({ piece: piece({ id: null, ghost: known.sex ? sex : ("n" as const), child: id, x: 0, row: up }), x: 0 });
    const block = (p: typeof father, sex: "f" | "m") => (p ? ascend(p.id, up, sex === "m" ? "left" : "right", [...path, p.id]) : ghosts ? ghost(sex) : null);
    const [f, m] = [block(father, "m"), block(mother, "f")];
    if (f && m) {
      // As close as the rows allow, the same distance on both sides of the children.
      const [F, M] = [moved(f.piece, -f.x), moved(m.piece, -m.x)];
      const s = Math.max(STEP / 2, clearance(F, group) + stem, clearance(group, M) - stem, clearance(F, M) / 2);
      const whole = join(group, moved(F, stem - s), moved(M, stem + s));
      const ended = father && mother && ix.unionOf(father.id, mother.id)?.ended;
      const dashed = ended || !father || !mother;
      // A cousin may stand between the two: the couple's line then goes under everyone, not through them.
      const between = whole.nodes.some((n) => n.row === up && n.x > stem - s && n.x < stem + s);
      const [a, b, y] = [stem - s, stem + s, between ? top(up) + H + 8 : top(up) + MID];
      whole.lines.push({ d: between ? `M${a} ${y - 8}L${a} ${y}L${b} ${y}L${b} ${y - 8}` : `M${a} ${y}L${b} ${y}`, dashed });
      return hang(whole, stem, y);
    }
    const one = (f ?? m)!;
    const P = moved(one.piece, -one.x);
    const x = f ? Math.min(stem, -clearance(P, group)) : Math.max(stem, clearance(group, P));
    return hang(join(group, moved(P, x)), x, top(up) + H);
  }

  const { piece: whole } = ascend(root, 0, "both", [root]);
  const minX = Math.min(...whole.nodes.map((n) => n.x));
  const minRow = Math.min(...whole.nodes.map((n) => n.row));
  const drawn = new Set(whole.nodes.map((n) => n.id));
  const times = new Map<string, number>();
  const nodes = whole.nodes.map((n): TreeNode => {
    // Keyed by person, so a tile glides to its new place when the drawing changes.
    const base = n.id ?? `${n.ghost}-${n.child}`;
    const nth = times.get(base) ?? 0;
    times.set(base, nth + 1);
    const near = all && n.id ? new Set([...ix.parents(n.id), ...ix.children(n.id), ...ix.partners(n.id), ...ix.siblings(n.id)].map((p) => p.id)) : [];
    return { key: nth ? `${base}/${nth}` : base, id: n.id, ghost: n.ghost, child: n.child, siblings: n.siblings, x: n.x - minX, y: top(n.row - minRow), hidden: [...near].filter((id) => !drawn.has(id)).length };
  });
  return {
    nodes,
    lines: whole.lines.map((l) => ({ ...l, d: shift(l.d, W / 2 - minX, -top(minRow)) })),
    width: Math.max(...nodes.map((n) => n.x)) + W,
    height: Math.max(...nodes.map((n) => n.y)) + H,
  };
}
