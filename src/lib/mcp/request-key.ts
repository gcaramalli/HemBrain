import "server-only";

// Where an MCP client may put the connector key. Clients differ: Claude and
// ChatGPT use the personal link (/api/mcp/<key>), Claude Code sends
// "Authorization: Bearer <key>", and Meta Muse writes its own client, which may
// send a bare Authorization value, Basic auth, an "X-API-Key"-style header or a
// ?key= parameter. Someone pasting their whole link as the key works too.
const KEY_HEADERS = ["x-api-key", "x-hem-key", "x-hembrain-key", "x-auth-token", "api-key"];

function clean(value: string | null | undefined) {
  const v = value?.trim().replace(/^["']|["']$/g, "");
  if (!v) return null;
  return v.match(/\/api\/mcp\/([A-Za-z0-9_-]{24,})/)?.[1] ?? v;
}

function fromBasic(encoded: string) {
  try {
    const [user, ...rest] = atob(encoded).split(":");
    return [clean(rest.join(":")), clean(user)];
  } catch {
    return [];
  }
}

// Every plausible key in the request, most likely first, without duplicates
// or values too short to be a key.
export function keysFrom(request: Request, pathSegments: string[] = []) {
  const out: (string | null)[] = pathSegments.map(clean);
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
  return [...new Set(out.filter((v): v is string => !!v && v.length >= 24))];
}
