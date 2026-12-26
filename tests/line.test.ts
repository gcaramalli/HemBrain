import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { byGeneration, directLine } from "../src/lib/family-line";
import { addPerson, applyInput, EMPTY_TREE, treeName } from "../src/lib/family-tree";
import type { callTool as CallTool } from "../src/lib/mcp/call-tool";
import { FAMILY, fakeSupabase, PROFILE } from "./fake-supabase";
import { COLLATERALS, FAMILY_INPUT, MEMBERS } from "./family";

/* eslint-disable @typescript-eslint/no-explicit-any */
const db = fakeSupabase();
let call: (name: string, args?: Record<string, unknown>) => Promise<any>;
const id = (first: string, last?: string) => db.tree_people.find((p) => p.first_names === first && (last === undefined || p.last_name === last))!.id!;
const known = (r: any) => r.generations.map((g: any) => g.known);
const names = (r: any) => r.generations.flatMap((g: any) => g.people.map((p: any) => p.name));

beforeEach(async () => {
  for (const t of Object.keys(db)) delete db[t];
  db.members = MEMBERS.map((m, i) => ({ ...m, family_id: FAMILY, created_at: `2026-01-0${i + 1}` }));
  const { callTool } = (await import("../src/lib/mcp/call-tool")) as { callTool: typeof CallTool };
  call = async (name, args = {}) => JSON.parse(await callTool({ familyId: FAMILY, familyName: "Test", speaker: "Hugo", profileId: PROFILE }, name, args));
  await call("update_family_tree", FAMILY_INPUT);
});

test("the speaker's line: counts, Sosa numbers, no collaterals", async () => {
  const r = await call("get_family_tree", { line: true });
  assert.deepEqual(known(r), ["1/1", "2/2", "3/4", "2/8", "4/16", "0/32"]);
  assert.deepEqual(names(r), ["Hugo Delmas", "Alain Delmas", "Marie-Jeanne Roche", "Renée Pascal", "Henri Roche", "Odette Vial", "Émile Vial", "Suzanne Tissot", "Auguste Vial", "Blanche", "Louis Tissot", "Jeanne"]);
  assert.deepEqual(r.generations.flatMap((g: any) => g.people.map((p: any) => p.sosa)), [1, 2, 3, 5, 6, 7, 14, 15, 28, 29, 30, 31]);
  assert.deepEqual(r.generations[2].empty, [{ sosa: 4, missing: "father of Alain Delmas", child_id: id("Alain") }]);
  const all = (await call("get_family_tree")).people.map((p: any) => p.name);
  for (const c of COLLATERALS) {
    assert.ok(!names(r).includes(c), c);
    assert.ok(all.includes(c), c);
  }
});

