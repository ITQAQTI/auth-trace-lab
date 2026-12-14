# How authentication works in Auth Trace Lab

[中文指南](authentication.md) · [Project home](../README.md) · [Open the live lab](https://auth-trace-lab-itqaqti.sharpsalmon8.chatgpt.site/)

This page covers the local Node.js edition. The [hosted edition](online.md) runs independently over HTTPS, with one disposable trial per tab and a shared database. No GitHub or ChatGPT login is required. [Read the hosted API code](../online/worker.js).

The same profile endpoint accepts an access token while a session exists and rejects it after logout. The server makes that decision on every read. The browser deliberately keeps the last token for one extra request to demonstrate the effect of server-side revocation.

## Run the experiment

Use Node.js 22.14 or newer. No third-party packages, database, GitHub sign-in or API keys are required.

```sh
git clone https://github.com/ITQAQTI/auth-trace-lab.git
cd auth-trace-lab
npm start
```

Open [localhost:4317](http://localhost:4317/) in one browser tab. Select **运行全流程** to run all six requests or **单步执行** to advance one step. Select any row to inspect its request and response, credential handling (**凭据去向**) or linked source (**关联源码**). Selecting a row pauses automatic playback. **重置** logs out an active session and generates fresh temporary credentials.

## Components

| Component | Responsibility |
| --- | --- |
| [Browser controller](../public/flow.js#L12-L115) | Generates a throwaway account with Web Crypto, issues requests and keeps only the current credentials in memory. |
| [HTTP boundary](../server/http.js#L67-L112) | Validates Host, method and Origin, limits request rates and JSON size, and applies security headers. |
| [API](../server/api.js#L15-L85) | Reads the appropriate credential, maps results to HTTP responses and sets or clears a cookie. |
| [Accounts](../server/accounts.js#L17-L66) | Stores salted password verifiers and checks candidate passwords. |
| [Sessions](../server/sessions.js#L9-L78) | Maps token digests to sessions, enforces deadlines, rotates token pairs and revokes sessions. |
| [Inspector](../public/guide.js#L84-L111) | Projects safe fields into a masked view. [Source excerpts](../server/assets.js#L5-L29) come from a fixed list of functions. |

## Request flow

1. **Register** with `POST /auth/register`. The browser sends a random alias and password as JSON. [Registration](../server/accounts.js#L37-L47) stores the alias, a fresh salt, a derived verifier and an expiry. Only the alias comes back in the `201` response.
2. **Log in** with `POST /auth/login`. [Authentication](../server/accounts.js#L49-L58) uses the stored salt to derive a candidate and compares fixed-length buffers using `timingSafeEqual`. Unknown accounts also incur a derivation. Missing accounts, expired accounts and wrong passwords yield the same `401 invalid_credentials`. A successful login replaces the session attached to an incoming refresh cookie. [sendPair](../server/api.js#L19-L26) returns access token A in JSON and refresh token A in a cookie.
3. **Read the profile** with `GET /api/me`. [The browser](../public/flow.js#L31-L37) omits cookies and sends `Authorization: Bearer <access-A>`. [The server](../server/api.js#L28-L33) validates the format, looks up the access digest and checks expiry. The `200` response contains only the account alias taken from that session. Callers cannot choose another account.
4. **Refresh** with `POST /auth/refresh` and the cookie. [Rotation](../server/sessions.js#L48-L60) removes the old access digest and issues pair B. The server retains spent refresh digests to recognize reuse. Reusing refresh token A revokes the entire related session, including B. This follows the rotation idea in [RFC 9700, section 4.14.2](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2). This lab implements a first-party session protocol, without an OAuth authorization server.
5. **Log out** with `POST /auth/logout` and refresh cookie B. [Revocation](../server/sessions.js#L62-L70) drops the current access digest and every refresh digest in that session. The API expires the cookie at the original path. Repeated logout still returns `204`.
6. **Check revocation** by repeating `GET /api/me` with access token B. The expected outcome is `401 invalid_token`. The page drops its reference to B and warns if natural expiry could explain the result. A red network entry for this final request is expected.

## Credentials and lifetimes

| Material | Browser | Server | Lifetime |
| --- | --- | --- | --- |
| Password | 24 random bytes encoded in hex, sent only to registration and login | Async scrypt with a random 16-byte salt, `N=32768`, `r=8`, `p=3` and a 32-byte result | The page releases the password after login or reset. Accounts expire 30 minutes after creation or the last successful login. |
| Access token | In-memory value returned in JSON, sent as a Bearer token | SHA-256 digest indexed to one session | At most 5 minutes. Rotation and logout invalidate it immediately. |
| Refresh token | `__Secure-trace` cookie with `Path=/auth`, `HttpOnly`, `Secure` and `SameSite=Strict` | SHA-256 digest plus spent digests for the same session | Single use. The session has a fixed 15-minute deadline and allows up to 32 successful rotations. |

Both tokens are independent 32-byte random values encoded as Base64URL. They contain no claims or identity data. See [token issuance](../server/sessions.js#L18-L40), [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt) and [session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

The UI never writes raw credentials to Web Storage or the rendered trace. JavaScript can read the access token but cannot inspect the HttpOnly cookie. Cookie lines in the inspector illustrate server behavior. Network developer tools can still expose raw credentials. Avoid exporting or publishing unredacted captures.

## Scope and verification

The service binds to IPv4 loopback and expects `localhost`. It relies on the [localhost exception for Secure cookies](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#secure). Browser tabs share cookies, so use one tab. Reloading loses the trace and access token but can leave a refresh cookie. Restarting the process clears all server-side state.

This is a local teaching tool. External deployment would require HTTPS, shared persistence, transactional rotation, distributed rate limits and a separate design for account recovery and auditing. HttpOnly alone cannot prevent a malicious same-origin script from making requests.

Run `npm test` for the full suite. [HTTP tests](../test/http.test.js) exercise a real loopback listener. [Session tests](../test/sessions.test.js) use a controlled clock for expiry and verify session isolation. [Browser controller tests](../test/flow.test.js) check output redaction and source links.
