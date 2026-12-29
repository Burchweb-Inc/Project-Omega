# LockIn SSO integration guide

LockIn SSO is LockIn's own OpenID Connect provider. It signs users in to other Burchweb apps without sharing their LockIn password, tasks, or workspace content. This guide covers admin setup, the authorization code flow, endpoints, claims, and security rules. For a short setup checklist, see [the LockIn SSO quickstart](lockin-sso-quickstart.md).

Examples use `https://lockedin.burchweb.com` as the issuer. Replace it with the deployment's `PUBLIC_URL`.

## At a glance

| Item | Value |
| --- | --- |
| Protocol | OAuth 2.0 Authorization Code flow with OpenID Connect |
| Issuer | `PUBLIC_URL`, set explicitly in production (bare HTTPS origin) |
| Discovery | `/.well-known/openid-configuration` and `/.well-known/oauth-authorization-server` |
| Authorization endpoint | `GET /oauth/authorize` |
| Token endpoint | `POST /oauth/token` |
| Userinfo endpoint | `GET /oauth/userinfo` |
| JWKS endpoint | `/.well-known/jwks.json` |
| Client authentication | HTTP Basic or form body |
| PKCE | Optional, `S256` only |
| Scopes | `openid`, `profile`, `groups` |
| ID token signing | RS256 |
| Access token | Opaque bearer token, 1 hour |
| Authorization code | Single use, 60 seconds |
| Consent request | 10 minutes, same browser, single use |
| Redirect URL matching | Exact match; HTTPS except loopback |
| Client secrets | SHA-256 hashed, shown once |
| User consent | Shown by default; skip consent can be turned on or off for internal products |

## 1. Create the integration

1. Sign in as a site admin and open **Site Admin > Developers**.
2. In **New integration**, enter a name and optional description.
3. Add one redirect URL per line.
4. Select **Skip user consent** only for a Burchweb internal product.
5. Select **Create integration** and copy the client ID and secret immediately.

| Field | Rules |
| --- | --- |
| Name | 2 to 80 characters |
| Description | Up to 300 characters |
| Redirect URLs | 1 to 10 exact URLs, each up to 2000 characters |
| Skip user consent | Off by default; internal Burchweb products only; can be changed later |

Secrets start with `lks_` and are shown once. Rotating a secret immediately voids pending requests, authorization codes, and access tokens for that integration. Removing a redirect URL also voids them; at least one redirect URL must remain. Deleting the integration revokes everything for it. Already-issued ID tokens stay verifiable until they expire (1 hour).

### Skip user consent

With **Skip user consent** selected, a signed-in active user is redirected straight to the approved callback with `code` and `state`. LockIn shows no approval screen and sets no consent cookie. The Developers page marks such integrations as "skips consent".

A site admin can turn skip consent on or off for an existing integration from the Developers page. The change applies to new authorization requests. The client ID, client secret, existing codes, and existing tokens stay the same.

LockIn still enforces sign-in, an exact approved redirect URL, `response_type=code`, supported scopes, and PKCE rules. `state` is **required** while skip consent is on: without it LockIn returns `error=invalid_request` instead of a code. The client must generate a random `state` per sign-in and reject callbacks whose `state` does not match, because `state` is the only protection against a cross-site login request.

## 2. Configure the client

```text
LOCKIN_ISSUER=https://lockedin.burchweb.com
LOCKIN_CLIENT_ID=lockin_...
LOCKIN_CLIENT_SECRET=lks_...
LOCKIN_REDIRECT_URI=https://app.example.com/auth/lockin/callback
```

Keep the client secret on the server only. Redirect URLs are normalized with the standard URL parser and matched exactly against the normalized value shown on the integration card. They must use HTTPS; HTTP is accepted only for `localhost`, `127.0.0.1`, and `[::1]`. Fragments, embedded credentials, wildcards, and non-HTTP schemes are rejected.

## 3. Authorization flow

