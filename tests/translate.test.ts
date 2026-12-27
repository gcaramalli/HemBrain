import assert from "node:assert/strict";
import { test } from "node:test";
import { guessLanguage, textHash, textsOf } from "../src/lib/tree-translate";

test("the language of a text is guessed only when it is clear", () => {
  assert.equal(guessLanguage("Il était boulanger avec sa sœur, et la maison est dans le village."), "fr");
  assert.equal(guessLanguage("He was a baker, and they had the house in the village."), "en");
  assert.equal(guessLanguage("Han var bagare och hade huset i byn med sin syster."), "sv");
  assert.equal(guessLanguage("Viva Drap e li belli fia"), null);
  assert.equal(guessLanguage("Mariage"), null);
});

test("a translation is out of date once a text it was made from changes, not otherwise", () => {
  const story = { id: "1", title: "Le bal", body: "Il m'a invitée.", period: null, told_by: "Odette", created_at: "x" };
  const hash = textHash(textsOf("story", story));
  assert.equal(textHash(textsOf("story", { ...story, created_at: "y" })), hash);
  assert.equal(textHash({ told_by: "Odette", body: "Il m'a invitée.", title: "Le bal" }), hash);
  assert.notEqual(textHash(textsOf("story", { ...story, body: "Il m'a invité." })), hash);
  assert.notEqual(textHash(textsOf("story", { ...story, title: null })), hash);
});
