export type Link = {
  alias: string;
  target_url: string | null;
  created_at: number;
  expires_at: number | null;
  revoked_at: number | null;
};

type NewLink = { url: string; now: number; expires: number | null; alias?: string };

export function validAlias(alias: unknown): alias is string {
  return typeof alias === "string" && /^[a-zA-Z0-9_-]{3,64}$/.test(alias) &&
    !/^(?:api|cdn-cgi)$/i.test(alias);
}

function randomAlias(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}

export async function createLink(
  db: D1Database, data: NewLink, next = randomAlias,
): Promise<Link | null> {
  const insert = db.prepare(
    "INSERT INTO links(alias,target_url,created_at,expires_at) VALUES (?,?,?,?) " +
    "ON CONFLICT(alias) DO NOTHING RETURNING *",
  );
  for (let attempt = 0; attempt < 5; attempt++) {
    const alias = data.alias ?? next();
    const row = await insert.bind(alias, data.url, data.now, data.expires).first<Link>();
    if (row || data.alias !== undefined) return row;
  }
  throw new Error("Alias generation unavailable");
}

export function getLink(db: D1Database, alias: string): Promise<Link | null> {
  // A fresh primary read on every request, not a session reused across requests.
  return db.withSession("first-primary").prepare("SELECT * FROM links WHERE alias = ?")
    .bind(alias).first<Link>();
}

export function revokeLink(db: D1Database, alias: string, now: number): Promise<Link | null> {
  return db.prepare(
    "UPDATE links SET target_url = NULL, revoked_at = COALESCE(revoked_at, ?) " +
    "WHERE alias = ? RETURNING *",
  ).bind(now, alias).first<Link>();
}

export async function clearExpired(db: D1Database, now: number): Promise<void> {
  await db.prepare(
    "UPDATE links SET target_url = NULL WHERE expires_at <= ? AND target_url IS NOT NULL",
  ).bind(now).run();
}

export function changeExpiry(
  db: D1Database, alias: string, previous: number | null, next: number | null, now: number,
): Promise<Link | null> {
  // Check again at the database, including the time spent waiting for the write.
  // IS compares two nullable timestamps; a stale writer must never revive a link.
  return db.prepare(
    "UPDATE links SET expires_at = ?1 WHERE alias = ?2 AND expires_at IS ?3 " +
    "AND revoked_at IS NULL AND target_url IS NOT NULL " +
    "AND (expires_at IS NULL OR expires_at > max(?4, unixepoch())) " +
    "AND (?1 IS NULL OR ?1 > max(?4, unixepoch())) RETURNING *",
  ).bind(next, alias, previous, now).first<Link>();
}
