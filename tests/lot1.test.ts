import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { FAMILY, fakeSupabase, OTHER_FAMILY, PROFILE } from "./fake-supabase";
import { FAMILY_INPUT, MEMBERS } from "./family";
import type { callTool as CallTool } from "../src/lib/mcp/call-tool";

/* eslint-disable @typescript-eslint/no-explicit-any */
const db = fakeSupabase();
let call: (name: string, args?: Record<string, unknown>) => Promise<any>;
const treeId = (first: string, last?: string) => db.tree_people.find((p) => p.first_names === first && (last === undefined || p.last_name === last))!.id!;
const snapshot = () => JSON.stringify([db.tree_people, db.tree_parents, db.tree_stories]);

beforeEach(async () => {
  for (const t of Object.keys(db)) delete db[t];
  db.members = MEMBERS.map((m, i) => ({ ...m, family_id: FAMILY, created_at: `2026-01-0${i + 1}` }));
  db.people = [];
  const { callTool } = (await import("../src/lib/mcp/call-tool")) as { callTool: typeof CallTool };
  call = async (name, args = {}) => {
    const out = await callTool({ familyId: FAMILY, familyName: "Test", speaker: "Hugo", profileId: PROFILE }, name, args);
    try {
      return JSON.parse(out);
    } catch {
      return out;
    }
  };
  await call("update_family_tree", FAMILY_INPUT);
});

test("notes: added by default, replaced or cleared on purpose, never by an empty text", async () => {
  const id = treeId("Odette", "Vial");
  const save = (x: object) => call("update_family_tree", { people: [{ name: id, ...x }] });
  const notes = () => db.tree_people.find((p) => p.id === id)!.notes;
  await save({ notes: "un" });
  await save({ notes: "deux" });
  assert.equal(notes(), "un\ndeux");
  await save({ notes: "" });
  assert.equal(notes(), "un\ndeux");
  await assert.rejects(save({ notes: "", notes_mode: "replace" }), /needs the new notes/);
  await assert.rejects(save({ notes: "x", notes_mode: "clear" }), /leave notes out/);
  await save({ notes: "trois", notes_mode: "replace" });
  assert.equal(notes(), "trois");
  await save({ notes_mode: "clear" });
  assert.equal(notes(), null);
});

test("set_person: a name already in the tree creates nobody", async () => {
  for (const name of ["Marie-Rose", "marie rose", "Marie-Rose Vial", "Odette"]) {
    const r = await call("set_person", { name, relation: "cousine" });
    assert.equal(r.saved, false, name);
    assert.ok(r.candidates.every((c: any) => c.in === "family_tree" && c.id), name);
  }
  assert.equal((await call("set_person", { name: "Odette" })).candidates.length, 2);
  assert.equal(db.people.length, 0);
});

test("set_person: by tree id = one linked contact, found again by name and by either id", async () => {
  const before = snapshot();
  const id = treeId("Marie-Rose");
  const made = await call("set_person", { id, relation: "cousine d'Odette" });
  assert.equal(made.created, "Marie-Rose");
  assert.equal(made.family_tree_id, id);
  for (const who of [{ id }, { id: made.id }, { name: "Marie-Rose" }]) assert.equal((await call("set_person", { ...who, language: "French" })).updated, "Marie-Rose");
  assert.equal(db.people.length, 1);
  assert.deepEqual([db.people[0].circle, db.people[0].relation], ["relative", "cousine d'Odette"]);
  assert.equal(snapshot(), before);
});

test("set_person: an old unlinked contact is offered, then linked", async () => {
  db.people.push({ id: crypto.randomUUID(), family_id: FAMILY, name: "Marie-Rose", relation: null, circle: "friend", parent_ids: [], tree_person_id: null });
  const tree_person = treeId("Marie-Rose");
  const byTree = await call("set_person", { id: tree_person });
  assert.equal(byTree.saved, false);
  assert.equal(byTree.candidates[0].id, db.people[0].id);
  const byName = await call("set_person", { name: "Marie-Rose", relation: "cousine" });
  assert.equal(byName.same_name_in_tree.people[0].id, tree_person);
  await call("set_person", { id: db.people[0].id, tree_person });
  assert.equal(db.people[0].tree_person_id, tree_person);
  assert.equal(db.people.length, 1);
});

