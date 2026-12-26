import { receivePhoto } from "@/lib/tree-photos";

// The file of a photo described with add_tree_photo. No login: the key in the link is the
// secret (src/lib/tree-photos.ts). Sent by the family's Claude, or by the page /photo/<key>.
const MAX = 4.4 * 1024 * 1024; // Vercel refuses bodies over 4.5 MB

async function handler(req: Request, { params }: RouteContext<"/api/tree-photo/[key]">) {
  const { key } = await params;
  const say = (message: string, status: number) => new Response(message, { status });
  if (Number(req.headers.get("content-length") ?? 0) > MAX) return say("Too big: send a JPEG under 4 MB.", 413);
  const file = Buffer.from(await req.arrayBuffer());
  if (!file.length || file.length > MAX) return say("Send the picture itself as the body, under 4 MB.", 413);
  try {
    const done = await receivePhoto(key, file);
    if (done === "gone") return say("This link was already used or is too old: call add_tree_photo again.", 410);
    if (done === "unreadable") return say("This isn't a picture that can be read: convert it to JPEG.", 415);
    return say("Added to the album.", 201);
  } catch (e) {
    console.error("tree-photo", e);
    return say("The photo couldn't be saved. Try again.", 500);
  }
}

export { handler as POST, handler as PUT };
