# <img src="web/favicon.svg" width="34" height="34" alt=""> URL Shortener

[![CI](https://github.com/pbuchman/url-shortener/actions/workflows/ci.yml/badge.svg)](https://github.com/pbuchman/url-shortener/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Give a long URL a memorable name on your own domain. Choose when it stops working, share it as a link or QR code, and manage it from a browser or an AI agent.

**[Try it locally](#try-it-locally)** · [Install the agent skill](docs/agent-skills.md) · [Deploy your own instance](docs/deployment.md) · [Documentation](docs/README.md)

![Links dashboard with a searchable list, the selected annual report, its expiry date and a downloadable QR code](docs/images/dashboard.png)

*The screenshots use fictional links from a local instance.*

## From a long URL to a short-lived link

Imagine sending a product announcement to a conference audience. Give it a name like `s.example.com/product-launch` and put its QR code on the last slide. If the event moves, change the deadline in the panel **before the link expires**, subject to its [lifetime limits](docs/api.md#update-expiry). The printed code stays the same.

| Choose a name and a lifetime | Adjust the deadline later |
| --- | --- |
| ![New link form with a product-launch alias and a 30-day lifetime](docs/images/create-link.png) | ![Change expiry dialog with a custom date and time](docs/images/expiration.png) |

<img src="docs/images/mobile.png" width="216" align="right" alt="Mobile details for the annual report with QR code and link controls">

### Manage links from your desk or phone

- **Find a link** by alias or destination domain. Filter for links expiring in the next 24 hours.
- **Copy** the short URL or **download** its QR code. The panel hides the full destination until you ask to see it.
- **Revoke a link** from its details when you need to stop sharing it.

On a keyboard, press **⌘ K** or **Ctrl K** to search. Move with **↑** and **↓**, open details with **Enter**, copy with **C**, or create a link with **N**. Press **?** for the full list.

<br clear="right">

## Built for humans and AI agents

The included [shorten skill](skills/shorten/SKILL.md) works with the same links you see in the panel. Give each device its own credentials so you can remove one device without interrupting the others.

> Create a link named product-launch for https://docs.example.org/releases/spring and let it expire in 48 hours.

The skill creates the alias, checks that the public link redirects to the exact URL you supplied, and returns the short link and its actual expiry. Later, ask the agent to check its status or revoke it.

A publishing workflow such as `share` can also pick a name from a document's contents and pass the verified URL and deadline to the skill. If shortening fails, the original publication is still available. [Set up Codex or Claude Code and connect a publisher →](docs/agent-skills.md)

## How it works

One Cloudflare Worker serves two domains backed by one D1 database. Anyone can open a short link. Only the owner and explicitly authorized devices can manage links.

```mermaid
flowchart LR
    Owner[Owner] -->|Google sign-in| Panel["Owner panel<br/>links.example.com"]
    Agent[AI agent] --> Skill[shorten skill]
    Skill -->|Device token| API["Device API<br/>s.example.com/api"]
    Panel --> Worker[Cloudflare Worker]
    API --> Worker
    Reader[Recipient] -->|Short URL| Worker
    Worker <--> DB[(D1)]
    Worker -->|302 redirect| Reader
    Reader -->|Opens directly| Destination[Destination]
```

Cloudflare Access keeps browser sign-in separate from device authentication. The recipient's browser follows the redirect directly. The Worker never downloads the destination. [Explore the architecture](docs/architecture.md).

### What happens when a link expires?

```mermaid
stateDiagram-v2
    [*] --> Active: Create
    Active --> Active: Change expiry
    Active --> Expired: Deadline reached
    Active --> Revoked: Revoke
    Expired --> Expired: Hourly cleanup clears destination
    note right of Revoked
        Destination cleared immediately
    end note
```

Expiry stops redirects at the deadline. The service checks the deadline on every visit and clears the stored destination during hourly cleanup. Revocation stops redirects and clears the stored destination immediately. Expired and revoked links return **410 Gone**. Their aliases stay reserved, even if they were created by mistake. Keep the reservations when moving the service so old QR codes never point somewhere new. [See how revocation is tested](tests/links.test.ts#L68-L76).

Ordinary links default to 30 days. A signed Google Cloud Storage URL cannot outlive its signing window.

### Privacy by design

The app has no click analytics or third-party tracking. **Anyone with a working short link can see the full destination**, including any signature. Revocation stops future redirects. To withdraw access to a file someone has already opened, change its permissions at the source.

## Try it locally

With Node.js 24+ and npm installed, run these commands from the repository root.

```sh
npm ci
npm run dev:panel
```

Open [the local panel](http://127.0.0.1:8791/), select **New link**, and try `https://example.com/guide`. This preview simulates owner sign-in and discards its temporary database when you stop it. It does not publish working links on the internet.

[Getting started](docs/getting-started.md) · [HTTP API](docs/api.md) · [Operations](docs/operations.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

[MIT](LICENSE) © 2026 Piotr Buchman. Bundled fonts, icons and QR code generation retain their own licenses, available at `/licenses.txt` on the signed-in panel.