test("set_person: ambiguous contacts, real newcomers, namesakes on purpose", async () => {
  await call("set_person", { name: "Paul Garnier" });
  await call("set_person", { name: "Paul Lemoine" });
  assert.equal((await call("set_person", { name: "Paul" })).candidates.length, 2);
  assert.equal((await call("set_person", { name: "Garnier", language: "French" })).updated, "Paul Garnier");
  assert.equal((await call("set_person", { name: "Pau", language: "French" })).saved, false);
  assert.equal((await call("set_person", { name: "Blanche", new: true })).created, "Blanche");
  await assert.rejects(call("set_person", { name: "blanche", new: true }), /already a contact/);
  await assert.rejects(call("set_person", { name: "Hugo" }), /family member/);
  assert.equal(db.people.length, 3);
});

test("remember: same protection, and a tree id is enough", async () => {
  const about = (who: string) => call("remember", { items: [{ text: "Aime le chocolat", about: ["Zoé Petit", who] }] });
  const r = await about("Marie-Rose");
  assert.equal(r.saved, false);
  assert.equal(db.people.length, 0);
  assert.equal((db.memories ?? []).length, 0);
  await about(r.already_known[0].candidates[0].id);
  assert.deepEqual(db.people.map((p) => p.name).sort(), ["Marie-Rose", "Zoé Petit"]);
  // A family member's own entry in the tree is that member.
  await call("remember", { items: [{ text: "Aime le vélo", about: [treeId("Hugo")] }] });
  assert.deepEqual(db.memories.at(-1)!.member_ids, [MEMBERS[0].id]);
});

test("delete_person: preview first, then only the contact and what was about them alone", async () => {
  const { id } = await call("set_person", { id: treeId("Odette", "Vial") });
  await call("remember", { items: [{ text: "Aime les roses", about: [id] }, { text: "Vacances ensemble", about: [id, "Hugo"] }] });
  await call("set_person", { name: "Tom", parents: [id] });
  db.occasions = [{ id: "o1", family_id: FAMILY, title: "Odette", person_ids: [id] }];
  const before = snapshot();
  const preview = await call("delete_person", { id });
  assert.deepEqual(preview.would_delete.memories, ["Aime les roses"]);
  assert.equal(db.people.length, 2);
  assert.equal(db.memories.length, 2);
  await call("delete_person", { id, confirm: true });
  assert.deepEqual(db.people.map((p) => [p.name, p.parent_ids]), [["Tom", []]]);
  assert.deepEqual(db.memories.map((m) => [m.body, m.person_ids]), [["Vacances ensemble", []]]);
  assert.deepEqual(db.occasions[0].person_ids, []);
  assert.equal(snapshot(), before);
  await assert.rejects(call("delete_person", { id: treeId("Odette", "Vial"), confirm: true }), /family tree, not a contact/);
  assert.equal(snapshot(), before);
});

test("another family's contact can't be reached", async () => {
  const id = crypto.randomUUID();
  db.people.push({ id, family_id: OTHER_FAMILY, name: "Secret", parent_ids: [], tree_person_id: null });
  await assert.rejects(call("delete_person", { id, confirm: true }), /No contact/);
  await assert.rejects(call("set_person", { id, notes: "x" }), /Nobody has this id/);
  assert.equal(db.people.length, 1);
});

test("merging in the tree keeps the contact linked", async () => {
  const twin = await call("update_family_tree", { people: [{ name: "Marie-Rose", new: true }] });
  assert.equal(twin.maybe_same.pairs.length, 1);
  const drop = db.tree_people.at(-1)!.id!;
  const keep = treeId("Marie-Rose");
  await call("set_person", { id: drop, new_name: "Marie-Rose" });
  await call("fix_family_tree", { action: "merge", person: keep, other: drop });
  assert.equal(db.people[0].tree_person_id, keep);
});

test("maybe_same: a shared start of a double name, or a parent and child, are not duplicates", async () => {
  const claude = treeId("Marie-Claude");
  const r = await call("update_family_tree", {
    people: [{ name: "Marie-Anne", sex: "f", parents: [claude] }, { name: "Marie-Claude", new: true, ref: "kid", parents: [claude] }],
  });
  assert.equal(r.maybe_same, undefined);
  const real = await call("update_family_tree", { people: [{ name: "Marie Claude", new: true, first_names: "Marie Claude" }] });
  assert.ok(real.maybe_same.pairs.length >= 1);
});
