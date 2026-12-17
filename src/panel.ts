import { asset } from "./assets";
import { expiry, InvalidData, sourceDeadline, timestamp } from "./expiry";
import { body, iso, metadata, now, reserve, response, statusOf, type Bindings } from "./http";
import { changeExpiry, getLink, revokeLink, validAlias, type Link } from "./links";
import type { LinkInfo, Page } from "./contract";

const panelHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; " +
    "font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; " +
    "frame-ancestors 'none'; form-action 'none'; object-src 'none'",
};

async function authorized(request: Request, url: URL, env: Bindings, ctx: ExecutionContext) {
  if (url.origin !== env.ADMIN_ORIGIN || !env.ADMIN_ACCESS_AUD?.trim() ||
      env.ADMIN_ACCESS_AUD === env.ACCESS_AUD || ctx.access?.aud !== env.ADMIN_ACCESS_AUD ||
      !env.ADMIN_EMAIL?.trim() || !env.SHARE_HOST?.trim()) return false;
  if (request.method !== "GET" && (request.headers.get("Origin") !== url.origin ||
      request.headers.get("X-Links-Admin") !== "1")) return false;
  try {
    const identity = await ctx.access.getIdentity();
    // The Access policy itself requires Google. Also fail closed if the
    // platform supplies an explicit provider that contradicts that policy.
    if (identity?.idp && identity.idp.type.toLowerCase() !== "google") return false;
    return identity?.email?.toLowerCase() === env.ADMIN_EMAIL.toLowerCase();
  } catch {
    return false;
  }
}

function finiteShare(target: URL, link: Link, env: Bindings) {
  return link.expires_at !== null &&
    target.hostname.replace(/\.+$/, "") === env.SHARE_HOST?.toLowerCase().replace(/\.+$/, "");
}

function describe(link: Link, env: Bindings, at = now()): LinkInfo {
  const basic = metadata(link, env.PUBLIC_ORIGIN, at);
  if (basic.status !== "active" || !link.target_url) {
    return { ...basic, targetHost: null, canExtend: false, maxExpiresAt: null };
  }
  const target = new URL(link.target_url);
  // D1 holds no independent expiry for files on the sharing service. The
  // current deadline is the only safe upper bound; never fetch the file.
  const cap = finiteShare(target, link, env) ? link.expires_at : sourceDeadline(target, at);
  return {
    ...basic, targetHost: target.hostname, maxExpiresAt: iso(cap),
    canExtend: link.expires_at !== null && (cap === null || cap > link.expires_at),
  };
}

const active = "revoked_at IS NULL AND target_url IS NOT NULL AND (expires_at IS NULL OR expires_at > ?1)";
const filters = {
  all: "1",
  active,
  expiring: active + " AND expires_at <= ?1 + 86400",
  expired: "revoked_at IS NULL AND (target_url IS NULL OR expires_at <= ?1)",
  revoked: "revoked_at IS NOT NULL",
};
const orders = {
  newest: "created_at DESC, rowid DESC",
  expiry: "expires_at IS NULL, expires_at, alias",
  alias: "alias COLLATE NOCASE, alias",
};

async function list(params: URLSearchParams, env: Bindings): Promise<Page> {
  const filter = params.get("filter") ?? "all";
  const sort = params.get("sort") ?? "newest";
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const start = params.get("offset") ?? "0";
  if (!Object.hasOwn(filters, filter) || !Object.hasOwn(orders, sort) ||
      !/^\d{1,9}$/.test(start) || q.length > 255) throw new InvalidData();
  const at = now();
  const where = filters[filter as keyof typeof filters];
  const order = orders[sort as keyof typeof orders];
  const db = env.DB.withSession("first-primary");
  // Only constant clauses chosen from the tables above enter SQL. Search
  // using URL.hostname, not substrings of the path, signature or fragment.
  const page = db.prepare("SELECT * FROM links WHERE " + where + " ORDER BY " + order +
    " LIMIT 51 OFFSET ?2");
  const links: LinkInfo[] = [];
  let offset = Number(start);
  for (;;) {
    const { results } = await page.bind(at, offset).all<Link>();
    for (const link of results) {
      const match = describe(link, env, at);
      if (!q || match.alias.toLowerCase().includes(q) || match.targetHost?.includes(q)) {
        if (links.length === 50) return { links, nextOffset: offset };
        links.push(match);
      }
      offset++;
    }
    if (results.length < 51) return { links, nextOffset: null };
  }
}

async function edit(request: Request, env: Bindings, link: Link) {
  const data = await body(request, ["previousExpiresAt", "permanent", "expiresAt", "ttlSeconds"]);
  if (!Object.hasOwn(data, "previousExpiresAt") || Object.keys(data).length !== 2) throw new InvalidData();
  const previous = data.previousExpiresAt === null ? null : timestamp(data.previousExpiresAt);
  const at = now();
  if (statusOf(link, at) !== "active" || !link.target_url || previous !== link.expires_at) {
    return response(409);
  }
  const target = new URL(link.target_url);
  const next = expiry(target, data, at);
  if (finiteShare(target, link, env) && (next === null || next > link.expires_at!)) throw new InvalidData();
  const changed = await changeExpiry(env.DB, link.alias, previous, next, at);
  return changed ? Response.json(describe(changed, env)) : response(409);
}

async function route(request: Request, url: URL, env: Bindings): Promise<Response> {
  const path = url.pathname;
  const { method } = request;
  if (!path.startsWith("/api/")) return asset(path, method, env.PUBLIC_ORIGIN);
  if (path === "/api/links") {
    if (method === "GET") return Response.json(await list(url.searchParams, env));
    if (method !== "POST") return response(405, { Allow: "GET, POST" });
    const link = await reserve(request, env);
    return link ? Response.json(describe(link, env), { status: 201 }) : response(409);
  }
  const match = /^\/api\/links\/([^/]+)(\/reveal)?$/.exec(path);
  const alias = match?.[1];
  if (!validAlias(alias)) return response(404);
  if (match?.[2]) {
    if (method !== "POST") return response(405, { Allow: "POST" });
    const current = await getLink(env.DB, alias);
    if (!current) return response(404);
    if (statusOf(current) !== "active") return response(410);
    return Response.json({ url: current.target_url });
  }
  if (!["GET", "DELETE", "PATCH"].includes(method)) {
    return response(405, { Allow: "GET, DELETE, PATCH" });
  }
  const link = method === "DELETE" ? await revokeLink(env.DB, alias, now()) : await getLink(env.DB, alias);
  if (!link) return response(404);
  if (method === "PATCH") return edit(request, env, link);
  return Response.json(describe(link, env));
}

export async function panel(request: Request, url: URL, env: Bindings, ctx: ExecutionContext) {
  let result: Response;
  try {
    result = await authorized(request, url, env, ctx) ? await route(request, url, env) : response(403);
  } catch (error) {
    result = response(error instanceof InvalidData ? 400 : 503);
  }
  for (const [key, value] of Object.entries(panelHeaders)) result.headers.set(key, value);
  return result;
}
