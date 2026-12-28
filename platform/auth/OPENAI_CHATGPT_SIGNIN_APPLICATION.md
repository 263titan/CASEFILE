# Sign in with ChatGPT — CASEFILE application preparation

## Executive decision

CASEFILE should request **identity sign-in only** for its first Sign in with ChatGPT
integration. Do not request ChatGPT plan usage or Responses API scopes in the initial
application. That is a separate user-authorized capability and is not required to
authenticate a CASEFILE analyst.

The intended integration is for the private Obsidian Record web application. The public
GitHub Pages archive is not an authentication callback or private runtime.

OpenAI currently documents website Sign in with ChatGPT as a limited trial for selected
commercial partners. The website guide says to contact an OpenAI representative to join the
waitlist. OpenAI's interest form explicitly directs open-source developers to the developer
documentation rather than the commercial-partner form. CASEFILE must not represent itself
as a commercial partner unless it has the appropriate legal entity and business contact.

There is a separate open-source flow for eligible open-source/local apps to let users use
their ChatGPT plan for eligible Responses API requests. That is not interchangeable with
the hosted website identity-only integration. Evaluate it separately if CASEFILE later
distributes a self-hosted/local app and users explicitly opt into ChatGPT plan usage.

## Prepared interest/application responses

These are draft answers for the official OpenAI interest process. Do not submit with
invented company, contact, or production URL details.

### Requested capability

**Sign in only.**

CASEFILE is not initially requesting ChatGPT plan usage for AI requests. No Responses API
plan-usage scope is required for identity-only login.

### Product

**CASEFILE — private cybercrime investigation and intelligence research workbench.**

CASEFILE is an open-source platform that helps authorized analysts collect, preserve,
correlate, review, and document public cyber-threat intelligence and investigation
evidence. Its public publication archive is separate from its private Obsidian Record
workbench.

### Product description

CASEFILE provides an authenticated private research environment for analysts and authorized
teams. Sign in with ChatGPT would be an optional identity provider alongside GitHub,
Google, Facebook, and Auth0-managed email/password accounts. It would make account
onboarding more convenient while leaving CASEFILE's workspace membership, roles,
investigation permissions, evidence access, and publication approval entirely under
CASEFILE control.

A successful ChatGPT sign-in would establish identity only. It would not automatically
grant membership in any workspace or access to another analyst's investigations.

### Capabilities requested

- OpenID Connect identity sign-in using Authorization Code with PKCE.
- Verified identity claims limited to the `openid profile email` scopes.
- Server-side ID-token validation and CASEFILE-managed secure sessions.
- Explicit, dual-proof account linking for existing CASEFILE accounts.
- No access to ChatGPT conversations, memories, files, billing data, or unrelated account
  context.
- No ChatGPT plan usage in the initial release.

### Security and privacy statement

CASEFILE will validate the OpenAI issuer, client ID/audience, ID-token signature, expiry,
nonce, and transaction state on the private server. It will issue its own revocable,
HttpOnly, Secure, SameSite application session.

The external identity mapping will be keyed by issuer, client ID, and verified subject—not
by email address. CASEFILE will not silently link accounts because email strings match.
Linking requires proof of control of both identities and explicit confirmation.

Authentication and authorization remain separate. Each private request independently
resolves active workspace membership and role from PostgreSQL. No provider identity,
verified email, or successful login creates workspace membership automatically.

## Registration details still required

- **Legal company / applicant entity:** Not supplied; do not invent.
- **Work email and authorized contact:** Not supplied; do not invent.
- **OpenAI Platform organization:** Must be selected by its owner.
- **CASEFILE private production hostname:** Not yet deployed or configured.
- **Exact HTTPS callback URL:** Blocked until the hostname and runtime exist.
- **OpenAI OAuth client ID:** Must be provisioned by OpenAI.
- **Token-endpoint authentication method:** Must match the method registered by OpenAI.
- **Client secret:** Only if OpenAI provisions a confidential client; store it in the
  server secret manager.
- **Approved OpenAI branding/assets:** Use only after permission and client approval.

Proposed callback pattern, not a registered URL:

`https://<CASEFILE_PRIVATE_HOST>/auth/openai/callback`

The final callback must be an exact HTTPS URL registered in the OpenAI OAuth client. Do not
use the GitHub Pages URL as the callback.

## Technical implementation requirements after approval

1. Load the OpenID Connect discovery document from
   `https://auth.openai.com/.well-known/openid-configuration`.
2. Use the issuer and authorization, token, and JWKS endpoints from discovery; do not
   hardcode guessed endpoints.
3. Create a one-time server-side transaction with fresh state, PKCE verifier/S256
   challenge, nonce, and a short expiry (at least ten minutes).
4. Bind the transaction to a secure browser session and consume it once.
5. Exchange the authorization code on the backend using the provisioned token-endpoint
   authentication method.
6. Verify ID-token signature against OpenAI JWKS and validate issuer, audience, expiry,
   nonce, and relevant claims.
7. Map identity by issuer + client ID + subject.
8. Create or resolve the CASEFILE internal user, then issue CASEFILE's own revocable
   session.
9. Reuse the explicit account-linking ceremony; never automatically merge by email.
10. Keep the ChatGPT button hidden until approval, client registration, and production
    callback configuration are complete.

When approved, use the documented button label **Continue with ChatGPT** or **Sign in with
ChatGPT**, approved OpenAI branding, and the `data-oai-siwc-button` attribute on the
clickable element. Add the provisioned client ID using `data-oai-siwc-button-client`.

## Official OpenAI resources

- Sign in with ChatGPT overview: [developers.openai.com/siwc](https://developers.openai.com/siwc)
- Website integration guide: [developers.openai.com/siwc/website](https://developers.openai.com/siwc/website)
- Request a client ID: [developers.openai.com/siwc/request-client-id](https://developers.openai.com/siwc/request-client-id)
- Official interest form: [openai.com/form/sign-in-with-chatgpt-interest](https://openai.com/form/sign-in-with-chatgpt-interest/)
- Open-source ChatGPT plan usage overview:
  [developers.openai.com/siwc/token-sharing-open-source](https://developers.openai.com/siwc/token-sharing-open-source)

## Submission gate

Do not submit a commercial-partner form until CASEFILE has an accurate applicant/company
name, authorized work contact, and a real private HTTPS production hostname. If CASEFILE is
applying only as an open-source project, follow the open-source developer path rather than
filling the commercial-partner form with inaccurate details. Do not enable a ChatGPT
sign-in button or publish placeholder OAuth configuration. Until OpenAI approval and client
provisioning, the provider remains unavailable.
