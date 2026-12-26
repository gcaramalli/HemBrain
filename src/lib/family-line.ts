import { indexTree, isPlaceholder, treeName, type TreeIndex } from "./family-tree";
import type { TreeData, TreePerson } from "./types";

// The direct line: someone, their parents, their parents' parents… and nobody else.
// Worked out from the links each time, never stored: a correction in the tree is enough.

// One place in the line. Sosa numbers: the root is 1, the father of n is 2n, the mother 2n + 1.
// The same ancestor can hold several places (cousins who married).
export type Place = {
  sosa: number;
  generation: number; // 0 = the root
  person: TreePerson | null; // null = empty: to be found
  child: TreePerson | null; // whose parent this is (null for the root)
  unsure?: boolean; // father or mother? their sex isn't known
};

const MAX_GENERATIONS = 10;

// Father and mother of someone, null when unknown. By birth, or adoptive parents in the places left.
export function fatherAndMother(d: TreeData, ix: TreeIndex, id: string, adoptive = false) {
  const of = (kind: string) =>
    d.parents
      .filter((l) => l.child_id === id && l.kind === kind && !isPlaceholder(d, l.parent_id))
      .map((l) => ix.byId.get(l.parent_id))
      .filter((p): p is TreePerson => !!p);
  const slots: { person: TreePerson | null; unsure?: boolean }[] = [{ person: null }, { person: null }];
  for (const list of [of("birth"), ...(adoptive ? [of("adoptive")] : [])]) {
    // Those whose sex is known sit first; the other one then takes what is left.
    for (const p of [...list].sort((a, b) => Number(!a.sex) - Number(!b.sex))) {
      const wanted = p.sex === "f" ? 1 : 0;
      const other = 1 - wanted;
      if (!slots[wanted].person) slots[wanted] = { person: p, unsure: !p.sex && !slots[other].person };
      else if (!slots[other].person) {
        // Two of unknown sex: either could be the father. Two women, two men: the place is only a place.
        slots[other] = { person: p, unsure: (!p.sex && slots[wanted].unsure) || (!!p.sex && p.sex === slots[wanted].person!.sex) };
      }
    }
  }
  return slots;
}

export function directLine(d: TreeData, rootId: string, { adoptive = false, generations = MAX_GENERATIONS } = {}): Place[] {
  const ix = indexTree(d);
  const places: Place[] = [];
  const climb = (person: TreePerson, sosa: number, generation: number, path: string[]) => {
    if (generation >= generations) return;
    fatherAndMother(d, ix, person.id, adoptive).forEach((slot, i) => {
      // Someone can't be their own ancestor: a loop in the data stops here, as an empty place.
      const parent = slot.person && !path.includes(slot.person.id) ? slot.person : null;
      const n = sosa * 2 + i;
      places.push({ sosa: n, generation: generation + 1, person: parent, child: person, unsure: (parent && slot.unsure) || undefined });
      if (parent) climb(parent, n, generation + 1, [...path, parent.id]);
    });
  };
  const root = ix.byId.get(rootId);
  if (!root) return [];
  places.push({ sosa: 1, generation: 0, person: root, child: null });
  climb(root, 1, 0, [rootId]);
  return places.sort((a, b) => a.sosa - b.sosa);
}

// Is place n above place `from` (or that place itself)?
const above = (n: number, from: number) => {
  while (n > from) n = Math.floor(n / 2);
  return n === from;
};

// The line generation by generation, or only the part above some places (a side, an ancestor).
export function byGeneration(places: Place[], from: number[] = [1]) {
  const kept = places.filter((p) => from.some((n) => above(p.sosa, n)));
  const last = Math.max(0, ...kept.map((p) => p.generation));
  const start = Math.min(...from.map((n) => Math.floor(Math.log2(n))));
  return Array.from({ length: last - start + 1 }, (_, i) => start + i).map((generation) => {
    const here = kept.filter((p) => p.generation === generation);
    const known = here.filter((p) => p.person);
    return {
      generation,
      known,
      // Places whose child is known: the next ones to find. The others wait for theirs.
      empty: here.filter((p) => !p.person),
      total: from.filter((n) => Math.floor(Math.log2(n)) <= generation).reduce((sum, n) => sum + 2 ** (generation - Math.floor(Math.log2(n))), 0),
      people: new Set(known.map((p) => p.person!.id)).size,
    };
  });
}

