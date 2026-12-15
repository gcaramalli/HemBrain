import { serveMcp } from "@/lib/mcp/handler";
import { keysFrom } from "@/lib/mcp/request-key";

// Personal link created in Reminders & AI (/api/mcp/<key>): the link itself is
// the secret (Claude, ChatGPT). Catch-all because some clients add their own
// endpoint after it (/api/mcp/<key>/mcp, /sse, /message) or put the key in a
// header and call /api/mcp/mcp: any segment or header holding a known key works.
async function handler(request: Request, { params }: RouteContext<"/api/mcp/[...path]">) {
  const { path } = await params;
  for (const key of keysFrom(request, path)) {
    const response = await serveMcp(request, key);
    if (response) return response;
  }
  return new Response("Unauthorized: no Hembrain key recognised", { status: 401 });
}

export { handler as GET, handler as POST, handler as DELETE };
