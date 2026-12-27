"use client";

import { useEffect, useRef, useState } from "react";
import { useFamily } from "./family-context";
import { ThinkingDots } from "./thinking-dots";
import { BATCH_CHARS, guessLanguage, textHash, textsOf, type Translatable } from "@/lib/tree-translate";

type Row = { item_id: string; source_hash: string; fields: Record<string, string> | null };
export type Translations = ReturnType<typeof useTranslations>;

// The tree's texts in the reader's language. `items` = what is on screen: only that is
// translated, once for the whole family. Until then, or without AI, the original shows.
export function useTranslations(items: Translatable[]) {
  const { supabase, family, locale, ai, t } = useFamily();
  const [rows, setRows] = useState<Record<string, Row> | null>(null);
  const [originals, setOriginals] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queue = useRef<{ kind: string; id: string; size: number }[]>([]);
  const asked = useRef(new Set<string>()); // one try per text and visit
  const running = useRef(false);

  useEffect(() => {
    supabase.from("tree_translations").select("item_id, source_hash, fields").eq("family_id", family.id).eq("lang", locale)
      .then(({ data }) => data && setRows(Object.fromEntries((data as Row[]).map((r) => [r.item_id, r]))));
  }, [supabase, family.id, locale]);

  // As text, so that the effect below runs when it changes and not at every drawing.
  const missing = JSON.stringify(
    !rows || !ai ? [] : items.flatMap(({ kind, row }) => {
      const texts = textsOf(kind, row);
      const all = Object.values(texts).join("\n");
      const hash = textHash(texts);
      return !all || rows[row.id]?.source_hash === hash || guessLanguage(all) === locale ? [] : [{ kind, id: row.id, size: all.length, hash }];
    }),
  );

  useEffect(() => {
    for (const { hash, ...x } of JSON.parse(missing) as { kind: string; id: string; size: number; hash: string }[]) {
      if (asked.current.has(x.id + hash)) continue;
      asked.current.add(x.id + hash);
      queue.current.push(x);
    }
    if (running.current || !queue.current.length) return;
    const run = async () => {
      running.current = true;
      setBusy(true);
      setError(null);
      while (queue.current.length) {
        const batch = [queue.current.shift()!];
        let size = batch[0].size;
        while (queue.current.length && batch.length < 40 && size + queue.current[0].size <= BATCH_CHARS) {
          size += queue.current[0].size;
          batch.push(queue.current.shift()!);
        }
        const res = await fetch("/api/ai/translate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: batch.map(({ kind, id }) => ({ kind, id })) }) }).catch(() => null);
        if (!res?.ok) {
          queue.current = [];
          setError(res?.status === 402 ? t("This month's AI budget is used up: the rest stays in the original language.") : t("Hem couldn't translate everything. The original is shown."));
          break;
        }
        const { rows: made } = (await res.json()) as { rows: Row[] };
        setRows((was) => ({ ...was, ...Object.fromEntries(made.map((r) => [r.item_id, r])) }));
      }
      running.current = false;
      setBusy(false);
    };
    run();
  }, [missing, t]);

  const found = ({ kind, row }: Translatable) => {
    const r = rows?.[row.id];
    return r?.fields && r.source_hash === textHash(textsOf(kind, row)) ? r.fields : null;
  };
  return {
    busy,
    error,
    // The row to show, never the one to edit or save.
    story: <T extends Extract<Translatable, { kind: "story" }>["row"]>(row: T): T => (originals.includes(row.id) ? row : { ...row, ...found({ kind: "story", row }) }),
    photo: <T extends Extract<Translatable, { kind: "photo" }>["row"]>(row: T): T => (originals.includes(row.id) ? row : { ...row, ...found({ kind: "photo", row }) }),
    person: <T extends Extract<Translatable, { kind: "person" }>["row"]>(row: T): T => (originals.includes(row.id) ? row : { ...row, ...found({ kind: "person", row }) }),
    has: (item: Translatable) => !!found(item),
    original: (id: string) => originals.includes(id),
    toggle: (id: string) => setOriginals((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id])),
  };
}

// Under a translated text: the words as they were written, one tap away.
export function SeeOriginal({ tr, item }: { tr: Translations; item: Translatable }) {
  const { t } = useFamily();
  if (!tr.has(item)) return null;
  const original = tr.original(item.row.id);
  return (
    <button className="min-h-11 self-start text-left text-sm text-muted" onClick={() => tr.toggle(item.row.id)}>
      {original ? t("Original text") : t("Translated by Hem")} · <span className="underline underline-offset-2">{original ? t("See the translation") : t("See the original")}</span>
    </button>
  );
}

export function TranslatingNote({ tr }: { tr: Translations }) {
  const { t } = useFamily();
  if (tr.busy) return <p className="flex items-center gap-2 text-sm text-muted"><ThinkingDots size={7} /> {t("Hem is translating…")}</p>;
  return tr.error ? <p role="status" className="text-sm text-muted">{tr.error}</p> : null;
}
