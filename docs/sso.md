# Sign in with Google, GitHub or your own SSO

The built-in email + password login always works. These buttons are optional extras, built on [Passport.js](https://www.passportjs.org/).
They only answer "who is this?": the verified email must belong to someone you **invited** (Users page), and then they get the normal
PostVolley session and role. Nobody can create an account through a provider.

Set `PUBLIC_BASE_URL` to the address people use (for example `https://postvolley.example.com`), then register this **redirect URI** at the provider
(replace `google` with `github` or `oidc`):

```
https://postvolley.example.com/api/auth/sso/google/callback
```

Behind a proxy also set `TRUST_PROXY=1`. When an id and secret are set, the matching button shows on the sign-in page after a restart.

| Provider | Create the app | Env |
|---|---|---|
| Google | Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| GitHub | Settings → Developer settings → OAuth Apps → New. PostVolley asks for the `user:email` scope and only trusts a **verified** email | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| OpenID Connect (Keycloak, Authentik, Okta, Microsoft Entra, Auth0 …) | Create a confidential client with the redirect URI above and the scopes `openid email profile` | `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_ISSUER` (the address that serves `/.well-known/openid-configuration`), optional `OIDC_LABEL` for the button text |

No discovery document? Set `OIDC_AUTHORIZATION_URL`, `OIDC_TOKEN_URL` and `OIDC_USERINFO_URL` instead of `OIDC_ISSUER`.

Good to know
- The provider must return `email_verified: true` (GitHub: a verified address). Otherwise the sign-in is refused.
- A person can use both a password and a provider. Turning someone off in Users stops both at once.
- The owner can always sign in with a password, so a provider outage or a wrong setting can't lock you out.
- Each attempt uses a one-time `state` cookie (login CSRF protection) and failed attempts count towards the same throttle as passwords.
