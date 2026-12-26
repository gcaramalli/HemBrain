// Photos from a phone, brought down in the browser before they are sent. Redrawing them
// also drops what the phone hid inside, such as where the photo was taken.

export class UnreadablePhoto extends Error {}

async function read(file: Blob): Promise<{ img: CanvasImageSource; w: number; h: number; done: () => void }> {
  try {
    const img = await createImageBitmap(file);
    return { img, w: img.width, h: img.height, done: () => img.close() };
  } catch {
    // Some phones only open their own format (HEIC) through an <img>.
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      URL.revokeObjectURL(url);
      throw new UnreadablePhoto();
    }
    return { img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  }
}

// One JPEG per size asked for: the longest side, in pixels.
export async function shrinkPhoto(file: Blob, ...sizes: number[]): Promise<Blob[]> {
  const { img, w, h, done } = await read(file);
  try {
    const out: Blob[] = [];
    for (const size of sizes) {
      const k = Math.min(1, size / Math.max(w, h));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff"; // a transparent image would turn black
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
      if (!blob) throw new UnreadablePhoto();
      out.push(blob);
    }
    return out;
  } finally {
    done();
  }
}
