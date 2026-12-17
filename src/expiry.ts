export class InvalidData extends Error {}

const LAST_SECOND = 253402300799; // 9999-12-31T23:59:59Z

export function timestamp(value: unknown): number {
  if (typeof value !== "string") throw new InvalidData();
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) throw new InvalidData();
  // Date.parse silently normalizes e.g. February 30 and 24:00. Check the
  // wall clock first, then apply its explicit offset and discard subseconds.
  const local = match[1] + "Z";
  const wall = Date.parse(local);
  const absolute = Date.parse(value);
  if (!Number.isFinite(wall) || !Number.isFinite(absolute) ||
      new Date(wall).toISOString().replace(".000Z", "Z") !== local) {
    throw new InvalidData();
  }
  return Math.floor(absolute / 1000);
}

export function sourceDeadline(url: URL, now: number): number | null {
  const params = new Map<string, string>();
  for (const [name, value] of url.searchParams) {
    const key = name.toLowerCase();
    if (!/^x-goog-(algorithm|credential|date|expires|signature|signedheaders)$/.test(key)) continue;
    if (params.has(key)) throw new InvalidData();
    params.set(key, value);
  }
  if (params.size === 0) return null;
  // A date/expires pair alone is not a signature. Reject partial signing
  // metadata instead of guessing its lifetime or treating it as permanent.
  const signature = params.get("x-goog-signature") ?? "";
  if (!/^(?:[a-f0-9]{2})+$/i.test(signature)) throw new InvalidData();
  const date = params.get("x-goog-date") ?? "";
  const lifetime = params.get("x-goog-expires") ?? "";
  const basic = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
  if (!basic.test(date) || !/^\d+$/.test(lifetime)) throw new InvalidData();
  const start = timestamp(date.replace(basic, "$1-$2-$3T$4:$5:$6Z"));
  const seconds = Number(lifetime);
  // GCS V4 grants a 15-minute clock tolerance before the signing time.
  if (start > now + 900 || seconds < 1 || seconds > 604800) throw new InvalidData();
  return start + seconds;
}

export function expiry(url: URL, options: Record<string, unknown>, now: number): number | null {
  const modes = ["ttlSeconds", "expiresAt", "permanent"].filter(k => Object.hasOwn(options, k));
  if (modes.length > 1) throw new InvalidData();
  const cap = sourceDeadline(url, now);
  let deadline = cap ?? now + 30 * 86400;
  if (modes[0] === "permanent") {
    if (options.permanent !== true) throw new InvalidData();
    if (cap === null) return null;
  } else if (modes[0] === "expiresAt") {
    deadline = timestamp(options.expiresAt);
  } else if (modes[0] === "ttlSeconds") {
    const ttl = options.ttlSeconds;
    if (typeof ttl !== "number" || !Number.isSafeInteger(ttl)) throw new InvalidData();
    deadline = now + ttl;
  }
  if (deadline > LAST_SECOND) throw new InvalidData();
  if (cap !== null) deadline = Math.min(cap, deadline);
  if (deadline <= now) throw new InvalidData();
  return deadline;
}
