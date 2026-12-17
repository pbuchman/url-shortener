# Use URL Shortener from an agent

The [shorten skill](../skills/shorten/SKILL.md) gives an agent three actions on your instance. It can create a link, inspect a known alias, or revoke it. The owner panel remains the place to browse all links, reveal a destination, or edit an expiry.

## Install the skill

Start with a [deployed instance](deployment.md), a dedicated Cloudflare Access service token for this device, and Python 3.9 or later on macOS or Linux. The client uses the Python standard library. The local browser preview runs with a simulated owner and cannot authorize device requests.

Copy the entire skill directory from a reviewed checkout. Choose the destination for your host.

| Host | Personal installation |
| --- | --- |
| [Codex](https://developers.openai.com/codex/skills/) | `~/.agents/skills/shorten/` |
| [Claude Code](https://code.claude.com/docs/en/skills) | `~/.claude/skills/shorten/` |

Run from the repository root. For Claude Code, change the first line to `root="$HOME/.claude/skills"`.

```sh
root="$HOME/.agents/skills"
mkdir -p "$root"
if [ ! -e "$root/shorten" ] && [ ! -L "$root/shorten" ]; then
  cp -R skills/shorten "$root/shorten"
else
  echo "Existing installation found. Review it before updating."
fi
```

Open a fresh agent session after setup. The directory uses the [Agent Skills specification](https://agentskills.io/specification). Other compatible hosts can load the same folder if they can run local Python scripts.

## Connect a device

Keep the configuration outside the checkout. For a fresh installation, create a directory owned by your user with mode 0700. Set all files inside it to 0600. Replace the example hostname with your public redirect host, without a path or trailing slash.

```text
~/.config/shorten/
├── config.json
├── credentials.py
└── access.json       only for the private file helper
```

In `config.json` set the origin.

```json
{"origin":"https://s.example.com"}
```

If your Python installation needs an explicit trust store, add `caFile` with the absolute path to a trusted CA bundle. Keep TLS verification enabled.

Choose **one** helper and install a reviewed copy as `credentials.py`. The client runs this file privately. Never invoke it manually, log its output, or put credentials in the agent conversation.

- **macOS Keychain** — copy [keychain.py](../skills/shorten/helpers/keychain.py). Use Keychain Access to create two generic password entries with service `shorten:s.example.com` (substitute your host). Use account names `client-id` and `client-secret`, with the corresponding service token values as passwords.
- **Private file** — copy [private_file.py](../skills/shorten/helpers/private_file.py). Provision `access.json` through a protected channel as a JSON object with string fields `origin`, `client-id`, and `client-secret`. The origin must match the configuration exactly. The helper requires an owner-only regular file with mode 0600.

## Verify the connection

Use a synthetic destination. The following commands create a real reservation on your instance, inspect it and then revoke it. Choose a fresh alias each time. Run the final two commands only for the alias you just created. Never revoke an existing alias after a conflict.

```sh
cd "$root/shorten"
printf '%s' 'https://example.com/guide' | python3 -I -B scripts/shorten.py create --alias=guide-demo --ttl-seconds 3600
```

On success the client checks the public redirect with a separate unauthenticated HEAD request. It compares the exact Location with the original input without following the redirect.

```sh
python3 -I -B scripts/shorten.py inspect -- guide-demo
python3 -I -B scripts/shorten.py revoke -- guide-demo
```

| Exit | Meaning | Next action |
| --- | --- | --- |
| 0 | Confirmed result | Use the returned URL, status and actual expiry. |
| 1 | Input, setup or HTTP error | Check the reported status. A 409 means the alias is reserved. |
| 2 | Write outcome uncertain or redirect unverified | Inspect a known alias or check the owner panel before retrying. |

Send real destinations via a trusted pipe into stdin. Keep them out of command arguments and shell history.

## Connect a publishing workflow

A separate publisher such as `share` can offer a single request to publish a document and shorten its URL. This repository includes the shortening client. The publisher manages storage, upload permissions and document lifetime independently.

1. With the user's permission, publish the document once. Verify the public response and compare its SHA-256 digest with the intended bytes.
2. Choose a short, descriptive alias from the content. Avoid private names and identifiers. Use a random alias when a descriptive name would disclose too much.
3. Pipe the verified URL unchanged to `shorten`. Pass the exact source deadline with `--expires-at`, or use `--permanent` only for confirmed permanent content. A missing deadline alone does not establish permanence.
4. Return the verified short URL and its actual expiry. If shortening fails, keep the already verified original URL and explain the shortening status. Do not upload again.

A recipient can see the full destination, including signed parameters. Revoking a redirect cannot retract a URL someone already has.
