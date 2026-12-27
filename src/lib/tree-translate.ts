import type { Locale } from "./i18n";
import type { TreePerson, TreePhoto, TreeStory } from "./types";

// What is translated in the family tree, shared by the app and /api/ai/translate. Names, places
// and dates are not: they are the same for everyone, or formatted by the app.
export const TRANSLATED = {
  story: ["title", "body", "period", "told_by"],
  photo: ["title", "caption", "source"],
  person: ["occupation", "notes", "to_check"],
} as const;
export type TranslatedKind = keyof typeof TRANSLATED;
export const BATCH_CHARS = 5000; // per call, unless one text alone is longer

// An item and which of its texts to read.
export type Translatable = { kind: "story"; row: TreeStory } | { kind: "photo"; row: TreePhoto } | { kind: "person"; row: TreePerson };

export function textsOf(kind: TranslatedKind, row: object): Record<string, string> {
  const values = row as Record<string, unknown>;
  return Object.fromEntries(TRANSLATED[kind].flatMap((f) => (typeof values[f] === "string" && values[f].trim() ? [[f, values[f]]] : [])));
}

// A fingerprint of the texts (cyrb53): says whether a translation is still the one of this text.
export function textHash(texts: Record<string, string>): string {
  const s = JSON.stringify(Object.entries(texts).sort(([a], [b]) => (a < b ? -1 : 1)));
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const COMMON: Record<Locale, string> = {
  en: "the and was were his her she he with of they in who had from my at to is",
  fr: "le la les et était étaient avec du des dans qui sa son elle il une un de au aux à est chez que",
  sv: "och att det som var hon han med på en ett av till hade från deras i är",
};

// The language of a text from its small words; null when it can't tell. Only spares a call for
// what the reader can already read: when in doubt, the model says.
export function guessLanguage(text: string): Locale | null {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const scores = (Object.keys(COMMON) as Locale[]).map((lang) => {
    const list = new Set(COMMON[lang].split(" "));
    return { lang, n: words.filter((w) => list.has(w)).length };
  });
  scores.sort((x, y) => y.n - x.n);
  return scores[0].n >= 2 && scores[0].n >= scores[1].n * 2 ? scores[0].lang : null;
}
