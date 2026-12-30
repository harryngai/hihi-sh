---
name: access-control.md
description: "hihi-cfworker: Access control for Worker pages."
version: "1.0.0"
updated: "2026.12.30"
---

# Access control for Worker pages

Read this reference when the task includes passkeys, hidden administration, secret links, authenticated pages, or accounts owning private records.
Apply only the modes the user needs; ordinary public Workers keep the starter's simpler routing.
Example hosts use `example.test`; supply the project's actual hosts and RP IDs.
Numeric values below are example policies to adapt to the requested app.

## Choose the access contract

| Mode | Behavior | What grants access |
|---|---|---|
| Public | Listed pages at `<name>.example.test/` or the apex path | No credential |
| Private / unlisted | Random path on `p.example.test`, excluded from public listings, with expiry | Possession of the link; no identity check |
| Locked | Page-specific Passcode or Passkey mode; no configured method means no access | A current page unlock session |
| Admin | `a.example.test/<ADMIN_PATH>` with passkey sign-in | An admin session; knowing the path only reveals the entrance |
| Personal account | A page gate plus separate account passkeys and an account-owned record store | Page unlock plus the authenticated account's ownership |

Use “anyone with the link” for unlisted pages; neither `noindex` nor a random URL provides authenticated access or encryption of saved copies.
A shared page gate does not identify which person's records may be read or changed.

## Route before serving assets

Cloudflare normally serves a matching static asset before invoking the Worker.
For this design, configure the asset binding so authorization and host restrictions run for every request, including direct folder URLs:

```jsonc
"assets": {
  "directory": "./public",
  "binding": "ASSETS",
  "run_worker_first": true
}
```

Replace the starter's final unrestricted `env.ASSETS.fetch(request)` with explicit routes and an ordinary 404 for everything else.
Keep these decisions in the router, with credential and policy operations in separate modules:

1. Validate the request host against configured hosts or a strictly validated page-subdomain rule.
2. Route APIs only on their permitted hosts, with authorization inside each protected handler.
3. Reserve `a.example.test` for the secret admin entrance and its API; never serve uploaded HTML there.
4. Reserve `p.example.test` for eligible secret-link paths; never fall through to public or locked pages there.
5. Resolve public and locked names through the access policy, with the locked copy winning a name collision.
6. Serve only explicitly allowed shared assets, then return the same normal 404 for other paths.

If a dedicated app origin holds account sessions or records, prevent other uploaded pages from executing anywhere on that origin.
Different URL paths share cookies, storage and script authority; separate origins provide the boundary, and sibling subdomains still count as the same site for SameSite cookies.
Private links sharing `p.example.test` also share an origin, so that layout assumes those pages can trust each other's scripts.

Asset lookup may internally fetch `/locked/<name>` or `/private/<name>`, but those paths and their `.html`, `.htm`, trailing-slash and normalized aliases must not be publicly reachable.
Only expected success responses should count as a found asset; do not forward asset redirects that expose an internal path.
Check `GET` and `HEAD`, redirect `Location` headers, conditional responses and the actual assets binding, rather than relying only on a mocked fetcher.
Return no protected bytes or metadata before authorization, including in 304 responses.

## Hidden administration and bootstrap

Keep `ADMIN_PATH` and the signing key in Worker runtime secrets, declared in `Env`, rather than in public JS, build variables or checked-in configuration.
For example, normalize surrounding whitespace and slashes, require a cryptographically generated path of 16–128 letters, digits, `_` or `-`, and a signing key of at least 32 random characters.
Missing or invalid configuration disables the entrance and returns the same 404 as an unknown route; configuration diagnostics name the problem without printing values.
Reserve the exact admin host and path, including any deliberate trailing-slash variant; `/admin`, the apex and other hosts must not reveal it.
Keep secret URLs out of public navigation, analytics, error messages and outbound referrers.

The first admin passkey may be enrolled only while no admin credential exists; adding another afterwards requires an admin session.
For new work, bind bootstrap to an explicit owner-controlled setup capability and atomically claim the first administrator in a consistent store.
Recheck eligibility when completing enrollment, not only when returning options, and test competing first registrations.
If secret-path possession is deliberately the bootstrap capability, document that the first holder can claim administration and that resetting credentials reopens that claim.
Provide backup-key enrollment and an owner-controlled recovery procedure; never expose unauthenticated recovery through the public page gate.

For admin mutations, require the exact configured `Origin`, the intended method and media type, a valid admin session, and bounded input.
Origin and content-type checks reject unwanted browser requests; they do not authenticate a caller.
Enforce the bytes actually read, including chunked bodies; a `Content-Length` header alone is insufficient.
Rate-limit ceremony endpoints and passcode guesses independently by purpose and target, with bounded challenge storage as a separate limit.

## Keep passkey identities and ceremonies separate

