import type { TreeStory } from "./types";

// The year a story happened, read from the words used ("vers 1923-1925", "18 octobre 1954").
export const storyYear = (s: Pick<TreeStory, "period">) => Number(s.period?.match(/(?<!\d)(1[5-9]|20)\d\d(?!\d)/)?.[0]) || null;

// As a life goes; those without a year come after, in the order they were told.
export const storiesInOrder = <S extends Pick<TreeStory, "period" | "created_at">>(stories: S[]) =>
  [...stories].sort((a, b) => (storyYear(a) ?? 9999) - (storyYear(b) ?? 9999) || a.created_at.localeCompare(b.created_at));

// What shows before unfolding. Notes in [brackets] (what the photo shows, how it was read) wait
// for the full text, unless there is nothing else.
export function storyPreview(s: Pick<TreeStory, "title" | "body">) {
  const plain = (x: string) => x.replace(/\s+/g, " ").trim();
  const text = plain(s.body.replace(/\[[^\]]*\]/g, " ")) || plain(s.body);
  if (s.title) return { title: s.title, excerpt: text.slice(0, 240) };
  // No title: the first sentence, or its first words.
  const first = text.match(/^.{1,70}?[.!?…](?=\s|$)/)?.[0] ?? (text.length > 60 ? `${text.slice(0, 60).replace(/\s\S*$/, "")}…` : text);
  const rest = first.endsWith("…") && !text.startsWith(first) ? text : text.slice(first.length).trim();
  return { title: first, excerpt: rest.slice(0, 240) };
}