1. **Start the request.** Generate random `state` and `nonce` values and, preferably, a PKCE verifier of 43 to 128 characters with an `S256` challenge. Store them in the user's server-side session. Send the browser to:

   ```text
   https://lockedin.burchweb.com/oauth/authorize
     ?client_id=lockin_0123456789abcdef0123456789abcdef
     &redirect_uri=https%3A%2F%2Fapp.example.com%2Fauth%2Flockin%2Fcallback
     &response_type=code
     &scope=openid%20profile%20groups
     &state=RANDOM_STATE
     &nonce=RANDOM_NONCE
     &code_challenge=PKCE_CHALLENGE
     &code_challenge_method=S256
   ```

   LockIn redirects signed-out users to login and back. Unless the integration skips consent, the user sees an approval page showing the integration name, redirect host, and requested data. LockIn saves the pending request and binds it to a browser cookie for 10 minutes.

2. **Handle the callback.** On success LockIn redirects to the approved URL with `code` and `state`. On denial or a request error it sends `error`, `error_description`, and `state`. Check `error` is absent, compare `state` with the session, and require `code`. If the client ID or redirect URL is invalid, LockIn shows a 400 error page on LockIn instead of redirecting.

3. **Exchange the code** from the server:

   ```bash
   curl -sS https://lockedin.burchweb.com/oauth/token \
     -u "$LOCKIN_CLIENT_ID:$LOCKIN_CLIENT_SECRET" \
     -H "Content-Type: application/x-www-form-urlencoded" \
     --data-urlencode "grant_type=authorization_code" \
     --data-urlencode "code=$CODE" \
     --data-urlencode "redirect_uri=$LOCKIN_REDIRECT_URI" \
     --data-urlencode "code_verifier=$CODE_VERIFIER"
   ```

   Send the exact redirect URL used in step 1 and the original PKCE verifier when PKCE was used.

4. **Validate the ID token.** Verify the RS256 signature with the key at `jwks_uri`, then check `iss` equals the issuer, `aud` equals the client ID, `exp` has not passed, and `nonce` matches the session. Use `sub` as the stable account key.

5. **Read userinfo if needed.** Call `GET /oauth/userinfo` with `Authorization: Bearer <access_token>`.

There is no discovery-driven RP-initiated logout endpoint. Clear the app's own session; the LockIn session stays signed in.

## 4. Endpoint reference

### `GET /oauth/authorize`

| Parameter | Required | Notes |
| --- | --- | --- |
| `client_id` | Yes | Client ID from the Developers page |
| `redirect_uri` | Yes | Must exactly match an approved URL |
| `response_type` | Yes | Must be `code` |
| `scope` | No | Space-delimited; defaults to `openid profile` |
| `state` | Recommended; required when consent is skipped | Returned unchanged, maximum 500 characters |
| `nonce` | Recommended with `openid` | Included in the ID token, maximum 200 characters |
| `code_challenge` | Optional | Base64url SHA-256 challenge, 43 to 128 characters |
| `code_challenge_method` | With a challenge | Must be `S256` |

Errors after client and redirect URL validation redirect to the approved URL. The `state` is included only when it is at most 500 characters. Unknown client IDs and unapproved redirect URLs render a 400 error page on LockIn.

### `POST /oauth/token`

Authenticate with `Authorization: Basic base64(client_id:client_secret)` or with `client_id` and `client_secret` in the form body.

| Parameter | Required | Notes |
| --- | --- | --- |
| `grant_type` | Yes | Must be `authorization_code` |
| `code` | Yes | Single-use code from the callback |
| `redirect_uri` | Yes | Must match the authorization request |
| `code_verifier` | With PKCE | Original verifier |

Success returns `access_token`, `token_type`, `expires_in`, `scope`, and `id_token` when `openid` is granted. Errors: `invalid_client` (401), `unsupported_grant_type` (400), `invalid_grant` (400, also used for wrong PKCE, redirect mismatch, expired or reused code, or an inactive account).

### `GET /oauth/userinfo`

Send the bearer access token. Returns `sub`, plus `name` and `preferred_username` with `profile`, and `groups` with `groups`. Invalid or revoked tokens return 401 `invalid_token`, and inactive accounts are rejected.

### Discovery and JWKS

