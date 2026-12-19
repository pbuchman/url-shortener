# Architecture

One TypeScript Worker handles public redirects, device requests and an owner panel. The same D1 table backs all three paths. A link created by an agent is immediately available to the owner.

## Request boundaries

| Caller | Route | What the Worker checks |
| --- | --- | --- |
| Recipient | `s.example.com/{alias}` | Valid alias, allowed method and current link state |
| Device | `s.example.com/api` and descendants | Audience of the device Access application after Cloudflare checks its named service token |
| Owner | All of `links.example.com` | Exact origin, distinct panel audience, verified owner email and same-origin checks for non-GET requests |

The [entry point](../src/index.ts) routes the public host by host and port. Other hosts enter the [panel authorization check](../src/panel.ts), which requires an exact match to the configured admin origin, including scheme. The Google-only Access policy controls the sign-in method. The Worker also rejects an explicit provider identity that contradicts this policy.

The owner can list links, change deadlines and reveal active destinations. Devices can create, inspect and revoke individual links. Neither interface can retarget an existing alias. See [API permissions and examples](api.md).

## Following a link

```mermaid
sequenceDiagram
    participant Browser
    participant Worker
    participant D1
    participant Destination
    Browser->>Worker: GET /field-guide
    Worker->>D1: Read alias from primary
    D1-->>Worker: Reservation or no row
    alt Active
        Worker-->>Browser: 302 with exact Location
        Browser->>Destination: Follow redirect
    else Expired or revoked
        Worker-->>Browser: 410 Gone
    else Unknown
        Worker-->>Browser: 404 Not Found
    end
```

The browser contacts the destination. The Worker never fetches it. Responses use `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. A recipient still learns the entire destination, including any signed query. An alias cannot replace access control at the source.

## Why reservations outlive destinations

The [initial migration](../migrations/0001_links.sql) creates one row per alias. The primary key prevents two callers from taking the same name. The row contains the exact URL while available and Unix timestamps for creation, optional expiry and optional revocation.

- **Creation** uses a conditional insert. A collision never overwrites an earlier link.
- **Expiry** takes effect on every read. A scheduled job clears expired URLs at minute 17 of each UTC hour in the example configuration. A partial index covers pending cleanup.
- **Revocation** clears the target immediately and preserves the first revocation time.
- **Editing** compares the previous expiry and checks the active state again during the database write. A stale browser cannot revive a revoked or expired link.

Retaining the alias prevents an old QR code or bookmark from sending readers to a new destination. [Expiry rules](api.md#lifetimes) also protect time-limited files.

## How the panel is served

[The build script](../scripts/build.mjs) bundles the browser code and embeds the UI, Manrope fonts and license notices in the generated `dist/assets.ts` module. The Worker checks Access before serving any asset. The authenticated `/licenses.txt` route includes notices for Manrope, Lucide and the QR generator.

Keep the generated module out of Git. Avoid adding Workers Static Assets to this setup because [its router does not forward the Access context](https://developers.cloudflare.com/workers/configuration/cloudflare-access/).

The browser generates QR codes locally from short URLs. List responses contain only the active destination hostname. Full addresses require an explicit reveal request. The panel clears the address on selection changes, loss of access, expiry or leaving the view. When the browser clock reaches a deadline, the panel hides the destination and active controls while it checks the server. If the server still reports the same deadline as active, the panel waits 30 seconds between automatic checks for that deadline. The local view does not change the stored link or determine whether the public redirect still works.
