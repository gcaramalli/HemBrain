import assert from "node:assert/strict";
import { test } from "node:test";
import { storiesInOrder, storyPreview, storyYear } from "../src/lib/tree-stories";

test("the year is read from the words used", () => {
  for (const [period, year] of [["Vers 1923-1925", 1923], ["18 octobre 1954", 1954], ["Pendant la guerre", null], [null, null], ["12345", null]] as const) assert.equal(storyYear({ period }), year);
});

test("in the order of a life, undated ones last as they were told", () => {
  const s = (id: string, period: string | null, created_at: string) => ({ id, period, created_at });
  const list = [s("c", null, "2"), s("b", "1954", "9"), s("d", "Enfance", "3"), s("a", "vers 1936", "9")];
  assert.equal(storiesInOrder(list).map((x) => x.id).join(""), "abcd");
});

test("a preview leaves out notes in brackets and finds a title when there is none", () => {
  assert.deepEqual(storyPreview({ title: "Le chat", body: "[Transcription]\n\nIl dormait.\nToujours." }), { title: "Le chat", excerpt: "Il dormait. Toujours." });
  assert.equal(storyPreview({ title: "Photo", body: "[Un chat]" }).excerpt, "[Un chat]");
  assert.deepEqual(storyPreview({ title: null, body: "Il a plu. On a ri." }), { title: "Il a plu.", excerpt: "On a ri." });
  const long = storyPreview({ title: null, body: "mot ".repeat(60) });
  assert.ok(long.title.endsWith("mot…") && long.title.length < 65 && long.excerpt.length > 100);
});
