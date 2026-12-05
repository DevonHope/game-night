# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub: open the repository's
**Security** tab and choose **Report a vulnerability**. Do not open a public issue.

Include what you found, how to reproduce it, and what an attacker could do with it.
You should get a reply within a week.

## Supported versions

Only the latest commit on `main` is supported.

## Scope notes

- The app is meant to run behind an HTTPS reverse proxy, with an OpenID Connect
  provider for sign-in. Secrets (`SESSION_SECRET`, `OIDC_CLIENT_SECRET`) belong in
  `.env`, which is never committed.
- Guests join rooms without an account by design; only room creators and solo
  players sign in.
