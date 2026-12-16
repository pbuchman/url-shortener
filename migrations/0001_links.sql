CREATE TABLE links (
    alias TEXT PRIMARY KEY NOT NULL,
    target_url TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    revoked_at INTEGER
);

CREATE INDEX links_expiring ON links(expires_at)
    WHERE expires_at IS NOT NULL AND target_url IS NOT NULL;
