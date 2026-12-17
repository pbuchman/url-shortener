# Deploy on your own domains

Use this guide for a **new installation**. For an existing Worker, start with [Upgrade a release](operations.md#upgrade-a-release) to preserve existing aliases, device tokens and access policies.

You need a tested checkout, Node.js 24+, npm, an active Cloudflare zone, Workers, D1, Zero Trust, a Google account for the owner and two available hostnames. Check your plan limits first. Replace all example values with your own in a private configuration. Stop if a hostname, Worker name or route already belongs to another service.

Run commands from the repository root with Wrangler authenticated to the intended account. Keep deployment output private.

## 1. Create a dedicated database

```sh
npm ci
npm run build
npx wrangler d1 create links-example
```

Choose an unused database name. Record the ID privately. Leave read replication off. The Worker needs one binding named `DB`.

## 2. Protect the device API

1. Create a dedicated [Cloudflare Access service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) for each authorized device. A 365-day lifetime is a reasonable starting point. Store the client ID and one-time secret directly in the device's credential store. See [Agent skills](agent-skills.md) for client setup.
2. Create a self-hosted Access application for `s.example.com` with the path `api`. Protect the parent and [inherited paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/) including `/api/links`. A wildcard covering only children is insufficient. Leave public aliases outside the application.
3. Use a **Service Auth** policy with **Include → Service Token** and the individual tokens. Exclude generic token rules, user Allow policies and Bypass policies. Select a 401 response for failed authentication where available.
4. Save the application audience tag as `ACCESS_AUD`. Check for more specific applications or path overrides.

## 3. Protect the owner panel

1. Confirm the exact Google identity that should manage links. Use a suitable [Google identity provider](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/) or create a dedicated OAuth web client. Set the authorized JavaScript origin to `https://<team>.cloudflareaccess.com` and the redirect URI to that origin plus `/cdn-cgi/access/callback`. Transfer the client ID and secret directly to the provider. Review the impact on any other application that accepts all providers.
2. Create a **separate** self-hosted Access application covering **all paths** on `links.example.com`. Disable accepting all providers. Select only Google. Set a 12-hour application session and let the policy inherit that duration.
3. Use one **Allow** policy. Include the exact owner email and require the Google login method. Keep PIN, device tokens, domain-wide rules, bypasses and path overrides out of this application.
4. Record the distinct audience tag as `ADMIN_ACCESS_AUD`. Test the policy for the owner and a denied identity before attaching either hostname.

## 4. Prepare private configuration

Use [wrangler.example.jsonc](../wrangler.example.jsonc) as a template. Never commit a live configuration, service credentials or OAuth secrets.

```sh
umask 077
mkdir -p "$HOME/.config/url-shortener"
CFG="$HOME/.config/url-shortener/wrangler.jsonc"
test -e "$CFG" || cp wrangler.example.jsonc "$CFG"
```

If the private file already exists, confirm which installation owns it before editing. Paths in the configuration resolve relative to the file. Set `main` to the absolute path of `src/index.ts` in the checkout to deploy and `migrations_dir` to its absolute `migrations` directory.

| Setting | Value |
| --- | --- |
| `name` | Unique Worker name |
| `routes` | Two custom domains, as bare hostnames with `custom_domain: true` |
| `d1_databases` | Binding `DB`, the chosen database name and its actual ID |
| `vars.PUBLIC_ORIGIN` | `https://s.example.com` |
| `vars.ACCESS_AUD` | Device application audience |
| `vars.ADMIN_ORIGIN` | `https://links.example.com` |
| `vars.ADMIN_ACCESS_AUD` | Owner application audience |
| `vars.ADMIN_EMAIL` | Exact owner email allowed by the Google policy |
| `vars.SHARE_HOST` | Bare hostname where finite shared links cannot be extended, e.g. `share.example.com`. If unused, keep a nonempty reserved example hostname. |
| `triggers.crons` | `["17 * * * *"]` for hourly cleanup |

Use HTTPS origins without a trailing slash. Keep `workers_dev`, `preview_urls` and observability disabled. Omit local `access.dev` simulation and the `assets` section. See [how the panel is served](architecture.md#how-the-panel-is-served).

## 5. Initialize the new database

After checking the binding, run the migration once on the new database.

```sh
npx wrangler d1 migrations apply DB --remote --config "$CFG"
```

If the schema was applied manually, check `PRAGMA table_info(links)` and `PRAGMA index_list(links)` against [the migration](../migrations/0001_links.sql). Keep a private record of manually applied migrations. Do not mix migration methods or replay an existing baseline.

## 6. Deploy and verify

Confirm both Access applications are active. Use a clean, tested commit. Check that the private configuration points at this exact checkout.

```sh
npm run build
npx wrangler deploy --dry-run --config "$CFG"
npx wrangler deploy --config "$CFG" --message "git $(git rev-parse HEAD)"
npx wrangler deployments list --config "$CFG"
```

Review the dry run before issuing the deploy command. Match the deployed version to the commit and complete the [release checks](operations.md#verify-a-release). If a first deployment fails, keep the database and policies intact and disconnect only newly added domains as needed.
