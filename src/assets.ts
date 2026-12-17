import { files } from "../dist/assets";
import { response } from "./http";

export function asset(path: string, method: string, origin: string) {
  if (path === "/favicon.ico") return response(204);
  const file = files[path];
  if (!file) return response(404);
  if (method !== "GET") return response(405, { Allow: "GET" });
  const [type, data] = file;
  const content = type.startsWith("font/") ? Uint8Array.from(atob(data), c => c.charCodeAt(0))
    : path === "/" ? data.replaceAll("{{host}}", new URL(origin).host) : data;
  return new Response(content, { headers: { "Content-Type": type } });
}
