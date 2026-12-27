import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { FAMILY, fakeSupabase, OTHER_FAMILY, PROFILE, removed } from "./fake-supabase";
import { FAMILY_INPUT, MEMBERS } from "./family";

/* eslint-disable @typescript-eslint/no-explicit-any */
const db = fakeSupabase();
let call: (name: string, args?: Record<string, unknown>) => Promise<any>;
const treeId = (first: string, last?: string) => db.tree_people.find((p) => p.first_names === first && (last === undefined || p.last_name === last))!.id!;

beforeEach(async () => {
  for (const t of Object.keys(db)) delete db[t];
  db.members = MEMBERS.map((m, i) => ({ ...m, family_id: FAMILY, created_at: `2026-01-0${i + 1}` }));
  const { callTool } = await import("../src/lib/mcp/call-tool");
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
// What the upload does.
const arrive = () =>
  db.tree_photos.forEach((p) => {
    p.upload_key = null;
    (db.tree_photo_files ??= []).push({ id: crypto.randomUUID(), family_id: FAMILY, photo_id: p.id, position: 0, original_path: null, screen_path: `${FAMILY}/photos/${p.id}.jpg`, thumb_path: `${FAMILY}/photos/${p.id}-s.jpg` });
  });

test("a photo waits for its file, then shows for everyone in it", async () => {
  const people = ["Henri Roche", treeId("Odette", "Vial")];
  const r = await call("add_tree_photo", { people, caption: "Le mariage", taken: "~1957", place: "Lyon" });
  assert.match(r.send_the_image, /\/api\/tree-photo\/[0-9a-f]{8}[\w-]{32}"/);
  assert.ok(r.if_you_cannot.includes(`/tree?photo=${r.photo_id}`));
  assert.equal(r.in_it.length, 2);
  assert.equal((await call("get_tree_photos")).photos[0].has_image, false);
  assert.equal((await call("get_family_tree", { name: "Henri Roche" })).photos[0].has_image, false);
  arrive();
  assert.equal((await call("get_tree_photos", { waiting: true })).total, 0);
  for (const person of people) {
    const [p] = (await call("get_tree_photos", { person })).photos;
    assert.equal(p.caption, "Le mariage");
    assert.ok(p.see[0].includes(`${FAMILY}/photos/${r.photo_id}.jpg`));
    assert.equal((await call("get_family_tree", { name: person })).photos[0].with.length, 1);
  }
  assert.equal((await call("get_tree_photos", { person: "Renée Pascal" })).total, 0);
});

test("nothing is saved when a name is unknown or ambiguous, or a date unreadable", async () => {
  for (const args of [{ people: ["Personne Inconnue"] }, { people: ["Odette"] }, { taken: "un jour" }, { stories: ["Inconnue"] }, { people: [], portrait: true }]) await assert.rejects(call("add_tree_photo", args));
  assert.equal(db.tree_photos?.length ?? 0, 0);
});

test("tags and details can be corrected one by one", async () => {
  const { photo_id: id } = await call("add_tree_photo", { caption: "Qui est-ce ?" });
  arrive();
  assert.equal((await call("get_tree_photos", { untagged: true })).total, 1);
  await call("update_tree_photo", { id, add_people: ["Henri Roche", "Renée Pascal"] });
  await call("update_tree_photo", { id, remove_people: ["Renée Pascal"], taken: "1950" });
  assert.deepEqual([db.tree_photos[0].person_ids, db.tree_photos[0].caption, db.tree_photos[0].taken], [[treeId("Henri", "Roche")], "Qui est-ce ?", "1950"]);
  await call("update_tree_photo", { id, caption: "" });
  assert.equal(db.tree_photos[0].caption, null);
  assert.equal((await call("get_tree_photos", { untagged: true })).total, 0);
});

test("another family's photo can't be read or changed", async () => {
  const id = crypto.randomUUID();
  db.tree_photos = [{ id, family_id: OTHER_FAMILY, person_ids: [], caption: "x", upload_key: null, created_at: "2026-01-01" }];
  assert.equal((await call("get_tree_photos")).total, 0);
  await assert.rejects(call("update_tree_photo", { id, caption: "y" }));
  await assert.rejects(call("delete_tree_photo", { id, confirm: true }));
  assert.equal(db.tree_photos[0].caption, "x");
});

test("merging two entries carries the photo tags over, without doubling them", async () => {
  await call("add_tree_photo", { people: ["Henri Roche", "Renée Pascal"] });
  arrive();
  const keep = treeId("Henri", "Roche");
  await call("fix_family_tree", { action: "merge", person: keep, other: treeId("Renée", "Pascal") });
  assert.deepEqual(db.tree_photos[0].person_ids, [keep]);
});

test("a photo described long ago still waits for its image", async () => {
  await call("add_tree_photo", { caption: "vieux" });
  db.tree_photos[0].created_at = "2020-01-01";
  await call("add_tree_photo", { caption: "neuf" });
  assert.deepEqual(db.tree_photos.map((p) => p.caption), ["vieux", "neuf"]);
});

test("a document is one entry with pages, linked to its story", async () => {
  await call("update_family_tree", { stories: [{ about: ["Henri Roche"], title: "La lettre", text: "Il écrit." }] });
  const r = await call("add_tree_photo", { people: ["Henri Roche"], kind: "document", pages: 11, title: "Livret militaire", source: "Album", stories: ["la lettre"] });
  assert.match(r.send_the_image, /\?page=N&of=11/);
  const [p] = (await call("get_tree_photos")).photos;
  assert.deepEqual([p.kind, p.title, p.source, p.stories[0].title], ["document", "Livret militaire", "Album", "La lettre"]);
  await call("update_tree_photo", { id: p.id, remove_stories: ["La lettre"], title: "" });
  assert.deepEqual([db.tree_photos[0].story_ids, db.tree_photos[0].title], [[], null]);
});

test("a waiting photo gets a new link, one with its image doesn't", async () => {
  const { photo_id: id } = await call("add_tree_photo", { people: ["Henri Roche"] });
  const old = db.tree_photos[0].upload_key;
  assert.match((await call("update_tree_photo", { id, new_link: true })).send_the_image, /curl/);
  assert.notEqual(db.tree_photos[0].upload_key, old);
  arrive();
  await assert.rejects(call("update_tree_photo", { id, new_link: true }));
});

test("deleting a photo takes two steps, and leaves the people", async () => {
  const { photo_id: id } = await call("add_tree_photo", { people: ["Henri Roche"], caption: "À supprimer" });
  arrive();
  const people = db.tree_people.length;
  assert.equal((await call("delete_tree_photo", { id })).would_delete.caption, "À supprimer");
  assert.equal(db.tree_photos.length, 1);
  assert.equal((await call("delete_tree_photo", { id, confirm: true })).deleted, true);
  assert.deepEqual([db.tree_photos.length, db.tree_people.length], [0, people]);
  assert.ok(removed.includes(`${FAMILY}/photos/${id}.jpg`));
});