| Credential purpose | Example RP ID | Ceremony origins and credential selection |
|---|---|---|
| Admin | `example.test` | Exact `https://a.example.test`; allow only admin credential IDs |
| Locked page | `example.test` | Enrollment on the admin origin; assertions on the exact allowed origins for that page; allow only that page's IDs |
| Personal account | `app.example.test` | Exact `https://app.example.test`; discoverable login resolves the account from its stored credential |

RP scope permits a credential ceremony; it does not grant an application role.
Verify both the exact allowed origin and the credential's server-side role or page/account association, even when roles share a parent-domain RP ID.
Never accept a page credential as an admin credential or reuse the admin user handle for page enrollment.
Give each enrolled page key a random user handle to avoid replacing the admin or another page credential in a provider.
For personal accounts, keep one stable random account ID and user handle across all of that account's keys; a credential ID is a replaceable authenticator, not a workspace ID.
Public page-unlock endpoints may request assertions but cannot enroll credentials; page enrollment stays behind admin authentication.

Prefer an existing maintained WebAuthn verifier compatible with Workers when available.
A minimal verifier supporting none attestation, ES256/RS256, resident credentials and required user verification is not a general WebAuthn library or evidence of full conformance.
When adapting a verifier, preserve these checks:

- Validate credential structure, IDs, encodings, supported algorithms and imported public keys.
- Match ceremony type, challenge, exact origin and RP ID hash; reject disallowed cross-origin ceremonies.
- Require user presence and user verification on registration and authentication.
- Verify assertions over authenticator data and the hash of the original client-data bytes.
- Resolve credentials only within the intended role, page or account, and verify the returned user handle against that association.
- Handle signature counters according to the chosen policy; one policy accepts zero/zero and rejects a non-increasing counter when either is nonzero.

Counter anomalies are a risk signal, not proof of cloning; document the policy for the authenticators the app supports.
Generate unpredictable server challenges with short expiry, for example five minutes.
Bind the stored ceremony to its purpose, expected origin, target, current policy/account version and initiating session or signed browser cookie.
Consume it atomically once before asynchronous verification, and require a new challenge after failure.
A signed cookie proves integrity and expiry; clearing it in the browser does not prevent a captured challenge from being submitted again.
Bound pending challenges, remove expired entries, and reject excess requests without evicting live legitimate ceremonies.
After awaited cryptographic work, re-read current policy, key membership and counters before committing a result or issuing access.

In the browser, convert base64url IDs, challenges and user handles to and from binary at the WebAuthn boundary, without altering the signed client-data bytes.
Start the ceremony from an explicit user action, report unsupported browsers and cancellation, and re-enable retry controls after failure.
Use an origin valid for the configured RP ID; test domains and virtual authenticators must be configured coherently rather than disabling verification for local development.

## Authoritative state and revocation

One SQLite Durable Object per locked page can own its mode, passcode verifier, keys, policy version and single-use challenges.
For personal accounts, use a separate registry for credentials, sessions and ceremonies, with record stores keyed by stable account ID.
KV can hold settings where propagation delay is acceptable; its eventual consistency is not suitable for atomic bootstrap, challenge consumption or immediate revocation.
Choose a consistent transactional authority for those operations, and read that authority when authorizing rather than a stale KV replica.
With Durable Objects, declare the binding, export the class, and add an additive SQLite-class migration in Wrangler configuration; do not invent a KV-style namespace ID or overwrite prior migration tags.

For the page-gate mode, preserve these transitions:

| Operation | Required behavior |
|---|---|
| No configured method | Deny HTML and its protected APIs |
| Add a named key | Require admin enrollment; preserve the active mode |
| Enable Passkey mode | Require at least one key; remove the active passcode verifier |
| Return to Passcode mode | Set a new passcode explicitly; never restore the old one implicitly |
| Change mode, set passcode, revoke a key, or disable access | Rotate the policy version and invalidate outstanding ceremonies and existing page sessions |
| Revoke the final active page key | Refuse until another exists or another method has been configured |
| Disable or migrate a policy | Retain a tombstone or migration marker so stale legacy credentials cannot reappear |

Keep passcodes out of URLs and plaintext storage.
A shared-page passcode scheme can use a per-page random salt and a purpose-labelled HMAC under the runtime signing key, plus online rate limits; signing-key rotation then invalidates those verifiers as well as signed cookies.
Evaluate a reviewed password-hashing scheme for the app's threat model instead of treating this small shared-page passcode scheme as general account-password storage.
Import legacy hashes at most once, rechecking state after I/O; subsequent changes go through the new authority.
Never roll back to a legacy authorization path without an explicit migration plan.

## Sessions and protected responses

