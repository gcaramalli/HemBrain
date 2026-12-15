import { serveMcp } from "@/lib/mcp/handler";

// Connector with the secret outside the URL (Claude Code, Meta Muse…). Clients
// differ in how they send a key, so take it from wherever it shows up:
// "Authorization: Bearer <key>", a bare "Authorization: <key>", Basic auth
// (key as user or password), an "X-API-Key"-style header or ?key= / ?token=.
// Someone pasting their whole link (…/api/mcp/<key>) as the key works too.
// The Claude app uses /api/mcp/<token> instead.
const KEY_HEADERS = ["x-api-key", "x-hem-key", "x-hembrain-key", "x-auth-token", "api-key"];

function clean(value: string | null | undefined) {
  const v = value?.trim().replace(/^["']|["']$/g, "");
  if (!v) return null;
  return v.match(/\/api\/mcp\/([A-Za-z0-9_-]{24,})/)?.[1] ?? v;
}

function fromBasic(encoded: string) {
  try {
    const [user, ...rest] = atob(encoded).split(":");
    const pass = rest.join(":");
    return [clean(pass), clean(user)].filter((v): v is string => !!v && v.length >= 24);
  } catch {
    return [];
  }
}

function candidates(request: Request) {
  const out: (string | null)[] = [];
  const auth = request.headers.get("authorization")?.trim();
  if (auth) {
    const [scheme, ...rest] = auth.split(/\s+/);
    const value = rest.join(" ");
    if (/^basic$/i.test(scheme)) out.push(...fromBasic(value));
    else if (value && /^(bearer|token|key|apikey|api-key)$/i.test(scheme)) out.push(clean(value));
    else out.push(clean(auth));
  }
  for (const h of KEY_HEADERS) out.push(clean(request.headers.get(h)));
  const params = new URL(request.url).searchParams;
  for (const p of ["key", "token", "api_key"]) out.push(clean(params.get(p)));
  return [...new Set(out.filter((v): v is string => !!v))];
}

async function handler(request: Request) {
  for (const token of candidates(request)) {
    const response = await serveMcp(request, token);
    if (response) return response;
  }
  return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="hembrain"' } });
}

export { handler as GET, handler as POST, handler as DELETE };
