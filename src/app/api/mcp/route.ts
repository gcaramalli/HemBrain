import { serveMcp } from "@/lib/mcp/handler";
import { keysFrom } from "@/lib/mcp/request-key";

// Connector with the key outside the URL (Claude Code, Meta Muse…), read from
// whichever header or parameter the client uses (see keysFrom).
async function handler(request: Request) {
  for (const key of keysFrom(request)) {
    const response = await serveMcp(request, key);
    if (response) return response;
  }
  return new Response("Unauthorized: no Hembrain key recognised", { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="hembrain"' } });
}

export { handler as GET, handler as POST, handler as DELETE };