Use host-only `__Host-` cookies with `Secure; HttpOnly; Path=/` and no `Domain` attribute.
One policy uses seven-day sessions, Strict for admin and account sessions and Lax for page unlocks; choose lifetime and navigation behavior to fit the requested app.
Purpose-label signed tokens and bind page tokens to host, page and policy version; a valid signature alone is insufficient after policy changes.
For individually revocable account sessions, store only digests of opaque random tokens and check the account's current version on each request.
Authorize protected HTML, APIs, originals, downloads and exports through the same live policy, and resolve record ownership server-side from the account session.
An expected account ID sent by a tab can reject stale writes after an account switch; it cannot grant ownership.
Key removal, sign-out and account deletion have different effects; define which sessions end and whether any data is removed.
If removing the last account key means deleting records, require explicit account-specific confirmation and a durable cleanup path rather than copying the page gate's final-key refusal.

For authenticated content, unlock/admin pages and sensitive API responses, send `Cache-Control: private, no-store` and an appropriate restrictive CSP.
Use `frame-ancestors 'none'` for sensitive entry screens, with only the script, connection and form destinations their flows need.
Set `X-Robots-Tag: noindex, nofollow` and prevent secret URLs from leaking to other origins, for example with `Referrer-Policy: same-origin`; validate exact origins for mutations.
Return generic public errors and log only redacted diagnostics.
Public listings must contain only explicitly public pages; exclude hidden names and titles from manifests, icons, link previews and other unauthenticated metadata endpoints too.
Do not let a service worker or offline cache retain protected HTML or records; any app-specific installation shell must expose only safe metadata and still require live authorization.

## Expiring secret links

Generate an unlisted name server-side using `crypto.getRandomValues`; human-chosen names that merely meet a length rule are not random capabilities.
For example, generate 16-character lowercase alphanumeric names with rejection sampling, about 82 bits of entropy, and reject shorter names.
Keep the capability in the HTTPS path on the designated private origin rather than advertising it in DNS or public page lists; it still appears in browser history and potentially request logs.
For Git-backed pages, an example policy expires a page 30 days after the last commit that changed its file, with an optional explicit admin-set expiry.
Unknown commit dates, invalid dates and expired pages fail closed with the normal 404; an explicit valid future expiry can provide the missing date.
Generate the page inventory before dev/build/deploy, keep it out of publicly served files, and ensure the build has the history needed for commit-derived expiry.
If local previews date uncommitted files as now, do not treat those previews as evidence of production expiry.
With commit-derived expiry, changing the HTML title also changes the file's default expiry; an explicit expiry remains authoritative.
Expiration stops serving the link and does not delete the file, Git history or saved copies.
Apply `private, no-store` to secret-link responses as well, so managed caches do not outlive an expiry check.

## Common pitfalls

- Clearing a signed challenge cookie without a server-side consumed record does not provide replay resistance; apply atomic consumption to admin ceremonies as well as page/account ceremonies.
- Checking a KV credential listing before initial admin registration is not an atomic first-owner claim.
- With stateless signed admin sessions, deleting a credential or clearing a browser cookie does not revoke copies of already issued sessions; use versioned or stored sessions where that guarantee is required.
- Robots/referrer headers do not control asset caching; set `no-store` explicitly and do not assume expiry removes already cached responses.
- Apex page aliases and shared private-page hosts put uploaded scripts on shared origins; use dedicated app origins when scripts or records require stronger isolation.

## Publishing and verification

If administration edits a Git-backed site, make the deployment boundary visible: upload, title change and file removal take effect on the next successful build, whereas access-policy changes can take effect immediately.
Use a repository-scoped, expiring Contents-write credential only when Git-backed editing is requested, and keep it in a runtime secret.
Make the repository, branch and auto-deploy behavior explicit; uploading or removing a file may publish a production change.

Exercise the modes actually implemented with generated test keys and isolated local storage:

- Real assets routing: hidden admin host/path, weak or missing config, protected raw paths and aliases, unknown hosts, locked/public collisions, `HEAD`, redirects and conditional requests.
- Secret links: generated names, short names, absent or invalid dates, explicit expiry, expiration, and absence from public listings and metadata.
- Ceremonies: valid signatures, wrong role/page/RP/origin/challenge/user handle, missing verification, bad signatures, expired challenges, concurrent replay and competing bootstrap registrations.
- Lifecycle: mode transitions, final-key handling, revocation of page and API sessions, stale in-flight verification, one-time migration, tombstones and restart persistence.
- HTTP boundaries: methods, media types, cross-origin requests, actual body limits and rate limits; inspect cookies and cache/CSP/referrer headers.
- Accounts, when present: cross-account reads and writes, stale tabs, backup keys, session revocation and confirmed cleanup without affecting another account.

Use real cryptographic fixtures and local Durable Object storage for page-gate and account tests.
Mocked assets or rate limits do not establish real static-asset routing or rate-limit behavior; verify those integrations separately.
Run selected checks without invoking deployment or production APIs, and report any browser or deployment behavior still unverified.

## Current documentation

Check current [Cloudflare asset routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/), [KV consistency](https://developers.cloudflare.com/kv/concepts/how-kv-works/) and [W3C WebAuthn relying-party operations](https://www.w3.org/TR/webauthn-3/#sctn-rp-operations) before changing platform configuration or verifier behavior.
