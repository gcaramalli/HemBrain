import assert from "node:assert/strict";
import { test } from "node:test";
import { addPerson, applyInput, cloneTree, EMPTY_TREE, linkParent, setUnion } from "../src/lib/family-tree";
import { layoutTree, TILE } from "../src/lib/tree-layout";
import type { TreeData } from "../src/lib/types";
import { COLLATERALS, FAMILY_INPUT, MEMBERS } from "./family";

const d = applyInput(EMPTY_TREE, FAMILY_INPUT, MEMBERS, "2026-01-01").after;
const id = (first: string, last?: string) => d.people.find((p) => p.first_names === first && (last === undefined || p.last_name === last))!.id;
type Layout = ReturnType<typeof layoutTree>;
const name = (x: string | null) => {
  const p = d.people.find((q) => q.id === x);
  return p ? [p.first_names, p.last_name].filter(Boolean).join(" ") : "";
};

function noOverlap({ nodes, width, height }: Layout) {
  for (const [i, a] of nodes.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + TILE.w <= width && a.y + TILE.h <= height);
    for (const b of nodes.slice(i + 1)) assert.ok(a.y !== b.y || Math.abs(a.x - b.x) >= TILE.w, `${name(a.id)} on ${name(b.id)}`);
  }
}

test("direct line: ancestors, folded siblings, every empty place, nobody else", () => {
  const l = layoutTree(d, id("Hugo"));
  noOverlap(l);
  assert.equal(l.nodes.filter((n) => n.id).length, 12);
  for (const c of COLLATERALS) assert.ok(!l.nodes.some((n) => name(n.id) === c), c);
  // Alain's father; the parents of Renée, Henri, Auguste, Blanche, Louis and Jeanne.
  assert.deepEqual(l.nodes.filter((n) => n.ghost).map((n) => n.ghost).sort(), ["both", "both", "both", "both", "both", "both", "m"]);
  assert.equal(l.nodes.find((n) => n.id === id("Suzanne"))!.siblings, 2);
});

test("unfolding someone shows their brothers and sisters only", () => {
  const l = layoutTree(d, id("Hugo"), "line", new Set([id("Suzanne")]));
  noOverlap(l);
  assert.equal(l.nodes.filter((n) => n.id).length, 14);
});

test("the whole family: everyone once, from anyone", () => {
  for (const p of d.people) noOverlap(layoutTree(d, p.id, "all"));
  const l = layoutTree(d, id("Hugo"), "all");
  assert.deepEqual(new Set(l.nodes.filter((n) => n.id).map((n) => n.id)), new Set(d.people.map((p) => p.id)));
  assert.equal(l.nodes.filter((n) => n.id).length, d.people.length);
});

test("a couple's line never runs through someone standing between them", () => {
  const l = layoutTree(d, id("Hugo"), "all");
  const [henri, odette, cousin] = [id("Henri"), id("Odette", "Vial"), id("Marie-Rose")].map((x) => l.nodes.find((n) => n.id === x)!);
  assert.ok(cousin.x > henri.x && cousin.x < odette.x); // the case this test is about
  const through = `M${henri.x + TILE.w / 2} ${henri.y + TILE.mid}L${odette.x + TILE.w / 2} ${odette.y + TILE.mid}`;
  assert.ok(!l.lines.some((x) => x.d === through));
});

test("a big tangled tree stays readable and quick", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  const big: TreeData = cloneTree(EMPTY_TREE);
  let row = Array.from({ length: 12 }, (_, i) => addPerson(big, { first_names: `A${i}`, sex: i % 2 ? "f" : "m" }).id);
  for (let g = 0; g < 5; g++) {
    const next: string[] = [];
    for (let i = 0; i + 1 < row.length; i += 2) {
      setUnion(big, row[i], row[i + 1]);
      for (let k = 0; k < 1 + rnd(4); k++) {
        const kid = addPerson(big, { first_names: `G${g}${i}${k}`, sex: next.length % 2 ? "f" : "m", birth: String(1850 + g * 28 + k) }).id;
        linkParent(big, kid, row[i]);
        linkParent(big, kid, row[i + 1]);
        next.push(kid);
      }
    }
    row = next;
  }
  const start = Date.now();
  for (const p of big.people.slice(-15)) for (const mode of ["line", "all"] as const) noOverlap(layoutTree(big, p.id, mode));
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms for ${big.people.length} people`);
});
