"use client";

import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFamily } from "./family-context";
import { useSigned } from "./use-album";
import { cropPhoto } from "@/lib/shrink-photo";
import type { TreePhotoFile } from "@/lib/types";

type View = { k: number; x: number; y: number };
const START: View = { k: 1, x: 0, y: 0 };

// One finger moves, two fingers (or the wheel) zoom. `room` = how far it may move at a zoom.
function usePanZoom(max: number, room: (k: number) => { x: number; y: number }, onSwipe?: (dir: 1 | -1) => void) {
  const [view, setView] = useState(START);
  const now = useRef(START);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const from = useRef({ x: 0, many: false });
  const go = (v: View) => {
    const k = Math.min(max, Math.max(1, v.k));
    const r = room(k);
    now.current = { k, x: Math.min(r.x, Math.max(-r.x, v.x)), y: Math.min(r.y, Math.max(-r.y, v.y)) };
    setView(now.current);
  };
  // Zoom keeping the point under the fingers where it is; x, y from the middle of the box.
  const zoom = (k: number, x = 0, y = 0) => {
    const v = now.current;
    const next = Math.min(max, Math.max(1, k));
    go({ k: next, x: x - ((x - v.x) * next) / v.k, y: y - ((y - v.y) * next) / v.k });
  };
  const local = (e: { currentTarget: Element; clientX: number; clientY: number }) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - b.left - b.width / 2, y: e.clientY - b.top - b.height / 2 };
  };
  const end = (e: React.PointerEvent) => {
    const start = from.current;
    const was = fingers.current.delete(e.pointerId);
    if (!was || fingers.current.size || e.type === "pointercancel" || start.many || now.current.k > 1.02) return;
    const dx = local(e).x - start.x;
    if (Math.abs(dx) > 50) onSwipe?.(dx < 0 ? 1 : -1);
  };
  return {
    view,
    zoom,
    on: {
      onPointerDown: (e: React.PointerEvent) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        fingers.current.set(e.pointerId, local(e));
        from.current = fingers.current.size === 1 ? { x: local(e).x, many: false } : { ...from.current, many: true };
      },
      onPointerMove: (e: React.PointerEvent) => {
        const before = [...fingers.current.values()];
        if (!fingers.current.has(e.pointerId)) return;
        fingers.current.set(e.pointerId, local(e));
        const after = [...fingers.current.values()];
        const mid = (p: typeof after) => ({ x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length });
        const [a, b] = [mid(before), mid(after)];
        const v = now.current;
        go({ ...v, x: v.x + b.x - a.x, y: v.y + b.y - a.y });
        if (after.length > 1) {
          const gap = (p: typeof after) => Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
          zoom((now.current.k * gap(after)) / Math.max(1, gap(before)), b.x, b.y);
        }
      },
      onPointerUp: end,
      onPointerCancel: end,
      onDoubleClick: (e: React.MouseEvent) => (now.current.k > 1.02 ? go(START) : zoom(2.5, local(e).x, local(e).y)),
      onWheel: (e: React.WheelEvent) => zoom(now.current.k * Math.exp(-e.deltaY / 300), local(e).x, local(e).y),
    },
  };
}

const transform = (v: View) => `translate(${v.x}px, ${v.y}px) scale(${v.k})`;

