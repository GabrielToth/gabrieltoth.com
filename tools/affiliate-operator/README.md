# Local Affiliate Operator Toolkit

This directory contains a Node 24 operator CLI, a loopback-only browser bridge, and an optional Chromium assistant. It handles owner-approved exact product/offer URL pairs for Mercado Livre, Hotmart, AliExpress, and Shopee. It does not generate or guess an affiliate URL.

The tool expects the separately owned same-origin endpoint `POST /api/affiliates/requests`. That queue route is not present in this checkout yet. Queue commands and bridge registration will work after the backend owner ships the protocol described below; local validation and tests use fictitious fixtures only.

## Safety model

- Source and affiliate URLs must use HTTPS on an explicit platform host allowlist. Cross-platform pairs, credentials, ports, fragments, control characters, and oversized URLs are rejected.
- The CLI calls only the exact `https://www.gabrieltoth.com`, `https://gabrieltoth.com`, `http://localhost:3000`, or `http://127.0.0.1:3000` origin and fixed `/api/affiliates/requests` path. Redirects are rejected.
- Per-platform bearer tokens come only from `AFFILIATE_OPERATOR_TOKEN_MERCADO_LIVRE`, `AFFILIATE_OPERATOR_TOKEN_HOTMART`, `AFFILIATE_OPERATOR_TOKEN_ALIEXPRESS`, and `AFFILIATE_OPERATOR_TOKEN_SHOPEE`. They are not saved in settings, written to logs, or accepted as command-line arguments.
- Claim lease tokens are stored in an owner-only (`0600`) local file. Claims older than 30 minutes cannot complete; release or reject them instead.
- Register, revoke, and complete require an interactive confirmation phrase. These confirmations record operator intent, not platform eligibility or terms acceptance.
- Catalog import is local and requires `verified: true` for each exact source and owner-issued link pair. Publishing a catalog is a separate interactive action.
- The Chromium assistant stays disabled unless manually enabled. It has no content script or background page observer. It reads the current tab URL only after a click, fills only the currently focused text field after a confirmation, and never submits a form. The operator manually copies the official link result back into the popup.
- The browser bridge binds to `127.0.0.1:4317`, rejects all origins except the exact local extension ID, and keeps API bearer tokens in the Node process. The bridge accepts only explicit operator-approved pairs and does not fetch platform pages.
- The tool blocks on unsupported or changed pages, invalid URLs, login/challenge pages where detected by the operator, unverified eligibility, or unreviewed terms. It does not accept agreements, make purchases, copy cookies/session state, call private endpoints, bypass controls, or perform unattended DOM actions.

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

This unattended path is limited to these two contracted partner routes. Mercado Livre and Hotmart stay owner-confirmed/manual because this toolkit has no approved automated generation contract for them. The extension continues to fill only the currently focused text field after a user click; it does not submit forms or read results. No sign-in, terms acceptance, enrollment, credential entry, cookies, CAPTCHA handling, purchases, or private marketplace endpoints are automated.

## Queue protocol expected by the worker

Requests are JSON `POST /api/affiliates/requests` with `Authorization: Bearer <platform token>` and a platform value of `mercado-livre`, `hotmart`, `aliexpress`, or `shopee`.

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

Partner worker tests also verify the fixed documented endpoint paths, exact claimed source payload, no-store and redirect protections, explicit opt-in, and rejection of unavailable or cross-platform results.
