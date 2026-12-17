# URL shortener

One TypeScript Worker, one D1 database and two **separate** Cloudflare Access
applications. Anyone with a short link can open it. Named devices use the
existing machine API on the public host. One owner uses the browser panel
on a separate hostname. The Worker never fetches a destination or logs
request bodies, authorization headers or targets. There are no in-app
accounts, third-party browser requests or analytics.

## Local development

Use Node.js 24+ and npm. No Cloudflare account or production configuration
is needed for CI or local tests. Run these from the checkout:

```sh
npm ci
npm run typecheck
npm test
npm run test:browser  # installed Google Chrome, disposable test profile
npm run deploy:dry-run
npx wrangler d1 migrations apply DB --local --config wrangler.example.jsonc
npm run dev
```

Vitest exercises the migration and handlers against local D1. For a signed-in
panel with an **empty temporary database**, run `npm run dev:panel` and open
`http://127.0.0.1:8791/`. The server binds to loopback, uses the [Wrangler
Access simulation](https://developers.cloudflare.com/workers/configuration/cloudflare-access/),
and discards this local database at exit. Only use synthetic targets. Stop it
before running the Chrome suite. Tests include desktop, narrow and mobile
views, keyboard input, session loss, QR decoding and conflicts. The local
public host and machine API are not authorized by the panel simulation.

For public redirects in `npm run dev`, copy the example to the ignored
`wrangler.local.jsonc`, set `PUBLIC_ORIGIN` to `http://127.0.0.1:8787` and
run `npx wrangler dev --local --ip 127.0.0.1 --config wrangler.local.jsonc`.
For authenticated machine calls only, add a root-level
`"access": {"dev": {"aud": "example-app-audience"}}` to this local copy.
Never publish simulated identity or test configurations.

`npm run build` compiles the browser TypeScript and generates ignored
`dist/assets.ts` from local HTML, CSS, JS and Manrope font files. Always build
after a clean checkout or UI change, including before a direct Wrangler
command. The npm scripts do this automatically. The Worker serves files
**after** checking Access. Do not configure Workers Static Assets: its router
does not forward `ctx.access`. Licenses for Manrope, Lucide and the QR
generator are served at the authenticated panel path `/licenses.txt`.

## Deploy on your own domain

Check that the Workers, D1 and Zero Trust free allowances fit your usage.
Do not enable billing to complete setup. Use an account with an active
Cloudflare zone and two vacant hostnames, for example `s.example.com` and `links.example.com`.
On an existing installation **keep** the database, tokens, machine policy,
short origin and schedule. Skip steps 1–3 and 5; record the current version
and securely back up the private configuration before making changes.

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
4. Set up the **panel policy** below before attaching the panel hostname.
   Save a private configuration outside the checkout. The paths in this
   copy must resolve relative to the **configuration**, not the terminal.

   ```sh
   umask 077
   mkdir -p "$HOME/.config/url-shortener"
   CFG="$HOME/.config/url-shortener/wrangler.jsonc"
   test -e "$CFG" || cp wrangler.example.jsonc "$CFG"
   ```

   Edit the copy. Set `main` and `migrations_dir` to the absolute checkout
   paths of `src/index.ts` and `migrations`. Replace the Worker name, D1 name
   and ID, both custom domain patterns (hostnames without schemes),
   `PUBLIC_ORIGIN` (HTTPS, no trailing slash) and `ACCESS_AUD`.
   Set the four panel variables described below. Keep `DB` as the binding.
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
   npm ci
   npm run build
   npx wrangler deploy --dry-run --config "$CFG"
   npx wrangler deploy --config "$CFG" --message "git $(git rev-parse HEAD)"
   npx wrangler deployments list --config "$CFG"
   ```

   Match the deployed version to the commit. Check DNS, TLS, Custom Domain,
   disabled alternate URLs and the hourly UTC cron. Confirm unauthenticated
   requests to both `/api` and `/api/links` are denied. On a synthetic target
   check a 201, a public 302 with exact Location, a 409 conflict, then a 410
   after revocation. Verify each existing device with its original client
   and a synthetic alias. Do not rotate or add tokens for an upgrade.
   Do not follow administrative
   redirects or forward authentication headers to a destination.

## Owner panel: configure before attaching the domain

1. Confirm the exact address of the personal Google account and the
   Cloudflare account owner. Use an existing suitable [Google provider](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/)
   or a dedicated free OAuth web client in an isolated project. Its origin
   is the Zero Trust team domain, and the callback is that origin plus
   `/cdn-cgi/access/callback`. Transfer the client ID and secret directly
   to the identity provider, **never** to the Worker or repository.
   Check the impact on applications accepting all providers first.
2. In Zero Trust > Access controls > Applications, add a self-hosted app
   on **all paths** of `links.example.com`, with a 12-hour application
   session. Turn off accepting all providers, select only Google, and use
   one dedicated Allow policy: Include the exact owner email and Require
   the Google login method. Inherit 12 hours or explicitly use 12 hours.
   Do not add PIN, service tokens, bypasses, domain-wide rules, path
   overrides or the machine policy. Test a non-owner denial.
3. In the private configuration set `ADMIN_ORIGIN` to
   `https://links.example.com`, `ADMIN_ACCESS_AUD` to the new application's
   distinct audience, `ADMIN_EMAIL` to the exact owner address, and
   `SHARE_HOST` to the limited-file host (e.g. `share.example.com`).
   Verify these privately. Ensure no `access.dev` or `assets` section remains.
   Authorize and test the policy **before** deploying the second custom domain.
4. Verify a fresh anonymous browser cannot get HTML, assets or API data.
   Log in via Google and confirm existing reservations appear. Only on a
   new synthetic record: create, copy, check exact 302 without following,
   reveal and hide, edit its deadline, revoke and check 410. Verify both
   original device clients. Test the logout button last: [Access logout](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)
   ends user sessions across the team, not just this application. It does
   not revoke device credentials. Confirm the Worker version annotation
   matches the tested commit and only the intended custom domains are live.

### Using the panel

Open the separate panel hostname. Search aliases and active hostnames with
⌘/Ctrl K, move with arrows, Enter for details, C to copy the short URL,
N to create and ? for help. Esc closes dialogs. QR and clipboard always
refer to the short URL. An active destination is available only through
a separate deliberate reveal; hide it before sharing your screen. The panel
clears it on selection changes, loss of access, expiry or leaving the view.
There is no target replacement, resurrection or recycling of aliases.

The browser API is **not** authorized by device tokens. It uses a verified
Access context. Every non-GET also requires an exact same-origin `Origin`
and `X-Links-Admin: 1`. There is no public CORS. Primary-read endpoints:

- `GET /api/links`: `q` matches alias or active hostname, `filter` accepts
  `all|active|expiring|expired|revoked` (expiring means the next 24 hours),
  `sort` accepts `newest|expiry|alias`. Page size 50. Pass the returned
  `nextOffset` as `offset` until null. Search normalizes hostnames inside
  the Worker to avoid matching paths or signatures; no new schema is needed.
- `GET /api/links/{alias}`: status, short URL, timestamps, `targetHost`
  (active only), `canExtend` and `maxExpiresAt`. Creation and revocation
  use the same paths and input as devices and return only panel metadata.
- `POST /api/links/{alias}/reveal`: rereads the record, then returns only
  the exact stored URL for an active alias; 410 for an inactive one.
- `PATCH /api/links/{alias}`: send `previousExpiresAt` (including null)
  and exactly one of the lifetime options below. Updates require an
  active reservation and compare the prior deadline atomically. A conflict
  returns 409. Finite shared-file links can only be shortened. Signed URL
  expiry is capped by the signing window. Link lifetime never changes
  source permissions.

## Device API on the public host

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
For a panel-only rollback, detach only the new **panel** domain if needed,
leave both Access policies intact, restore the previous private configuration
and verify the old version serves 100% of traffic. Check that the public host,
machine API, original D1, disabled preview URLs and hourly trigger are intact.
A code rollback alone does not remove a Custom Domain.