`/.well-known/openid-configuration` and `/.well-known/oauth-authorization-server` return the same metadata. `/.well-known/jwks.json` returns the active RSA public key with a matching `kid`. Discovery and JWKS responses are cached publicly for 5 minutes.

## 5. Claims and scopes

| Scope | Effect |
| --- | --- |
| `openid` | Issues an ID token |
| `profile` | Adds `name` and `preferred_username` |
| `groups` | Adds groups the user belongs to: `id`, `name`, `description`, and members with `sub`, `name`, `preferred_username`, and `role` |

ID token claims are `iss`, `sub`, `aud`, `exp`, `iat`, `auth_time`, optional `nonce`, and the profile/group claims for the granted scopes. Suspended groups and inactive member accounts are omitted from `groups`. There is no `email` scope or claim.

LockIn SSO never exposes passwords, email addresses, tasks, courses, calendar entries, files, account settings, or moderation details. Only the claims above are issued. Internal integrations with **Skip user consent** do not show the approval screen, so enable that option only for apps you control.

## 6. Security checklist

- Keep the client secret on the server; never put it in browser code, mobile binaries, or public repositories.
- Use HTTPS callbacks; HTTP only for loopback development.
- Register exact redirect URLs. Never forward an arbitrary `redirect_uri`.
- Generate a fresh `state` per sign-in and reject mismatches. This is mandatory when consent is skipped.
- Generate a fresh `nonce` per OpenID sign-in and verify it in the ID token.
- Use PKCE with `S256` when possible; it is optional but recommended.
- Verify the ID token signature, algorithm, issuer, audience, expiration, and nonce. Do not only decode it.
- Enable **Skip user consent** only for Burchweb internal products.
- Use `sub` as the primary account key, not `preferred_username`.
- Regenerate the app session after sign-in and keep access tokens server-side.
- Rotate the secret if it may have leaked; old secrets, codes, and tokens stop working.
- Keep the LockIn `data/` volume and `data/.oidc-signing-key.pem` (or `OIDC_SIGNING_KEY`) private and persistent.
- Do not log codes, secrets, tokens, or full callback URLs in production.

## 7. Limits and troubleshooting

| Limit | Value |
| --- | --- |
| Authorization code | 60 seconds, single use |
| Access token and ID token | 1 hour |
| Pending consent request | 10 minutes, same browser and user |
| Refresh tokens, token revocation, RP logout, dynamic client registration | Not supported |
| Authorization response mode | Query string only |
| Redirect URLs per integration | 10 |
| Secret recovery | Not possible; rotate instead |

Pending requests, codes, and access tokens live in process memory and reset on restart, so run LockIn as one process. Client registrations and hashed secrets persist in SQLite. Rotating a secret or deleting an integration revokes its pending requests, codes, and access tokens; ID tokens expire on their own after 1 hour.

| Symptom | Cause | Fix |
| --- | --- | --- |
| "This app is not registered with LockIn SSO." | Wrong or stale `client_id` | Copy the current client ID |
| "This app requested a redirect URL that has not been approved." | Redirect URL differs from approved value | Match scheme, host, port, path, query, and trailing slash exactly |
| "The authorization request expired." | Consent took over 10 minutes, cookie lost, or another browser approved | Start again in the same browser |
| `invalid_client` | Wrong or rotated secret, or malformed Basic auth | Use the current secret; try form-body auth |
| `invalid_grant` | Code expired, reused, wrong redirect URL, wrong PKCE verifier, or inactive user | Start a new authorization flow |
| `invalid_request` with `state` | Skip-consent integration called without `state` | Send and verify a random `state` |
| Approval screen returns | Skip consent is off | Turn it on from the Developers page for internal products |
| `invalid_scope` | Unsupported scope requested | Use only `openid`, `profile`, `groups` |
| `invalid_token` from userinfo | Token expired, server restarted, secret rotated, or client deleted | Obtain a new access token |
| ID token verification fails | Stale JWKS, wrong `iss` or `aud`, or changed signing key | Refetch JWKS; match `PUBLIC_URL` and client ID |
| Browser CORS error | Calling token or userinfo from browser JS | Move calls to the server |