test("another root, a side, an ancestor", async () => {
  const kid = await call("get_family_tree", { line: true, root: "Nino" });
  // Elsa's sex isn't recorded: Hugo is the father, so she is the mother.
  assert.deepEqual(kid.generations[1].people.map((p: any) => [p.sosa, p.name, p.father_or_mother_unsure]), [[2, "Hugo Delmas", undefined], [3, "Elsa", undefined]]);
  assert.deepEqual(known(await call("get_family_tree", { side: "mother" })), ["1/1", "2/2", "2/4", "4/8", "0/16"]);
  assert.deepEqual(known(await call("get_family_tree", { side: "father" })), ["1/1", "1/2", "0/4"]);
  const odette = await call("get_family_tree", { line: true, through: id("Odette", "Vial") });
  assert.deepEqual(known(odette), ["1/1", "2/2", "4/4", "0/8"]);
  assert.equal(odette.generations[0].people[0].sosa, 7);
  await assert.rejects(call("get_family_tree", { through: "Colette Vial" }), /isn't a direct ancestor/);
  await assert.rejects(call("get_family_tree", { side: "father", through: "Colette" }), /not both/);
});

test("interviewing Odette: her side and her husband's, never the other side", async () => {
  const first = await call("get_family_tree", { interviewee: id("Odette", "Vial") });
  assert.equal(first.to_ask[0].who, "Henri Roche");
  assert.equal(first.to_ask[0].missing[0], "parents");
  const after = await call("update_family_tree", { interviewee: id("Odette", "Vial"), people: [{ name: id("Blanche"), last_name: "Roux" }] });
  for (const list of [first.to_ask, after.next_to_ask]) {
    assert.ok(list.length <= 5);
    for (const q of list) assert.ok(!["Alain Delmas", "Renée Pascal", ...COLLATERALS].includes(q.who), q.who);
  }
  // Odette has everything: nothing to ask about her.
  assert.ok(!first.to_ask.some((q: any) => q.who === "Odette Vial"));
  // told_by is enough when it names one person, and says so when it doesn't.
  assert.equal((await call("update_family_tree", { told_by: "Odette Vial" })).interviewee, "Odette Vial");
  assert.ok((await call("update_family_tree", { told_by: "Odette" })).interviewee_unclear);
  const wide = await call("get_family_tree", { interviewee: "Colette Vial", collaterals: true });
  assert.ok(wide.to_ask.length <= 5);
});

test("an answer given is not asked again; stories come last", async () => {
  await call("update_family_tree", { people: [{ name: "Henri Roche", birth_place: "Dijon", to_check: "", parents: ["Paul Roche", "Anna Weber"] }] });
  const r = await call("get_family_tree", { interviewee: "Odette Vial" });
  assert.ok(!r.to_ask.some((q: any) => q.who === "Henri Roche" && q.missing.some((m: string) => m !== "story")));
  assert.notEqual(r.to_ask[0].missing[0], "story");
});

test("the usual calls answer as before", async () => {
  const r = await call("get_family_tree");
  assert.ok(r.to_ask_total > 5 && r.speaker_id);
  assert.equal((await call("get_family_tree", { name: "Émile Vial" })).first_names, "Émile");
});

const make = (people: any[]) => applyInput(EMPTY_TREE, { people }, [], "2026-01-01").after;
const root = (d: any) => d.people.find((p: any) => p.first_names === "Root").id;

test("cousins who married: one ancestor, several places", () => {
  const d = make([{ name: "Root", parents: ["Dad A", "Mum A"] }, { name: "Dad A", sex: "m", parents: ["Old A"] }, { name: "Mum A", sex: "f", parents: ["Old A"] }, { name: "Old A", sex: "m" }]);
  const g = byGeneration(directLine(d, root(d)))[2];
  assert.deepEqual([g.known.map((p) => p.sosa), g.people, g.total], [[4, 6], 1, 4]);
});

test("a loop in the data ends, adoptive and unknown parents stay out", () => {
  const d = make([{ name: "Root", parents: ["Dad A"] }, { name: "Dad A", sex: "m" }]);
  const dad = d.people.find((p) => treeName(p) === "Dad A")!.id;
  d.parents.push({ child_id: dad, parent_id: root(d), kind: "birth" });
  assert.equal(directLine(d, root(d)).filter((p) => p.person).length, 2);
  const e = make([{ name: "Root", siblings: ["Sis"] }]);
  assert.equal(directLine(e, root(e)).filter((p) => p.person).length, 1);
  const mum = addPerson(e, { first_names: "Eve", sex: "f" });
  e.parents.push({ child_id: root(e), parent_id: mum.id, kind: "adoptive" });
  assert.equal(directLine(e, root(e))[2].person, null);
  assert.equal(directLine(e, root(e), { adoptive: true })[2].person, mum);
});

test("father or mother is marked unsure when nothing tells", () => {
  const d = make([{ name: "Root", parents: ["Sam A", "Alex B"] }]);
  assert.deepEqual(directLine(d, root(d)).filter((p) => p.generation === 1).map((p) => p.unsure), [true, true]);
});
