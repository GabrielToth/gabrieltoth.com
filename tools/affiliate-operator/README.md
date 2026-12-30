# Local Affiliate Operator Toolkit

This directory contains a Node 24 operator CLI, a loopback-only browser bridge, and an optional Chromium assistant. It handles owner-approved exact product/offer URL pairs for Mercado Livre, Hotmart, AliExpress, and Shopee. It does not generate or guess an affiliate URL.

The tool uses the same-origin `POST /api/affiliates/requests` queue route. The route supports customer submissions and operator claims, completion, release, rejection, registration, and revocation. Local validation and tests use fictitious fixtures only.

## Safety model

- Source and affiliate URLs must use HTTPS on an explicit platform host allowlist. Cross-platform pairs, credentials, ports, fragments, control characters, and oversized URLs are rejected.
- The CLI calls only the exact `https://www.gabrieltoth.com`, `https://gabrieltoth.com`, `http://localhost:3000`, or `http://127.0.0.1:3000` origin and fixed `/api/affiliates/requests/` path. Redirects are rejected so bearer tokens cannot be forwarded.
- Per-platform bearer tokens come only from `AFFILIATE_OPERATOR_TOKEN_MERCADO_LIVRE`, `AFFILIATE_OPERATOR_TOKEN_HOTMART`, `AFFILIATE_OPERATOR_TOKEN_ALIEXPRESS`, and `AFFILIATE_OPERATOR_TOKEN_SHOPEE`. They are not saved in settings, written to logs, or accepted as command-line arguments.
- Claim lease tokens are stored atomically in an owner-only (`0600`) local file. A local cross-process lock is acquired before the remote claim. Ambiguous requests keep a local retry guard for the server's maximum one-hour lease; there are no blind retries. If persistence fails after a claim, the worker attempts an exact release and retains the guard when release is ambiguous.
- Register, revoke, and complete require an interactive confirmation phrase. These confirmations record operator intent, not platform eligibility or terms acceptance.
- Catalog import is local and requires `verified: true` for each exact source and owner-issued link pair. Publishing a catalog is a separate interactive action.
- The Chromium extension stays disabled unless manually enabled. It has no content script or background page observer. It reads the current tab URL only after a click, fills only the currently focused text field after a confirmation, and never submits a form. The operator manually copies the official link result back into the popup.
- The browser bridge binds to `127.0.0.1:4317`, rejects all origins except the exact local extension ID, and keeps API bearer tokens in the Node process. The bridge accepts only explicit operator-approved pairs and does not fetch platform pages.
- The tool blocks on unsupported or changed pages, invalid URLs, login/challenge pages where detected by the operator, unverified eligibility, or unreviewed terms. It does not accept agreements, make purchases, copy cookies/session state, call private endpoints, bypass controls, or perform unattended DOM actions.

### Interrupted or ambiguous requests

The default data directory is `~/.local/share/gabrieltoth-affiliate-operator/`. Claim records and retry guards are private files under `claims/`; never share their contents because claim records contain lease tokens. A network failure or HTTP 5xx can leave the server claim outcome unknown. The CLI does not retry it. Leave the `.lock` guard in place until the server's maximum one-hour lease has expired; the next claim will then recover the stale guard atomically. If a claim record exists, use `release <platform>` (or `form release <platform>`) to reconcile it; do not delete it while its lease may still be active. A temporary 503 reports that local state was preserved. Completion and release calls retain the claim record whenever the response is ambiguous, so inspect the official queue state before manually retrying those actions.

If a process crashes during stale-lock recovery and leaves a `.lock.recovery` marker, first confirm that the PID recorded in that file is no longer running. Wait out the one-hour API lease, then remove only that `.recovery` marker before retrying. Never remove the main `.lock` file or a claim record while a process may still be using it.

For a one-shot form action, authorization is consumed immediately before the click. If the browser or network becomes uncertain after that point, inspect the official account and queue manually. The consumed authorization is never replayed; create a new TTY authorization only after resolving the prior attempt.

## CLI setup

Use Node 24. No root package or lockfile is required.

```sh
node tools/affiliate-operator/cli.mjs help
node tools/affiliate-operator/cli.mjs settings http://localhost:3000
```

