# Hotmart Hotlink allowlist

`POST /api/affiliates/hotmart`

## What this does

Accepts a public Hotmart product URL, normalizes it locally, and returns the Hotlink an operator already stored for that product.

The pasted URL is never fetched. Nothing is appended to it. The route does not create a `go.hotmart.com` link and does not apply a tracking code. Hotmart only issues an account-specific Hotlink after the owner is an approved affiliate, and no public API resolves an arbitrary product URL to that Hotlink.

## Required data

Set the server-only variable `HOTMART_AFFILIATE_LINKS` to a JSON object. Values must be Hotlinks copied from Hotmart after affiliation is approved. Keys are either a product URL or `slug:<product-slug>`.

```
HOTMART_AFFILIATE_LINKS={"https://hotmart.com/pt-br/products/example-course":"https://go.hotmart.com/ISSUED"}
```

Product URLs are stored as `https://hotmart.com/products/<slug>`. `www`, `pay.hotmart.com`, locale prefixes, and query strings are ignored during matching. A `slug:` key matches that product slug directly.

This repository ships no product entries. Until the variable contains at least one valid pair, the route fails closed with `503` and `code: "not_configured"`. An unparsable map or a value that is not an `https` URL on `go.hotmart.com` or `hotmart.com` returns `503` with `code: "invalid_config"`. A recognized Hotmart product that is not in the map returns `404`.

## Request

```
POST /api/affiliates/hotmart
Content-Type: application/json

{ "url": "https://hotmart.com/pt-br/products/example-course?off=abc123" }
```

No session and no CSRF token. The handler does not write state.

## Response

`200`

```json
{
  "success": true,
  "data": {
    "affiliateUrl": "https://go.hotmart.com/ISSUED",
    "productSlug": "example-course",
    "source": "operator_allowlist"
  }
}
```

`affiliateUrl` is the stored Hotlink unchanged.

## Errors

| Status | Code | When |
| --- | --- | --- |
| 400 | `invalid_url`, `unsupported_host`, `unrecognized_product`, `invalid_json`, `invalid_body`, `url_type`, `unexpected_field`, `invalid_content_type` | Body or URL cannot be used |
| 403 | `forbidden` | Empty user agent, or declared body above 2 MB |
| 404 | `not_found` | Product is valid but not in the allowlist |
| 429 | `rate_limited` | Shared IP rate limit exceeded |
| 503 | `not_configured`, `invalid_config` | Allowlist is missing, empty, or invalid |

Error bodies are `{ "success": false, "error": "...", "code": "...", "field"?: "..." }` and do not include stack traces.

## Attack matrix

Applicable: 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 18, 19, 20.

Skipped: 1 (public), 11 (no state change), 12 (no stored mutation), 16 (no credits), 17 (no per-user id), 21 (exact map read, no secret comparison).
