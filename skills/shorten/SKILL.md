---
name: shorten
description: Create, inspect, or revoke a short HTTPS link when the user asks for a shorter URL, custom alias, limited lifetime, or permanent redirect.
license: MIT
compatibility: Python 3.9+ on macOS or Linux with a configured URL Shortener device.
---

# Shorten

Use the device's configured instance, not a third-party shortening service. Send a destination only when the user has asked to shorten it. An alias is public: a recipient sees the original URL, including any query signature. Revocation prevents future redirects but cannot take back a URL already seen. Do not fetch a signed target to test it.

## Create

Run from this skill directory. Pass exactly one serialized HTTPS URL on stdin, never as a process argument. Preserve its spelling, order, escaping and fragment. Do not echo, log, or save private URLs, signatures or credentials. Prefer a direct pipe from the trusted process that produced the link. Read clipboard content only with permission for that specific URL.

```sh
# Synthetic examples only
printf '%s' 'https://example.com/report' | python3 -I -B scripts/shorten.py create --ttl-seconds 172800
printf '%s' 'https://example.com/' | python3 -I -B scripts/shorten.py create --alias=portfolio --permanent
```

- Omit the alias for a random 16-character identifier. Custom aliases are case-sensitive, 3–64 ASCII letters, digits, hyphens or underscores; `api` and `cdn-cgi` are reserved. A conflict (409) never overwrites a link. Expired and revoked aliases remain reserved.
- Omit expiry for 30 days or the detected Google Cloud Storage V4 signature deadline. Choose **one** of positive integer `--ttl-seconds`, `--expires-at` with an RFC 3339 zone, or explicit `--permanent`. A signed URL cannot outlive its signing window; this is a time check, not signature authentication.
- For a new document, use a separately installed `share` publisher with `publish --shorten` only when publication is explicitly requested. For a previously verified share use its exact `custom_time` as `--expires-at`, or `--permanent` for confirmed null. Do not assume missing metadata means permanent.

## Inspect or revoke

Use the exact case-sensitive alias on the configured host. Revoke only on explicit instruction. The `--` separator also handles aliases starting with a hyphen.

```sh
python3 -I -B scripts/shorten.py inspect -- portfolio
python3 -I -B scripts/shorten.py revoke -- portfolio
```

Exit 0 returns metadata only. For creation this includes a verified unauthenticated HEAD 302 with the exact original Location; give the user `shortUrl` and the actual UTC expiry (null means permanent). Inspect reports `active`, `expired` or `revoked`. Revocation is idempotent.

Exit 1 means `error` (see `httpStatus` if present), including a 503 from inspect or a 409 conflict. Exit 2 means `uncertain` after a write without reliable confirmation, including a 503 from create or revoke. A confirmed creation whose public redirect could not be verified instead returns `unverified` and the created alias.

Inspect a known alias before another action. If creation requested a random alias and the write is uncertain, the alias may be unknown; repeating create could reserve a second alias. The CLI does not retry the write. Never claim success on an unverified result, blindly retry a write, or republish a document. Return the original verified public share and actual shortener state if shortening failed.

## Device setup

Use Python 3.9+ on a POSIX host. Create a private directory `~/.config/shorten` (0700).
Use regular files owned by the user (0600), outside the repository. Set `config.json`
to `{"origin":"https://s.example.com"}` using the actual origin without a trailing slash.
If Python lacks system roots, add `caFile` with the absolute path to a trusted PEM bundle.

Install one trusted helper as `~/.config/shorten/credentials.py`. The client runs it
with isolated Python and the origin as its only argument. Its stdout is private JSON
with fields `origin`, `client-id`, `client-secret`. Never run it directly or log its output.

- [Keychain helper](helpers/keychain.py) uses two macOS generic-password items for service
  `shorten:s.example.com` (replace the hostname), accounts `client-id` and `client-secret`.
- [Private file helper](helpers/private_file.py) reads `access.json` in the same private
  directory (0600), with the three fields above. Provision by protected stdin.

Use a separate Cloudflare Access service token per device. Keep secrets out of arguments,
history, chat and Git. Rotate by provisioning a new token, atomically replacing local
credentials, confirming authenticated inspection and then retiring the old token.