Settings are saved to `~/.local/share/gabrieltoth-affiliate-operator/settings.json` with owner-only permissions. To use production, explicitly select one of the two approved production origins. `AFFILIATE_OPERATOR_API_ORIGIN` can override the settings file for a single process, but still must match the allowlist.

Provide the applicable platform token to the process through your local secret manager or protected environment. Do not put credentials in the repository, a shared shell history, extension storage, or an issue/PR.

```sh
node tools/affiliate-operator/cli.mjs claim mercado-livre
node tools/affiliate-operator/cli.mjs complete mercado-livre https://mercadolivre.com.br/sec/OWNER_ISSUED
node tools/affiliate-operator/cli.mjs release mercado-livre
node tools/affiliate-operator/cli.mjs reject hotmart
node tools/affiliate-operator/cli.mjs register hotmart https://hotmart.com/pt-br/products/course https://go.hotmart.com/OWNER_ISSUED?ap=offer
node tools/affiliate-operator/cli.mjs revoke hotmart https://hotmart.com/pt-br/products/course
```

Mercado Livre and Hotmart generation stays in their official signed-in interfaces. Hotmart's normal or alternate/dynamic link is pasted exactly as issued and paired with the exact product/offer URL. AliExpress and Shopee use manual operator-provided pairs here. No URL is synthesized or rewritten.

## Controlled Mercado Livre and Hotmart form worker

The optional local form worker uses a dedicated Playwright Chromium profile for one exact official generator page. It stays disabled unless the operator configures a form and runs the one-shot command. No account, cookie, password, or browser storage is read by the tool. The signed-in profile is stored under the local operator data directory and is used only by Chromium.

Use the official account UI yourself to identify the current generator page, exact displayed owner identity, product/offer identity field, eligibility indicator, result field, and any challenge indicator. Create a local JSON file outside the repository, for example `~/ml-form.json`:

```json
{
    "origin": "https://www.mercadolivre.com.br",
    "path": "/REPLACE_WITH_THE_EXACT_GENERATOR_PATH_FROM_THE_OFFICIAL_UI",
    "ownerValue": "REPLACE_WITH_THE_EXACT_OWNER_LABEL_SHOWN_IN_YOUR_ACCOUNT",
    "eligibleValue": "REPLACE_WITH_THE_EXACT_ELIGIBLE_STATUS_TEXT",
    "identityMode": "path-tail",
    "selectors": {
        "source": "REPLACE_WITH_EXACT_SOURCE_INPUT_SELECTOR",
        "identity": "REPLACE_WITH_EXACT_PRODUCT_ID_SELECTOR",
        "owner": "REPLACE_WITH_EXACT_OWNER_LABEL_SELECTOR",
        "eligibility": "REPLACE_WITH_EXACT_ELIGIBILITY_SELECTOR",
        "result": "REPLACE_WITH_EXACT_NEW_LINK_SELECTOR",
        "challenge": "REPLACE_WITH_EXACT_CHALLENGE_INDICATOR_SELECTOR"
    }
}
```

For Hotmart, use an official account origin and set `identityMode` to `query:off`, `query:offer`, `query:id`, or `path-tail`, according to the exact product/offer URL in the request. Each configured selector must match one element. The origin must be HTTPS on the selected platform's official domain; the path is stored and checked exactly. Configuration files contain no credentials or profile data.

```sh
node tools/affiliate-operator/cli.mjs form configure mercado-livre ~/ml-form.json
node tools/affiliate-operator/cli.mjs form login mercado-livre
node tools/affiliate-operator/cli.mjs form once mercado-livre
node tools/affiliate-operator/cli.mjs form wait mercado-livre
node tools/affiliate-operator/cli.mjs form wait hotmart 900
```

`form login` opens the separate local browser profile. Sign in yourself, complete any platform challenge yourself, and close the browser window. The default `form once` flow claims at most one request, opens only the exact configured origin/path, verifies the configured owner, product/offer identity, and eligibility value, asks for explicit operator approval, and fills only the configured source field. The operator reviews and submits the official form manually. Before and after the wait, the worker rechecks that the exact source remains in the field and that the page has not navigated. It binds a fresh result to the same offer and completes only that same lease and source.

