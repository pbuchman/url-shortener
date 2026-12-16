import { expiry, InvalidData } from "./expiry";
import { clearExpired, createLink, getLink, revokeLink, validAlias, type Link } from "./links";

type Bindings = { DB: D1Database; PUBLIC_ORIGIN: string; ACCESS_AUD: string };
const privacy = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const now = () => Math.floor(Date.now() / 1000);
const iso = (time: number | null) =>
  time === null ? null : new Date(time * 1000).toISOString().replace(".000Z", "Z");

function response(status: number, extra: Record<string, string> = {}) {
  return new Response(null, { status, headers: { ...privacy, ...extra } });
}

function statusOf(link: Link) {
  if (link.revoked_at !== null) return "revoked";
  if (link.target_url === null || (link.expires_at !== null && link.expires_at <= now())) {
    return "expired";
  }
  return "active";
}

function metadata(link: Link, origin: string, status = 200) {
  return Response.json({
    alias: link.alias,
    shortUrl: origin + "/" + link.alias,
    status: statusOf(link),
    createdAt: iso(link.created_at),
    expiresAt: iso(link.expires_at),
    revokedAt: iso(link.revoked_at),
  }, { status, headers: privacy });
}

async function body(request: Request): Promise<Record<string, unknown>> {
  if (!request.body) throw new InvalidData();
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let raw = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32768) {
        await reader.cancel();
        throw new InvalidData();
      }
      raw += decoder.decode(value, { stream: true });
    }
    const data: unknown = JSON.parse(raw + decoder.decode());
    const fields = ["url", "alias", "ttlSeconds", "expiresAt", "permanent"];
    if (!data || typeof data !== "object" || Array.isArray(data) ||
        Object.keys(data).some(key => !fields.includes(key))) throw new InvalidData();
    return data as Record<string, unknown>;
  } catch {
    throw new InvalidData();
  }
}

function destination(value: unknown, origin: string): URL {
  // Validate a serialized URL. Never rebuild a signed query for storage.
  if (typeof value !== "string" || !/^https:\/\/[^/?#]+/i.test(value) ||
      /[^\x21-\x7e]|\\|%(?![\da-f]{2})/i.test(value) ||
      /^https:\/\/[^/?#]*@/i.test(value) || !URL.canParse(value)) throw new InvalidData();
  const target = new URL(value);
  const host = (url: URL) => url.hostname.replace(/\.+$/, "");
  if (target.username || target.password || host(target) === host(new URL(origin))) {
    throw new InvalidData();
  }
  return target;
}

async function admin(request: Request, path: string, env: Bindings) {
  const { method } = request;
  if (path === "/api/links") {
    if (method !== "POST") return response(405, { Allow: "POST" });
    const data = await body(request);
    const target = destination(data.url, env.PUBLIC_ORIGIN);
    if ("alias" in data && !validAlias(data.alias)) throw new InvalidData();
    const created = now();
    const link = await createLink(env.DB, {
      url: data.url as string,
      now: created,
      expires: expiry(target, data, created),
      ...(typeof data.alias === "string" ? { alias: data.alias } : {}),
    });
    return link ? metadata(link, env.PUBLIC_ORIGIN, 201) : response(409);
  }
  const alias = /^\/api\/links\/([^/]+)$/.exec(path)?.[1];
  if (!validAlias(alias)) return response(404);
  if (method !== "GET" && method !== "DELETE") return response(405, { Allow: "GET, DELETE" });
  const link = method === "DELETE"
    ? await revokeLink(env.DB, alias, now())
    : await getLink(env.DB, alias);
  return link ? metadata(link, env.PUBLIC_ORIGIN) : response(404);
}

export default {
  async scheduled(_event: ScheduledController, env: Bindings) {
    await clearExpired(env.DB, now());
  },

  async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    try {
      if (path === "/api" || path.startsWith("/api/")) {
        if (!env.ACCESS_AUD?.trim() || ctx.access?.aud !== env.ACCESS_AUD) return response(403);
        return await admin(request, path, env);
      }
      const alias = path.slice(1);
      if (!validAlias(alias)) return response(404);
      if (request.method !== "GET" && request.method !== "HEAD") {
        return response(405, { Allow: "GET, HEAD" });
      }
      const link = await getLink(env.DB, alias);
      if (!link) return response(404);
      if (statusOf(link) !== "active" || !link.target_url) return response(410);
      return response(302, { Location: link.target_url });
    } catch (error) {
      return response(error instanceof InvalidData ? 400 : 503);
    }
  },
} satisfies ExportedHandler<Bindings>;
