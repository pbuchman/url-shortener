# URL Shortener documentation

Start with the [local panel](getting-started.md). You can create a link, inspect its QR code and revoke it without a Cloudflare account. The preview uses a temporary database and synthetic destinations.

| I want to… | Read |
| --- | --- |
| Make my first link or run the tests | [Getting started](getting-started.md) |
| Understand which requests can read or change a link | [Architecture](architecture.md) |
| Create links from an AI agent | [Agent skills](agent-skills.md) |
| Build my own client | [HTTP API](api.md) |
| Set up my own domains, authentication and storage | [Deployment](deployment.md) |
| Upgrade an installation, rotate a token or recover a release | [Operations](operations.md) |

## Where to start in the code

| Area | Entry points |
| --- | --- |
| Host routing, device requests and scheduled cleanup | [Worker](../src/index.ts) |
| Owner identity, search, updates and disclosure | [Panel API](../src/panel.ts) and [browser contract](../src/contract.ts) |
| Input validation, expiry and persistence | [HTTP helpers](../src/http.ts), [expiry rules](../src/expiry.ts), [D1 queries](../src/links.ts) |
| Browser UI | [Markup](../web/index.html), [events and state](../web/app.ts), [rendering](../web/view.ts) |
| Device integration | [Shorten skill](../skills/shorten/SKILL.md) |
| Regression tests | [Worker tests](../tests/), [Chrome scenarios](../browser/panel.spec.ts) |

See [Contributing](../CONTRIBUTING.md) for the change process, [AGENTS.md](../AGENTS.md) for coding agent instructions and [Security](../SECURITY.md) for reporting concerns.
