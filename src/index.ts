import { InvalidData } from "./expiry";
import { clearExpired, getLink, revokeLink, validAlias } from "./links";
import { metadata, now, privacy, reserve, response, statusOf, type Bindings } from "./http";
import { panel } from "./panel";

async function deviceApi(request: Request, path: string, env: Bindings) {
  const { method } = request;
  if (path === "/api/links") {
    if (method !== "POST") return response(405, { Allow: "POST" });
    const link = await reserve(request, env);
    return link ? Response.json(metadata(link, env.PUBLIC_ORIGIN), { status: 201, headers: privacy }) : response(409);
  }
  const alias = /^\/api\/links\/([^/]+)$/.exec(path)?.[1];
  if (!validAlias(alias)) return response(404);
  if (method !== "GET" && method !== "DELETE") return response(405, { Allow: "GET, DELETE" });
  const link = method === "DELETE"
    ? await revokeLink(env.DB, alias, now())
    : await getLink(env.DB, alias);
  return link ? Response.json(metadata(link, env.PUBLIC_ORIGIN), { headers: privacy }) : response(404);
}

export default {
  async scheduled(_event: ScheduledController, env: Bindings) {
    await clearExpired(env.DB, now());
  },

  async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // The existing public domain serves HTTP and HTTPS. Only the panel
    // requires an exact origin (including scheme), even for static assets.
    if (url.host !== new URL(env.PUBLIC_ORIGIN).host) return panel(request, url, env, ctx);
    const path = url.pathname;
    try {
      if (path === "/api" || path.startsWith("/api/")) {
        if (!env.ACCESS_AUD?.trim() || ctx.access?.aud !== env.ACCESS_AUD) return response(403);
        return await deviceApi(request, path, env);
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
