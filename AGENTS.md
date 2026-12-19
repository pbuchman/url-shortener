# Working on URL Shortener

Codex: On the first request of a new chat, use `set_thread_title` to set a concise Polish title.
Format: `[URL Shortener] Kontekst • Temat` (max 65 characters). Preserve manually assigned titles.

## Start here

1. Read [README](README.md) for user expectations, then the [code map](docs/README.md) and [architecture](docs/architecture.md). Check the current branch and working tree. Preserve unrelated edits.
2. Run `npm ci` with Node.js 24+. Run `npm run dev:panel` for the owner preview at `http://127.0.0.1:8791/`. It simulates sign-in, binds to loopback and uses disposable D1. Work with example domains only.
3. Choose the smallest change and write the relevant test first. Follow [Contributing](CONTRIBUTING.md) for the full check sequence. No live credentials are needed.

## Find the right boundary

- `src/index.ts` routes redirects and the device API and runs cleanup. Check `src/panel.ts` for owner authorization, search, disclosure and expiry edits. Keep the [API guide](docs/api.md) synchronized with contracts.
- `src/links.ts`, `src/expiry.ts` and `migrations/` define persistence and lifetimes. Test changes with the actual migration in local D1.
- `web/` contains the English UI. Change sources, never generated `dist/`. The npm scripts rebuild assets before use. Run `npm run build` first if invoking Wrangler directly. Keep authenticated asset delivery through the Worker.
- `skills/shorten/` is the distributable device client. Follow its [contract](skills/shorten/SKILL.md) and use mocked HTTP and fictional credentials in tests. Do not invoke installed credentials helpers or a real publisher during development.

## Invariants

- Opening an alias is public. Device and owner Access audiences are independent. Require the exact owner identity, origin and request headers where applicable. Deny missing or ambiguous authorization.
- Preserve the exact serialized destination, including signed query order. Never fetch a target, put it in logs or return it in metadata. Only an active redirect and an explicit authorized reveal may disclose it.
- Check expiry on every redirect. Do not extend beyond source limits, replace destinations, reactivate links or recycle aliases. Revocation clears the target. Cleanup retains reservations.
- Keep secrets out of Git, logs, screenshots and command arguments. Use the example config locally. Never deploy a simulated identity.

## Finish

Stop the preview before Chrome tests. Run typecheck, Worker tests, the Chrome suite, Wrangler dry run and Python tests as documented in [Contributing](CONTRIBUTING.md). Use English for changes. Refresh affected guides and synthetic screenshots. Report checks, skipped checks and residual risks.

Deployments, remote data changes and migrations require explicit authorization. For authorized releases consult [deployment](docs/deployment.md) and [operations](docs/operations.md). Verify the target and current version before touching shared infrastructure. Do not reapply a manual baseline or restore D1 during a code rollback.
