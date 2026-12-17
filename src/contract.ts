// Fields safe to show in the panel. Keep disclosure out of all metadata.
export type LinkInfo = {
  alias: string;
  shortUrl: string;
  status: "active" | "expired" | "revoked";
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  targetHost: string | null;
  canExtend: boolean;
  maxExpiresAt: string | null;
};
export type Page = { links: LinkInfo[]; nextOffset: number | null };
