"use client";

import { useParams } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { isLocale, translator, type Locale } from "@/lib/i18n";
import { shrinkPhoto, UnreadablePhoto } from "@/lib/shrink-photo";

const never = () => () => {};

export function PhotoDrop({ ready, caption, names, locale }: { ready: boolean; caption: string | null; names: string[]; locale: Locale | null }) {
  const { key } = useParams<{ key: string }>();
  const device = useSyncExternalStore(never, () => navigator.language.slice(0, 2), () => "en");
  const t = translator(locale ?? (isLocale(device) ? device : "en"));
  const [state, setState] = useState<"choose" | "sending" | "done">("choose");
  const [error, setError] = useState<string | null>(null);

  async function send(file: File | undefined) {
    if (!file) return;
    setState("sending");
    setError(null);
    try {
      const [body] = await shrinkPhoto(file, 2000);
      const res = await fetch(`/api/tree-photo/${key}`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body });
      if (res.ok) return setState("done");
      setError(res.status === 410 ? t("This link has been used or is too old") : t("The photo couldn't be sent."));
    } catch (e) {
      setError(e instanceof UnreadablePhoto ? t("This photo can't be read. Try another one, or a JPEG.") : t("The photo couldn't be sent."));
    }
    setState("choose");
  }

  const title = state === "done" ? t("It's in the album") : ready ? t("Add this photo to the family tree") : t("This link has been used or is too old");
  const line = state === "done" ? t("You'll find it on the page of everyone in it.") : ready ? t("Hem has written everything else down. Only the picture is missing.") : t("Ask Hem for a new one.");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <div className="card flex flex-col gap-3">
        <h1 className="h2" role="status">{title}</h1>
        {ready && caption && <p className="whitespace-pre-wrap">{caption}</p>}
        {ready && names.length > 0 && <p className="font-semibold">{names.join(", ")}</p>}
        <p className="text-sm text-muted">{line}</p>
        {error && <p className="text-sm text-danger">{error}</p>}
        {ready && state !== "done" ? (
          <label className={`btn w-full cursor-pointer text-center ${state === "sending" ? "opacity-60" : ""}`}>
            {state === "sending" ? t("Saving…") : t("Choose the photo")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              disabled={state === "sending"}
              onChange={(e) => {
                send(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
        ) : (
          <a className="btn w-full text-center" href="/tree">{t("Open the family tree")}</a>
        )}
      </div>
    </main>
  );
}
