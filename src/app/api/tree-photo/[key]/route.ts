import { receivePhoto } from "@/lib/tree-photos";

// The file of a photo described with add_tree_photo. No login: the key in the link is the
// secret (src/lib/tree-photos.ts). Sent by the family's Claude;
// ?page=2&of=11 for the pages of a document.
const MAX = 4.4 * 1024 * 1024; // Vercel refuses bodies over 4.5 MB

async function handler(req: Request, { params }: RouteContext<"/api/tree-photo/[key]">) {
  const { key } = await params;
  const say = (message: string, status: number) => new Response(message, { status });
  if (Number(req.headers.get("content-length") ?? 0) > MAX) return say("Too big: send a JPEG under 4 MB.", 413);
  const file = Buffer.from(await req.arrayBuffer());
  if (!file.length || file.length > MAX) return say("Send the picture itself as the body, under 4 MB.", 413);
  const q = new URL(req.url).searchParams;
  const [page, of] = [Number(q.get("page") ?? 1), Number(q.get("of") ?? 1)];
  if (![page, of].every((n) => Number.isInteger(n) && n >= 1 && n <= 100) || page > of) return say("page and of must be whole numbers, page 1 to of.", 400);
  try {
    const done = await receivePhoto(key, file, page, of);
    if (done === "gone") return say("This address was already used or is too old. For a new one: update_tree_photo with new_link: true.", 410);
    if (done === "unreadable") return say("This isn't a picture that can be read: convert it to JPEG.", 415);
    return say(of > 1 ? `Page ${page} of ${of} added.` : "Added to the album.", 201);
  } catch (e) {
    console.error("tree-photo", e);
    return say("The photo couldn't be saved. Try again.", 500);
  }
}

export { handler as POST, handler as PUT };
