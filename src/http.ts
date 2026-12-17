import { expiry, InvalidData } from "./expiry";
import { createLink, validAlias, type Link } from "./links";

export type Bindings = {
  DB: D1Database;
  PUBLIC_ORIGIN: string;
  ACCESS_AUD: string;
  ADMIN_ORIGIN?: string;
  ADMIN_ACCESS_AUD?: string;
  ADMIN_EMAIL?: string;
  SHARE_HOST?: string;
};
export const privacy = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
export const now = () => Math.floor(Date.now() / 1000);
export function iso(time: number): string;
export function iso(time: number | null): string | null;
export function iso(time: number | null) {
  return time === null ? null : new Date(time * 1000).toISOString().replace(".000Z", "Z");
}

export function response(status: number, extra: Record<string, string> = {}) {
  return new Response(null, { status, headers: { ...privacy, ...extra } });
}

export function statusOf(link: Link, at = now()): "active" | "expired" | "revoked" {
  if (link.revoked_at !== null) return "revoked";
  if (link.target_url === null || (link.expires_at !== null && link.expires_at <= at)) {
    return "expired";
  }
  return "active";
}

export function metadata(link: Link, origin: string, at = now()) {
  return {
    alias: link.alias,
    shortUrl: origin + "/" + link.alias,
    status: statusOf(link, at),
    createdAt: iso(link.created_at),
    expiresAt: iso(link.expires_at),
    revokedAt: iso(link.revoked_at),
  };
}

export async function body(request: Request, fields: string[]): Promise<Record<string, unknown>> {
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

export async function reserve(request: Request, env: Bindings) {
  const data = await body(request, ["url", "alias", "ttlSeconds", "expiresAt", "permanent"]);
  const target = destination(data.url, env.PUBLIC_ORIGIN);
  if ("alias" in data && !validAlias(data.alias)) throw new InvalidData();
  const created = now();
  return createLink(env.DB, {
    url: data.url as string,
    now: created,
    expires: expiry(target, data, created),
    ...(typeof data.alias === "string" ? { alias: data.alias } : {}),
  });
}
