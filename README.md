# URL shortener

One TypeScript Worker, one D1 database and one Cloudflare Access application.
Anybody with a short link can open it. Only explicitly authorized devices can
create, inspect or revoke links. The Worker does not fetch the destination or
log request bodies, authorization headers or targets. There are no production
npm dependencies, accounts in the application, analytics or management UI.

## Local development

Use Node.js 24+ and npm. No Cloudflare account or production configuration
is needed for CI or local tests. Run these from the checkout:

```sh
npm ci
npm run typecheck
npm test
npm run deploy:dry-run
npx wrangler d1 migrations apply DB --local --config wrangler.example.jsonc
npm run dev
```

Vitest runs the actual migration and handler under Workers with local D1.
The local server denies administrative requests by default. To exercise a
positive path, copy the example to the ignored `wrangler.local.jsonc`, add
`"access": {"dev": {"aud": "example-app-audience"}}` at its root and run
`npx wrangler dev --local --ip 127.0.0.1 --config wrangler.local.jsonc`.
This [local simulation](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
is not a production policy. Never publish this copy or use real signed URLs
in tests. Public aliases are case-sensitive.

## Deploy on your own domain

Check that the Workers, D1 and Zero Trust free allowances fit your usage.
Do not enable billing to complete setup. Use an account with an active
Cloudflare zone and a vacant hostname, for example `s.example.com`.

1. Choose unused names for the Worker and database. Create a dedicated D1
   database in the dashboard or with `npx wrangler d1 create links-example`.
   Keep read replication off. Save its ID only in private configuration.
2. In Zero Trust create a [service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)
   per device with a 365-day lifetime. Store each ID and secret directly in
   that device's credential manager. The secret is shown only once. Never
   paste credentials into source, command arguments, chat or CI.
3. Create a **self-hosted** Access application on `s.example.com` with
   the path `api` (parent and [inherited paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/),
   not just `api/*`). Verify that no more-specific application overrides it.
   Use only **Service Auth** with **Include → Service Token** and the named
   tokens, not “any service token”. Do not add a Bypass or user Allow policy.
   Select a 401 response for failed service authentication when available.
   Record the application's audience tag as `ACCESS_AUD`. API requests also
   require a platform-authenticated `ctx.access.aud` matching this value.
4. Save a private configuration outside the checkout. The paths in this
   copy must resolve relative to the **configuration**, not the terminal.

   ```sh
   umask 077
   mkdir -p "$HOME/.config/url-shortener"
   CFG="$HOME/.config/url-shortener/wrangler.jsonc"
   test -e "$CFG" || cp wrangler.example.jsonc "$CFG"
   ```

   Edit the copy. Set `main` and `migrations_dir` to the absolute checkout
   paths of `src/index.ts` and `migrations`. Replace the Worker name, D1 name
   and ID, `routes[0].pattern` (hostname without scheme), `PUBLIC_ORIGIN`
   (HTTPS, no trailing slash) and `ACCESS_AUD`. Keep `DB` as the binding.
   Keep `workers_dev`, `preview_urls` and observability disabled.
5. Apply migrations **only** to the new database. With an authorized
   Wrangler session use the following. Alternatively, in the D1 dashboard
   console run the statements from `migrations/0001_links.sql` once. Do not
   mix manual and tracked migrations. Check `PRAGMA table_info(links)` and
   `PRAGMA index_list(links)`. Keep manual migration history separately.

   ```sh
   npx wrangler d1 migrations apply DB --remote --config "$CFG"
   ```

6. From a clean tested SHA, review the dry run privately. Deploy with the
   Custom Domain enabled only once Access is in place. If any existing DNS
   record, Worker or route conflicts, stop rather than replacing it.

   ```sh
   npx wrangler deploy --dry-run --config "$CFG"
   npx wrangler deploy --config "$CFG" --message "git $(git rev-parse HEAD)"
   npx wrangler deployments list --config "$CFG"
   ```

   Match the deployed version to the commit. Check DNS, TLS, Custom Domain,
   disabled alternate URLs and the hourly UTC cron. Confirm unauthenticated
   requests to both `/api` and `/api/links` are denied. On a synthetic target
   check a 201, a public 302 with exact Location, a 409 conflict, then a 410
   after revocation. Test again with a temporary second token and revoke it;
   confirm the original token still works. Do not follow administrative
   redirects or forward authentication headers to a destination.

## API

For **every** administrative request use HTTPS with
`CF-Access-Client-Id` and `CF-Access-Client-Secret` read from the credential
manager. Send targets via standard input, not a command argument. Do not
print them in logs. Use JSON with a maximum body size of 32 KiB.

```http
POST /api/links HTTP/1.1
Host: s.example.com
Content-Type: application/json

{"url":"https://example.com/doc","alias":"report","ttlSeconds":604800}
```

A successful creation returns 201. Example:

```json
{
  "alias": "report",
  "shortUrl": "https://s.example.com/report",
  "status": "active",
  "createdAt": "2026-01-01T00:00:00Z",
  "expiresAt": "2026-01-08T00:00:00Z",
  "revokedAt": null
}
```

- Supply a serialized absolute HTTPS URL with escaped non-ASCII characters,
  no embedded credentials and a host different from the shortener.
- Omit `alias` for a 96-bit Web Crypto alias (16 base64url characters).
  Up to five automatic draws are attempted. Custom aliases use 3–64 ASCII
  letters, digits, hyphens or underscores. `api` and `cdn-cgi` are reserved,
  irrespective of case. A reserved, malformed or invalid request gets 400;
  a previously used alias gets 409, even after expiry or revocation.
- Pick at most one: positive integer `ttlSeconds`, RFC 3339 `expiresAt`
  with explicit offset, or `permanent: true`. Default: 30 days. Times are
  stored as Unix seconds; fractional seconds are truncated, never extended.
  A permanent record has `expiresAt: null`.
- For [Google Cloud Storage V4 signed URLs](https://docs.cloud.google.com/storage/docs/access-control/signed-urls),
  the default and maximum deadline is `X-Goog-Date + X-Goog-Expires`,
  including for permanent requests. Parameter names are case-insensitive.
  Google V4 signing fields require a nonempty hex-encoded signature marker
  and an unambiguous date and lifetime. Partial signing metadata, expired
  windows and invalid dates are rejected. Only the validity window is
  assessed: the signature is not verified and the object is never fetched.
  The original serialized URL is not reconstructed.
- `GET /api/links/{alias}` returns the metadata above. `DELETE` on the same
  path revokes idempotently and returns metadata with the original
  revocation time. There is no list endpoint or target replacement.
- `GET /{alias}` and `HEAD /{alias}` return 302 and Location for active links,
  404 for unknown aliases, 410 for expired or revoked links and 503 on
  storage failure. Responses use `Cache-Control: no-store` and
  `Referrer-Policy: no-referrer`. Expiry is enforced on each primary read,
  not by waiting for the hourly job.

## Privacy and operations

Recipients learn the full target, including any signature. Revocation does
**not** withdraw access to an address already known to someone. Revoke the
source permission separately if needed. Do not treat a short alias as
authentication. Revocation clears the active target immediately; the hourly
job removes expired targets while retaining all alias reservations. D1
[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
may retain earlier versions (currently 7 days on Free and 30 on Paid).
Platform-level access logs and the recipient's browser are separate from
the Worker; avoid sensitive custom aliases.

**Add a device:** create a unique token, store it on that device, include
only that token alongside the existing named tokens and test with a
synthetic link. **Rotate:** before expiry authorize a replacement, verify it,
then remove the old token from the policy, revoke it and remove its Keychain
entry. **Offboard:** remove the specific token, revoke it, confirm denial and
verify an unaffected device. Never rotate another device as a side effect.

**Rollback:** record the previous working version before deployment. Use
`npx wrangler rollback <version-id> --config "$CFG"`, then verify Access,
bindings, triggers, TLS and a synthetic redirect again. Code rollback does
not roll back D1. Never drop reservations or restore an older database as
part of a routine rollback. For an unsuccessful first deploy, disconnect
only the newly created Custom Domain; retain D1 and keep the API protected.
