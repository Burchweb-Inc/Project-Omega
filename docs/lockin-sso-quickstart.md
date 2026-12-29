# LockIn SSO quickstart

LockIn is the OpenID Connect identity provider for Burchweb apps. Use it to sign LockIn users in to your app without sharing their LockIn password or workspace content.

This is the short version, for people and for coding agents. The [full integration guide](lockin-sso-integration.md) has every parameter, error message, and limit.

## 1. Add the app in LockIn (site admin)

1. Sign in to LockIn as a site admin.
2. Open **Site Admin > Developers**.
3. In **New integration**, enter the app name and one callback URL per line, for example `https://notes.burchweb.com/auth/lockin/callback`.
4. Tick **Skip user consent** only for a Burchweb internal product. You can turn it on or off later on the integration card.
5. Select **Create integration**. Copy the client ID (`lockin_...`) and secret (`lks_...`) now. LockIn shows the secret only once.
6. Put these values in the app's server environment:

   ```text
   LOCKIN_ISSUER=https://lockedin.burchweb.com
   LOCKIN_CLIENT_ID=lockin_...
   LOCKIN_CLIENT_SECRET=lks_...
   LOCKIN_REDIRECT_URI=https://notes.burchweb.com/auth/lockin/callback
   ```

Rules for the callback URL: exact match, HTTPS only (HTTP is allowed only for `localhost`, `127.0.0.1`, and `[::1]`), no wildcard, no fragment, no username or password, at most 10 URLs per integration. LockIn stores the normalized URL (for example, it adds a trailing slash to a bare origin), so copy the URL shown on the integration card into `LOCKIN_REDIRECT_URI`. If the secret leaks, use **Rotate secret**. That voids old codes and tokens. Turning skip consent on or off does not change the client ID, secret, codes, or tokens.

## 2. Wire the client (developer or agent)

| Item | Value |
| --- | --- |
| Discovery | `GET {ISSUER}/.well-known/openid-configuration` |
| Authorize | `GET {ISSUER}/oauth/authorize` |
| Token | `POST {ISSUER}/oauth/token` |
| User info | `GET {ISSUER}/oauth/userinfo` |
| Keys | `GET {ISSUER}/.well-known/jwks.json` |
| Scopes | `openid profile groups` (`openid` default with `profile`) |
| Client auth | `client_secret_basic` or `client_secret_post` |
| PKCE | Optional, `S256` only |

### Start sign-in

Create a random `state` (always send it; required when skip consent is on) and `nonce` (recommended with `openid`), store both in the user's server-side session, and redirect the browser to:

```text
{ISSUER}/oauth/authorize?client_id=...&redirect_uri=...&response_type=code&scope=openid%20profile&state=...&nonce=...
```

Add `code_challenge` and `code_challenge_method=S256` if the app uses PKCE. LockIn ignores other parameters.

### Handle the callback

The callback URL receives `code` and `state` on success, or `error`, `error_description`, and `state` on failure. Then:

1. Reject the callback if `error` is present, if `state` is missing or does not match the session, or if `code` is missing.
2. Exchange the code from the server only:

   ```bash
   curl -sS "$LOCKIN_ISSUER/oauth/token" \
     -u "$LOCKIN_CLIENT_ID:$LOCKIN_CLIENT_SECRET" \
     -H "Content-Type: application/x-www-form-urlencoded" \
     --data-urlencode "grant_type=authorization_code" \
     --data-urlencode "code=$CODE" \
     --data-urlencode "redirect_uri=$LOCKIN_REDIRECT_URI"
   ```

   Send the exact same `redirect_uri` as in step 1, plus `code_verifier` when PKCE was used. Codes expire after 60 seconds and work once.

3. Verify the `id_token` from the response: RS256 signature with the key from `jwks_uri` that matches `kid`, then `iss` equals the issuer, `aud` equals the client ID, `exp` is in the future, and `nonce` matches the session.
4. Use `sub` as the stable account key. Do not key accounts by `preferred_username`.
5. Optionally call `GET {ISSUER}/oauth/userinfo` with `Authorization: Bearer <access_token>`.
6. Create the app's own session. Access tokens last 1 hour. There are no refresh tokens, so send the user through sign-in again when needed.

### What the claims contain

- `openid`: `sub`, `iss`, `aud`, `exp`, `iat`, `auth_time`, and `nonce` when sent.
- `profile`: `name` and `preferred_username`.
- `groups`: groups the user belongs to, each with `id`, `name`, `description`, and `members` (`sub`, `name`, `preferred_username`, `role`). Suspended groups and inactive accounts are left out.

LockIn never sends passwords, email addresses, tasks, courses, or moderation data.

## 3. Skip user consent for internal products

When skip consent is on, signed-in users go straight back to the callback with `code` and `state`. There is no allow screen and no consent cookie.

- Use it only for Burchweb products you control. The Developers page marks these integrations as "skips consent".
- `state` is required. Without it LockIn returns `error=invalid_request` and no code.
- Always check `state` in the callback. It is the only guard against another site starting a sign-in for a user who is already signed in to LockIn.
- Signed-out users still sign in to LockIn first. Inactive accounts are rejected.

## 4. Test checklist

1. Signed out: start sign-in, sign in to LockIn, and confirm the callback receives `code` and the same `state`.
2. Skip consent on: confirm the allow screen is skipped, and a request without `state` returns `invalid_request`.
3. Wrong `state`: the app rejects the callback.
4. Wrong client secret: token endpoint returns 401 `invalid_client`.
5. Reused code: token endpoint returns 400 `invalid_grant`.
6. User info with the access token: returns `sub` and only the claims for the granted scopes.
7. Rotate the secret: old tokens stop working at userinfo and new sign-ins work with the new secret.
8. Signed out or suspended LockIn user: no code is issued.

## Limits and gotchas

- Pending consent requests, codes, and access tokens live in LockIn's process memory and reset on restart. Run one LockIn process.
- Redirect URLs must match exactly, including scheme, host, port, path, query, and trailing slash.
- Discovery, JWKS, CSP, and HSTS assume `PUBLIC_URL` is set to the real HTTPS origin in production.
- A client cannot be used from browser JavaScript for token or userinfo calls. Keep the secret on the server.
- Deleting or rotating an integration voids its pending requests, codes, and access tokens. Existing ID tokens expire within 1 hour.