// One page, back to its whole size when another one comes.
function ZoomPage({ src, alt, onSwipe }: { src?: string; alt: string; onSwipe: (dir: 1 | -1) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const { view, on } = usePanZoom(6, (k) => ({ x: ((box.current?.clientWidth ?? 0) * (k - 1)) / 2, y: ((box.current?.clientHeight ?? 0) * (k - 1)) / 2 }), onSwipe);
  return (
    <div ref={box} className="absolute inset-0 touch-none select-none" {...on}>
      {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, nothing to optimise */}
      {src && <img src={src} alt={alt} draggable={false} className="h-full w-full object-contain" style={{ transform: transform(view) }} />}
    </div>
  );
}

// Full screen: pinch or double tap to zoom, swipe or arrows for the other pages.
export function PhotoViewer({ files, start, title, thumbs, onClose }: { files: TreePhotoFile[]; start: number; title: string; thumbs: Record<string, string>; onClose: () => void }) {
  const { supabase, t } = useFamily();
  const [i, setI] = useState(start);
  const box = useRef<HTMLDivElement>(null);
  const file = files[Math.min(i, files.length - 1)];
  const links = useSigned(files.map((f) => f.screen_path));
  const turn = (dir: 1 | -1) => {
    if (files[i + dir]) setI(i + dir);
  };
  useEffect(() => box.current?.focus(), []);
  // On the window: a button that turns disabled (last page) loses the focus, and the keys with it.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") turn(1);
      if (e.key === "ArrowLeft") turn(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  async function original() {
    const { data } = await supabase.storage.from("tree").createSignedUrl(file.original_path!, 60, { download: true });
    if (data) window.location.assign(data.signedUrl);
  }

  const round = "grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white disabled:opacity-30";
  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      className="fixed inset-0 z-50 overflow-hidden bg-black outline-none"
    >
      <ZoomPage key={file.id} src={links[file.screen_path] ?? thumbs[file.thumb_path]} alt={title} onSwipe={turn} />
      <div className="absolute inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] flex justify-between">
        {file.original_path ? <button className={round} aria-label={t("Download the original")} onClick={original}><Download size={20} /></button> : <span />}
        <button className={round} aria-label={t("Close")} onClick={onClose}><X size={22} /></button>
      </div>
      {files.length > 1 && (
        <div className="absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between text-white">
          <button className={round} aria-label={t("Previous page")} disabled={i === 0} onClick={() => turn(-1)}><ChevronLeft size={22} /></button>
          <span className="rounded-full bg-black/50 px-3 py-1 text-sm">{t("Page {n} of {total}", { n: i + 1, total: files.length })}</span>
          <button className={round} aria-label={t("Next page")} disabled={i === files.length - 1} onClick={() => turn(1)}><ChevronRight size={22} /></button>
        </div>
      )}
    </div>
  );
}

const FRAME = 260;

// A face out of a photo: move and zoom under the circle, then keep what is in it.
export function PortraitCropper({ file, onSave, onCancel }: { file: TreePhotoFile; onSave: (portrait: Blob) => Promise<void>; onCancel: () => void }) {
  const { supabase, t } = useFamily();
  const [src, setSrc] = useState<{ blob: Blob; url: string } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fit = size ? FRAME / Math.min(size.w, size.h) : 1; // the short side fills the circle
  const { view, on, zoom } = usePanZoom(8, (k) => ({ x: size ? Math.max(0, (size.w * fit * k - FRAME) / 2) : 0, y: size ? Math.max(0, (size.h * fit * k - FRAME) / 2) : 0 }));
  useLayoutEffect(() => {
    let url = "";
    let here = true;
    supabase.storage.from("tree").download(file.screen_path).then(({ data, error }) => {
      if (!here) return;
      if (error) return setError(error.message);
      url = URL.createObjectURL(data);
      setSrc({ blob: data, url });
    });
    return () => {
      here = false;
      URL.revokeObjectURL(url);
    };
  }, [supabase, file.screen_path]);

  async function save() {
    if (!src || !size) return;
    setBusy(true);
    const scale = fit * view.k;
    const side = FRAME / scale;
    try {
      await onSave(await cropPhoto(src.blob, size.w / 2 - view.x / scale - side / 2, size.h / 2 - view.y / scale - side / 2, side, 800));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <p className="text-center text-sm text-muted">{t("Move and zoom until the face fills the circle.")}</p>
      <div className="relative touch-none select-none overflow-hidden rounded-full bg-accent-soft" style={{ width: FRAME, height: FRAME }} {...on}>
        {src && (
          // eslint-disable-next-line @next/next/no-img-element -- a local copy
          <img
            src={src.url}
            alt=""
            draggable={false}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            className="absolute max-w-none"
            style={size ? { width: size.w * fit, height: size.h * fit, left: (FRAME - size.w * fit) / 2, top: (FRAME - size.h * fit) / 2, transform: transform(view) } : { opacity: 0 }}
          />
        )}
      </div>
      <input type="range" min={1} max={8} step={0.05} value={view.k} aria-label={t("Zoom")} className="w-64" onChange={(e) => zoom(Number(e.target.value))} />
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-ghost" onClick={onCancel}>{t("Cancel")}</button>
        <button className="btn" disabled={busy || !size} onClick={save}>{busy ? t("Saving…") : t("Use as portrait")}</button>
      </div>
    </div>
  );
}
