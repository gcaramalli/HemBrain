// A tiny in-memory stand-in for Supabase's REST API, so the connector's real tools can be
// tested without a database or anyone's data. Only the filters those tools use.
type Row = Record<string, unknown> & { id?: string };

export const FAMILY = "00000000-0000-4000-8000-000000000001";
export const OTHER_FAMILY = "00000000-0000-4000-8000-000000000002";
export const PROFILE = "00000000-0000-4000-8000-0000000000aa";

export const removed: string[] = []; // files deleted from storage

export function fakeSupabase() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://supabase.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  const tables: Record<string, Row[]> = {};
  const defaults: Record<string, Row> = {
    people: { relation: null, circle: "friend", parent_ids: [], language: null, notes: null, tree_person_id: null },
    tree_photos: { person_ids: [], story_ids: [], kind: "photo", title: null, source: null, caption: null, taken: null, place: null, upload_key: null, as_portrait: false },
    memories: { person_ids: [], member_ids: [], happened_on: null },
  };
  const list = (v: string) => v.slice(v.indexOf(v[0] === "i" ? "(" : "{") + 1, -1).split(",").filter(Boolean).map((x) => x.replace(/^"|"$/g, ""));
  const test = (row: Row, k: string, v: string) => {
    if (v.startsWith("eq.")) return String(row[k]) === v.slice(3);
    if (v.startsWith("in.")) return list(v).includes(String(row[k]));
    if (v.startsWith("cs.")) return list(v).every((x) => ((row[k] as string[]) ?? []).includes(x));
    if (v === "is.null") return row[k] == null;
    if (v === "not.is.null") return row[k] != null;
    if (v.startsWith("lt.")) return String(row[k]) < v.slice(3);
    throw new Error(`fake supabase: filter ${k}=${v}`);
  };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host !== "supabase.test") throw new Error(`No network in tests: ${url.host}`);
    if (url.pathname.startsWith("/storage/v1/object/sign/")) {
      const { paths } = JSON.parse(String(init!.body)) as { paths: string[] };
      return new Response(JSON.stringify(paths.map((path) => ({ path, signedURL: `/object/sign/tree/${path}?token=t`, error: null }))), { headers: { "content-type": "application/json" } });
    }
    if (url.pathname.startsWith("/storage/v1/object/tree")) {
      removed.push(...(JSON.parse(String(init!.body)) as { prefixes: string[] }).prefixes);
      return new Response("[]", { headers: { "content-type": "application/json" } });
    }
    const name = url.pathname.replace("/rest/v1/", "");
    const rows = (tables[name] ??= []);
    const filters = [...url.searchParams].filter(([k]) => !["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k));
    const hits = rows.filter((r) => filters.every(([k, v]) => test(r, k, v)));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    // Every query and every row written must name the family: this is what keeps families apart.
    if (method === "POST" ? [body].flat().some((r: Row) => r.family_id !== FAMILY) : !filters.some(([k, v]) => k === "family_id" && v === `eq.${FAMILY}`)) throw new Error(`${method} ${name} without the family's id`);
    const key = (r: Row) => (name === "tree_parents" ? `${r.child_id}|${r.parent_id}` : r.id);
    let out: Row[] = hits;
    if (method === "POST") {
      out = [body].flat().map((r: Row) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...defaults[name], ...r }));
      tables[name] = [...rows.filter((r) => !out.some((x) => key(x) === key(r))), ...out];
    } else if (method === "PATCH") hits.forEach((r) => Object.assign(r, body));
    else if (method === "DELETE") {
      tables[name] = rows.filter((r) => !hits.includes(r));
      if (name === "tree_people") {
        const gone = new Set(hits.map((r) => r.id));
        tables.tree_parents = (tables.tree_parents ?? []).filter((l) => !gone.has(l.child_id as string) && !gone.has(l.parent_id as string));
        for (const p of tables.people ?? []) if (gone.has(p.tree_person_id as string)) p.tree_person_id = null;
      }
    }
    const one = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    const slice = out.slice(Number(url.searchParams.get("offset") ?? 0));
    return new Response(JSON.stringify(one ? slice[0] : slice), { status: method === "POST" ? 201 : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return tables;
}