// ---- What to ask the person in front of us

export type LineGap = "parents" | "birth_name" | "birth" | "death" | "birth_place" | "to_check" | "story";
export type LineQuestion = { person: TreePerson; gaps: LineGap[]; check: string | null; collateral?: boolean };

// One entry per person, closest generation first: the ancestors of the one interviewed and of
// their husband or wife (or, with nobody interviewed, of `root`). Entries with only a story to
// ask for come last. Collaterals follow, and only when wanted.
export function interviewQuestions(d: TreeData, starts: string[], { collaterals = false, max = 5, thisYear = new Date().getFullYear() } = {}): LineQuestion[] {
  const ix = indexTree(d);
  const generation = new Map<string, number>();
  for (const start of starts)
    for (const p of directLine(d, start)) if (p.person) generation.set(p.person.id, Math.min(p.generation, generation.get(p.person.id) ?? 99));
  const line = new Set(generation.keys());
  if (collaterals) {
    const visit = (id: string, g: number) => {
      for (const c of ix.children(id)) {
        if (generation.has(c.id)) continue;
        generation.set(c.id, g);
        visit(c.id, g);
      }
    };
    // Brothers, sisters and their children; the descendants of the one interviewed too.
    for (const id of line) visit(id, generation.get(id)!);
  }
  const told = new Set(d.stories.flatMap((s) => s.person_ids));
  const birthYear = (p: TreePerson) => (p.birth ? Number(p.birth.replace(/^[~<>]/, "").slice(0, 4)) : thisYear);
  const gapsOf = (p: TreePerson): LineGap[] => {
    const known = d.parents.filter((l) => l.child_id === p.id && l.kind !== "step" && !isPlaceholder(d, l.parent_id)).length;
    return [
      ...(known < 2 ? ["parents" as const] : []),
      ...(!p.first_names || !p.last_name ? ["birth_name" as const] : []),
      ...(!p.birth ? ["birth" as const] : []),
      ...(!p.death && (p.deceased || birthYear(p) < thisYear - 105) ? ["death" as const] : []),
      ...(!p.birth_place ? ["birth_place" as const] : []),
      ...(p.to_check ? ["to_check" as const] : []),
      ...(!told.has(p.id) && !p.member_id ? ["story" as const] : []),
    ];
  };
  const ORDER: LineGap[] = ["parents", "birth_name", "birth", "death", "birth_place", "to_check", "story"];
  const first = (q: LineQuestion) => ORDER.indexOf(q.gaps[0]);
  const late = (q: LineQuestion) => Number(!!q.collateral) * 2 + Number(q.gaps[0] === "story");
  return d.people
    .filter((p) => generation.has(p.id) && !isPlaceholder(d, p.id))
    .map((p): LineQuestion => ({ person: p, gaps: gapsOf(p), check: p.to_check, collateral: !line.has(p.id) || undefined }))
    .filter((q) => q.gaps.length > 0)
    .sort((a, b) => late(a) - late(b) || generation.get(a.person.id)! - generation.get(b.person.id)! || first(a) - first(b) || treeName(a.person).localeCompare(treeName(b.person)))
    .slice(0, max);
}

// The one interviewed and their husband or wife (not one they left).
export function interviewStarts(d: TreeData, id: string) {
  const ix = indexTree(d);
  return [id, ...ix.partners(id).filter((p) => !ix.unionOf(id, p.id)?.ended).map((p) => p.id)];
}
