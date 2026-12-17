# Getting started

## Try the panel locally

Install Node.js 24 or newer and npm. Use a fresh checkout. No cloud account, service token or personal configuration is required.

```sh
git clone https://github.com/pbuchman/url-shortener.git
cd url-shortener
npm ci
npm run dev:panel
```

Open [http://127.0.0.1:8791/](http://127.0.0.1:8791/). Use this exact origin, including the IP address. The panel checks the origin on each request.

1. Press **N**. Enter `https://example.org/guide` and the alias `field-guide`. Choose a one-hour lifetime and submit.
2. Select the new link. Check its domain and expiry. Copy the short URL or download the QR code. Both should point to `https://s.example.com/field-guide`.
3. Reveal the destination, check that it matches your input and hide it again.
4. Revoke the link. Creating another link with the same alias should now fail.

The preview simulates the owner identity and starts with an empty D1 database. It displays example short URLs without hosting their redirects. Use only synthetic data. Press **Ctrl+C** to stop the server and discard the temporary database.

### Keyboard controls

| Key | Action |
| --- | --- |
| ⌘ K or Ctrl K | Focus search |
| ↑ or ↓ | Select a link |
| Enter | Open details |
| C | Copy the short URL |
| N | Create a link |
| ? | Show the shortcut list |
| Esc | Leave search or close a dialog |

## Run the checks

Use Python 3.9+ on macOS or Linux for the skill tests. Stop the preview first. Playwright starts its own server on port 8791 and opens an isolated profile in an installed copy of Google Chrome.

```sh
npm run typecheck
npm test
npm run test:browser
npm run deploy:dry-run
python3 -B -m unittest discover -s skills/shorten/tests -p 'test_*.py'
```

The checks cover the Worker, local D1 migrations, the browser UI and the deployable bundle. See [Agent skills](agent-skills.md) for the Python client.

## Exercise a local redirect

Use this optional setup to test a device request and its public redirect against the **same local database**. The panel preview has a separate database. Plain `npm run dev` uses the example hostnames, so requests to localhost will fail the host checks.

From the repository root, create a local-only configuration. The command refuses to overwrite an existing file.

```sh
npm run build
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const config = JSON.parse(readFileSync("wrangler.example.jsonc", "utf8"));
delete config.routes;
config.vars.PUBLIC_ORIGIN = "http://127.0.0.1:8787";
config.access = { dev: { aud: config.vars.ACCESS_AUD } };
writeFileSync("wrangler.local.jsonc", JSON.stringify(config, null, 2), { flag: "wx" });
JS
npx wrangler d1 migrations apply DB --local --config wrangler.local.jsonc
npx wrangler dev --local --ip 127.0.0.1 --port 8787 --config wrangler.local.jsonc
```

This ignored file enables [simulated device authentication](https://developers.cloudflare.com/workers/configuration/cloudflare-access/). Keep the server on loopback. Never deploy this file.

In a second terminal, run the following once with a fresh alias.

```sh
base=http://127.0.0.1:8787
curl -si -H 'Content-Type: application/json' --data-binary @- "$base/api/links" <<'JSON'
{"url":"https://example.org/guide","alias":"local-guide","ttlSeconds":3600}
JSON
echo
curl -sI "$base/local-guide"
curl -si -X DELETE "$base/api/links/local-guide"
echo
curl -sI "$base/local-guide"
```

Expect **201**, **302** with the exact destination, **200**, then **410**. The local Wrangler database survives restarts, so repeating the example with the same alias returns **409** on creation. See the [API reference](api.md) for other responses.

## Next steps

Read [Architecture](architecture.md) to understand the two origins or [Deployment](deployment.md) to run your own instance.