`form wait` is an explicit foreground convenience for the one-request `form once` flow. It checks immediately, then at most once every 30 seconds, respecting the operator API's 120-requests-per-15-minutes limit. The default maximum wait is five minutes; an optional integer from 1 to 3600 sets a different maximum. It notifies locally when a request is claimed, then uses the same owner, eligibility, source, confirmation, hold, result, and lease checks as `form once`. It exits after at most one request, on timeout, or on Ctrl-C. Empty checks do not consume a saved one-shot authorization. A saved local claim causes the wait command to stop so the operator can use `form once`, `form review`, or `form release` to reconcile it explicitly. Any claim, form, or completion error also stops the wait without another attempt; ambiguous outcomes must be checked in the official queue before taking another action. This is a foreground command only: it does not install, start a daemon, or schedule work.

An optional single-use mode is available only for an exact source URL that the operator explicitly authorizes in a TTY. To configure it, first identify the current safe **Generate link** button in the official form yourself and add `submit` to the local form config with its exact selector and exact visible label. Do not copy selectors from examples or guess them. The configured selector must match one HTML submit button with that exact label. Then authorize one exact product/offer URL:

```sh
node tools/affiliate-operator/cli.mjs form authorize hotmart https://hotmart.com/pt-br/products/course?off=offer-321
node tools/affiliate-operator/cli.mjs form once hotmart
```

Authorization is bound to that exact URL and identity, configured owner, origin, and path; it expires after 10 minutes. At execution, the worker rechecks the owner, offer, eligibility, challenge state, exact source field, and exact page, consumes authorization before clicking the configured button once, and accepts only a fresh result. With this unexpired one-shot authorization, `form once` can run without a TTY. Any uncertainty stops the action; the consumed authorization is not retried. No other button is clicked. The mode does not sign in, accept consent or terms, enroll, buy, solve CAPTCHAs, use private APIs, or export session data. The default assisted mode remains available without a submit selector or authorization.

If the configured owner identity or eligibility value is absent or different, the request is saved as a local hold without filling or submitting the form. Verify the account, resolve enrollment or producer approval manually in the official UI, then use `form review` to explicitly clear the local hold and `form once` to retry. Use `form release` to release the held queue lease. Review records operator intent only; it cannot accept an agreement or establish platform eligibility. A visible login/session challenge or page redirect fails closed and attempts to release the lease.

The CLI prints a local pending/completion/hold notification and emits a terminal bell when attached to a TTY. No external notification service is used. For an already-issued HotLink or an authorized alternate destination, use the existing `complete`, `register`, or verified catalog workflow and copy the exact link from the official account. Those manual paths remain available when a generator does not expose a new result field.

No Mercado Livre partner endpoint or Hotmart generation contract is configured by this repository. The `createLicensedPartnerAdapter` interface accepts an injected transport only for a future officially provisioned contract and checks exact HTTPS origin, source, platform, and returned destination. It does not invent or call an endpoint. The existing automatic partner worker remains limited to documented AliExpress and Shopee routes.

## Catalog preload

Prepare a local JSON array. `verified: true` means the operator has checked the exact product/offer identity and confirmed the affiliate URL was issued to the account.

```json
[
  {
    "platform": "hotmart",
    "url": "https://hotmart.com/pt-br/products/course?off=offer123",
    "affiliateUrl": "https://go.hotmart.com/OWNER_ISSUED?ap=offer123",
    "label": "Example course",
    "offerId": "offer123",
    "verified": true
  }
]
```

```sh
node tools/affiliate-operator/cli.mjs catalog import ./verified-offers.json
node tools/affiliate-operator/cli.mjs catalog list
node tools/affiliate-operator/cli.mjs catalog register hotmart
```

Import validates the full file before writing. Duplicate sources, unsupported fields, invalid pairs, unverified rows, and conflicts with existing links fail without changing the catalog. The local catalog is stored under the operator data directory with owner-only permissions.

## Chromium assistant

1. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select `tools/affiliate-operator/extension`.
2. Copy the extension ID shown by Chromium. Start the local bridge with that exact ID set as `AFFILIATE_OPERATOR_EXTENSION_ID`; also provide the relevant platform token to the bridge process. The ID is public extension metadata, not an account credential.
3. Start the bridge: `node tools/affiliate-operator/bridge.mjs`.
4. Open a signed-in official Mercado Livre or Hotmart page and check the current platform terms and eligibility yourself. Enable the extension in its popup.
5. Enter the exact product/offer URL, or click **Use current official page URL**. Focus the product URL field in the platform's official generator, then click **Fill the focused field**. The assistant fills only that field; review and submit the official form yourself.
6. Copy the official result URL manually into the popup. Check the eligibility and terms boxes and register the pair. The local bridge validates and forwards the pair for operator review.

The extension does not scrape page content or infer whether a generated result corresponds to the source. The human operator must verify that association before registering it. If the official interface changes, requires a challenge, displays an agreement, or does not expose a normal focused text field, stop and use the platform's manual workflow. AliExpress and Shopee remain CLI-only manual workflows.

## Opt-in licensed partner worker

AliExpress and Shopee can use the site's existing documented affiliate API routes from a one-request local worker. This is separate from marketplace page automation: it uses the server-side partner credentials already configured for the site and never opens a marketplace page. The routes are fixed in code to `POST /api/affiliates/aliexpress` and `POST /api/affiliates/shopee/short-link`; no partner endpoint or credential is supplied by the worker. See the API Wiki for the exact request fields and server-side credential names.

The worker is disabled by default. In a terminal, explicitly enable one platform after checking the site's partner account authorization and terms:

```sh
node tools/affiliate-operator/cli.mjs worker enable shopee
node tools/affiliate-operator/cli.mjs worker once shopee
node tools/affiliate-operator/cli.mjs worker disable shopee
```

`worker enable` requires the owner confirmation phrase and stores only the selected platform in the owner-only settings file. Each `worker once` can claim at most one exact queue item. It sends that exact source URL to the documented API using a no-store request with redirects and ambient credentials disabled, validates the returned affiliate URL against the same platform allowlist, and completes the same lease. A failed generation attempts to release the lease. If completion fails, the existing lease remains for explicit operator reconciliation. Shopee's documented exact owner-issued fallback map may be returned when the official API is unavailable; the API response must still be successful and contain a valid Shopee URL.

This unattended path is limited to these two contracted partner routes. Mercado Livre and Hotmart use the separate operator-controlled one-shot form worker above; the worker requires a human to submit the official form. The extension continues to fill only the currently focused text field after a user click; it does not submit forms or read results. No sign-in, terms acceptance, enrollment, credential entry, cookies, CAPTCHA handling, purchases, or private marketplace endpoints are automated.

## Queue protocol expected by the worker

Requests are JSON `POST /api/affiliates/requests/` with `Authorization: Bearer <platform token>` and a platform value of `mercado-livre`, `hotmart`, `aliexpress`, or `shopee`.

- `{ "action": "claim", "platform": "hotmart" }` returns `{ "status": "claimed", "id": "...", "leaseToken": "...", "url": "...", "platform": "hotmart" }` or `{ "status": "empty" }`.
- `{ "action": "complete", "platform": "hotmart", "id": "...", "leaseToken": "...", "affiliateUrl": "..." }`
- `{ "action": "release" | "reject", "platform": "hotmart", "id": "...", "leaseToken": "..." }`
- `{ "action": "register", "platform": "hotmart", "url": "...", "affiliateUrl": "..." }`
- `{ "action": "revoke", "platform": "hotmart", "url": "..." }`

Successful operations return a 2xx JSON object. Platform tokens must be independently authorized by the backend. This local tool does not implement or replace the queue API.

## Tests

```sh
node --test tools/affiliate-operator/test/*.test.mjs tools/affiliate-operator/extension/tests/*.test.mjs
```

Tests use fictitious URLs/tokens and mocked `fetch`; they do not contact marketplace accounts or the website API.

Controlled form tests use deterministic local fake pages and selector fixtures. When Chromium is available, one test launches it against a local fake page; no real accounts or marketplace interaction are used.

Partner worker tests also verify the fixed documented endpoint paths, exact claimed source payload, no-store and redirect protections, explicit opt-in, and rejection of unavailable or cross-platform results. After an ambiguous claim or temporary 503, inspect the owner-only local claim state and do not retry until the bounded API lease has expired; successful completion/release removes the local claim file.
