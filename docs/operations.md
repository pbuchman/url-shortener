# Operations

## Upgrade a release

1. Record the active Worker version, commit, D1 binding, domains, Access policies and cron schedule. Back up the private Wrangler configuration outside the checkout.
2. Review migration history before any database operation. An existing schema may have been installed manually. Keep the existing database, aliases, device tokens and policies. A UI update alone needs no migration.
3. Run the [local checks](getting-started.md#run-the-checks) on a clean checkout. Confirm that the absolute entry point and migration paths in the private configuration match it. Set `CFG` to that private file in the current shell.
4. Follow [Deploy and verify](deployment.md#6-deploy-and-verify). If adding the panel to a device-only installation, configure [owner access](deployment.md#3-protect-the-owner-panel) and its private settings **before** attaching the second domain.

## Verify a release

Use only a fresh synthetic alias and a destination such as `https://example.org/guide`. Even a test alias stays reserved. Never reveal or capture real destinations.

| Check | Expected result |
| --- | --- |
| Deployment | Intended commit and version receive all traffic. Both domains resolve over TLS. Alternate Worker URLs and preview URLs stay disabled. D1 binding and hourly trigger match the recorded settings. |
| Anonymous device API | Both `/api` and `/api/links` on the short host deny access. |
| Anonymous panel | No access to HTML, JavaScript, fonts or API data. A redirect to Access is expected. |
| Owner | Only the allowed Google identity can enter. Existing links appear. No service token grants panel access. |
| Creation | Create a synthetic alias in the panel. A second attempt returns 409. Verify that copy and QR use the short URL. Reveal and hide only the synthetic target. |
| Public route | GET and HEAD return 302 with the exact original `Location`. Check without following the redirect or sending authentication headers. |
| Devices | Each authorized device can inspect the new alias with its existing token. Edit the deadline in the panel and confirm devices see the same effective deadline. |
| Revocation | Revoke the test link. Devices see `revoked`. Public GET and HEAD return 410 without `Location`. |
| Cleanup | An expired alias stops redirecting immediately. After the next scheduled run its target is null and its name is still reserved. |

Test [Access logout](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/) last. It ends the user's sessions across applications in the Access team. Device tokens remain valid.

## Manage devices

- **Add** a unique service token, store it locally, include that named token in the device application and verify a synthetic link.
- **Rotate** before expiry. Authorize the replacement first, update the local credential store, confirm authenticated inspection, then retire the previous token.
- **Remove** the device from the policy, revoke its token and remove its local credentials. Confirm denial and verify an unaffected client.

Never print tokens, signed URLs or authorization headers. Keep them out of source, command arguments, chat and CI. The [client setup guide](agent-skills.md) covers supported credential stores.

## Troubleshooting

| Symptom | Check first |
| --- | --- |
| Device returns 401 or 403 | Correct short host, both service headers, named token policy and `ACCESS_AUD`. |
| Owner signs in but cannot load the panel | Exact origin, Google-only policy, owner email, distinct audience values, nonempty `SHARE_HOST` and absence of a Static Assets router. |
| A write fails after the panel loaded | Check session expiry and the required same-origin headers. Refresh the link before retrying a conflicting update. |
| An alias is taken despite expiry | Names stay reserved. Choose another alias. |
| The link expires sooner than requested | Inspect the [signing deadline or shared-file limits](api.md#lifetimes). |
| Unexpected 503 | Verify the D1 binding, schema and Worker version. Inspect the alias before repeating a write with an unknown outcome. |

## Privacy and recovery

Revocation blocks future redirects and clears the active target. It cannot withdraw an address someone already learned. Revoke source access separately. Avoid sensitive information in alias names. The Worker does not log request bodies, authorization headers or destinations. Platform logs and browser history have separate retention policies. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) can retain earlier data for seven days on Free and 30 days on Paid.

### Roll back a release

Set `PREVIOUS_VERSION` to the recorded working Worker version ID and `CFG` to the private configuration path for this installation.

```sh
npx wrangler rollback "${PREVIOUS_VERSION:?Missing Worker version ID}" --config "${CFG:?Missing Wrangler configuration path}"
```

Verify that the previous version serves all traffic. Recheck Access, the D1 binding, domains, TLS, disabled alternate URLs, scheduled trigger and a synthetic redirect.

A Worker rollback does not restore D1 or remove a custom domain. Preserve alias reservations and do not restore an older database as part of routine rollback. If rolling back the initial panel addition, detach only the new panel domain if necessary, keep both Access policies intact and restore the previous private configuration. Verify that existing public links and authorized devices still work.
