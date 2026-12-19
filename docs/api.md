# HTTP API

Use the short host for public redirects and device requests. Browser management lives on a separate origin. The examples below use reserved domains. For a runnable local example, see [Getting started](getting-started.md#exercise-a-local-redirect).

## Public redirects

`GET` and `HEAD` on `https://s.example.com/{alias}` require no credentials. Aliases are case-sensitive. An active link returns **302** with the exact original destination in `Location`. Both methods return **404** for an unknown alias or **410** for an expired or revoked alias. Neither failure includes a destination.

## Device API

Use HTTPS and send `CF-Access-Client-Id` and `CF-Access-Client-Secret` on **each** device API request. Load these from a trusted credential store. Keep private URLs out of arguments and logs. The [shorten skill](agent-skills.md) reads a destination from standard input.

Disable automatic redirect following on administrative requests. Never send device credentials to a public redirect or its destination.

| Method and path on `s.example.com` | Success |
| --- | --- |
| `POST /api/links` | **201** with metadata for a new reservation |
| `GET /api/links/{alias}` | **200** with metadata, including inactive records |
| `DELETE /api/links/{alias}` | **200** with revoked metadata. Repeating the request preserves the first revocation time. |

### Create a link

Send a UTF-8 JSON object of at most 32 KiB. Only the fields documented here are accepted. Authentication headers are omitted from this illustration.

```http
POST /api/links HTTP/1.1
Host: s.example.com
Content-Type: application/json

{"url":"https://example.org/guide","alias":"field-guide","ttlSeconds":604800}
```

- **url** is required. Supply a serialized absolute HTTPS URL with non-ASCII characters escaped. Embedded credentials and the shortener's own public hostname are rejected. Preserve the exact encoding and parameter order of signed URLs.
- **alias** is optional. Custom names use 3–64 ASCII letters, digits, hyphens or underscores. `api` and `cdn-cgi` are reserved in any case. Omit the field for a 16-character base64url alias generated from 96 random bits. The Worker tries up to five random names.
- Choose at most one [lifetime](#lifetimes). The response contains the effective deadline.

```json
{
  "alias": "field-guide",
  "shortUrl": "https://s.example.com/field-guide",
  "status": "active",
  "createdAt": "2030-01-01T00:00:00Z",
  "expiresAt": "2030-01-08T00:00:00Z",
  "revokedAt": null
}
```

Status is `active`, `expired` or `revoked`. Devices cannot list records, retrieve a stored destination through the API, edit expiry or replace a target.

### Lifetimes

| Field | Meaning |
| --- | --- |
| Omitted on creation | 30 days for ordinary URLs, signing deadline for recognized Google Cloud Storage V4 URLs |
| `ttlSeconds` | Positive integer seconds from the request |
| `expiresAt` | Future RFC 3339 timestamp with seconds and explicit UTC offset or `Z` |
| `permanent` | Only `true` is valid. An uncapped permanent link returns `expiresAt: null`. |

Timestamps are stored in whole Unix seconds. Fractional seconds are truncated. Metadata uses UTC.

For [Google Cloud Storage V4 signed URLs](https://docs.cloud.google.com/storage/docs/access-control/signed-urls), the Worker caps even permanent requests at `X-Goog-Date + X-Goog-Expires`. It reads field names case-insensitively and checks a hex signature marker, date and lifetime. Duplicate recognized signing parameters, incomplete timing or signature data, invalid dates and expired windows fail validation. This is a time-window check. The Worker neither verifies the signature cryptographically nor fetches the object.

## Owner panel API

The browser uses the Google-authenticated Access session on `https://links.example.com`. Device tokens cannot authorize this interface. Non-GET requests also require a matching `Origin` and `X-Links-Admin: 1`. There is no public cross-origin API.

The same three methods as the device API return metadata extended with `targetHost`, `canExtend` and `maxExpiresAt`. An inactive record has a null host, false extension flag and null maximum. Only explicit reveal returns the full destination.

| Additional method and path | Behavior |
| --- | --- |
| `GET /api/links` | **200** with `links` and `nextOffset` |
| `PATCH /api/links/{alias}` | **200** with updated panel metadata |
| `POST /api/links/{alias}/reveal` | **200** with `{"url":"https://example.org/guide"}` for an active link. **410** for an inactive record. |

### Search and pagination

```http
GET /api/links?q=guide&filter=active&sort=expiry&offset=0 HTTP/1.1
Host: links.example.com
```

- `q` matches alias or active hostname case-insensitively, up to 255 characters. Paths, queries and fragments are excluded.
- `filter` accepts `all` (default), `active`, `expiring` (active with at most 24 hours left), `expired` and `revoked`.
- `sort` accepts `newest` (default), `expiry` (earliest first, permanent last) and `alias`.
- Start at offset 0. Keep the same query, filter and sort, and pass the returned `nextOffset` as `offset` until it is null. A page contains up to 50 matches. The offset counts scanned rows, so adding 50 yourself can repeat matches.

### Update expiry

Fetch the active link first. Copy its current `expiresAt` into `previousExpiresAt`, including null for a permanent link, and send exactly one lifetime option. Replace the illustrative timestamp below with the value you just read.

```json
{"previousExpiresAt":"2030-01-08T00:00:00Z","ttlSeconds":3600}
```

Only active reservations can change. A finite link on the configured `SHARE_HOST` can only be shortened. Signed URL limits still apply. Updating a reservation never changes the source file's permissions.

## Handling failures

| Result | Next step |
| --- | --- |
| Access login redirect, 401 or 403 | Check the host, identity, audience and policy. A login redirect is not a successful write. |
| 400 | Check JSON size and fields, destination syntax, alias and lifetime. |
| 404 | Check the path and exact alias spelling. |
| 405 | Use a supported method. |
| 409 | Choose a different alias on creation. On update, reload the current record before editing again. |
| 410 | The reservation is inactive. It cannot be reused. |
| 503 or interrupted write | A write may have succeeded. Inspect a known alias before retrying; repeating a create with no known alias can reserve a second alias. If an inspect reports 503, the read failed. |

Clients should handle empty error bodies. Treat revealed addresses and public `Location` headers as sensitive.
