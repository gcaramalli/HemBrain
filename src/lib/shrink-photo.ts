// What a phone can do with a photo before it is sent: read it (HEIC included), draw
// smaller copies the right way up, and find when the camera took it. The copies are redrawn, so
// they carry nothing the phone hid inside, such as where the photo was taken.

export class UnreadablePhoto extends Error {}

type Drawn = { img: CanvasImageSource; w: number; h: number; done: () => void };

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

// What the file is, from its first bytes: phones and browsers often leave a HEIC's type empty.
export async function photoType(file: Blob): Promise<{ mime: string; ext: string } | null> {
  const b = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xd8) return { mime: "image/jpeg", ext: "jpg" };
  if (ascii(b, 1, 3) === "PNG") return { mime: "image/png", ext: "png" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return { mime: "image/webp", ext: "webp" };
  if (ascii(b, 4, 4) === "ftyp" && ascii(b, 8, 4) !== "avif" && /hei[cxms]|hev[cx]|mif1|msf1/.test(ascii(b, 8, 24))) return { mime: "image/heic", ext: "heic" };
  return null;
}

async function read(file: Blob): Promise<Drawn> {
  const bitmap = async (b: Blob): Promise<Drawn> => {
    const img = await createImageBitmap(b); // turned upright by the browser
    return { img, w: img.width, h: img.height, done: () => img.close() };
  };
  try {
    return await bitmap(file);
  } catch {}
  // Safari sometimes opens a HEIC only through an <img>.
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
  }
  // Other browsers don't read HEIC at all: a decoder (3 MB), fetched only then.
  if ((await photoType(file))?.ext === "heic") {
    try {
      const { heicTo } = await import("heic-to/next");
      return await bitmap(await heicTo({ blob: file, type: "image/jpeg", quality: 0.95 }));
    } catch {}
  }
  throw new UnreadablePhoto();
}

// One JPEG per size asked for: the longest side, in pixels.
export async function shrinkPhoto(file: Blob, ...sizes: number[]): Promise<Blob[]> {
  const { img, w, h, done } = await read(file);
  try {
    const out: Blob[] = [];
    for (const size of sizes) {
      const k = Math.min(1, size / Math.max(w, h));
      out.push(await draw(img, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))));
    }
    return out;
  } finally {
    done();
  }
}

// The square someone framed, in pixels of the picture, as a portrait.
export async function cropPhoto(file: Blob, x: number, y: number, side: number, size: number): Promise<Blob> {
  const { img, done } = await read(file);
  try {
    return await draw(img, size, size, [x, y, side, side]);
  } finally {
    done();
  }
}

async function draw(img: CanvasImageSource, w: number, h: number, from?: [number, number, number, number]) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; // a transparent image would turn black
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = "high";
  if (from) g.drawImage(img, ...from, 0, 0, w, h);
  else g.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
  c.width = c.height = 0; // phones are short of canvas memory
  if (!blob) throw new UnreadablePhoto();
  return blob;
}

// "2026-12-26T15:04:05", when the camera took this picture (EXIF DateTimeOriginal), or null.
// Kept apart: for a photo of an old print it says nothing about the scene.
export function cameraDate(bytes: Uint8Array): string | null {
  for (let i = 0; (i = bytes.indexOf(0x45, i)) >= 0 && i < bytes.length - 20; i++) {
    if (ascii(bytes, i, 6) !== "Exif\0\0") continue;
    const start = i + 6;
    const order = ascii(bytes, start, 2);
    if (order !== "II" && order !== "MM") continue;
    try {
      const v = new DataView(bytes.buffer, bytes.byteOffset + start, Math.min(bytes.length - start, 65536));
      const le = order === "II";
      const find = (dir: number, tag: number) => {
        for (let n = v.getUint16(dir, le), k = 0; k < n; k++) if (v.getUint16(dir + 2 + k * 12, le) === tag) return v.getUint32(dir + 2 + k * 12 + 8, le);
        return null;
      };
      const exif = find(v.getUint32(4, le), 0x8769);
      const at = exif && find(exif, 0x9003);
      const m = at && ascii(bytes, start + at, 19).match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)$/);
      if (m && !Number.isNaN(Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}Z`))) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}`;
    } catch {} // a truncated or odd block: no date
    return null;
  }
  return null;
}
