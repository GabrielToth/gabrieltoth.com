# Hotmart Hotlink allowlist

`POST /api/affiliates/hotmart`

## What this does

Accepts a public Hotmart product URL, normalizes it locally, and returns the Hotlink an operator already stored for that product.

The pasted URL is never fetched. Nothing is appended to it. The route does not create a `go.hotmart.com` link and does not apply a tracking code. Hotmart only issues an account-specific Hotlink after the owner is an approved affiliate, and no public API resolves an arbitrary product URL to that Hotlink.

## Required data

Set the server-only variable `HOTMART_AFFILIATE_LINKS` to a JSON object. Values must be Hotlinks copied from Hotmart after affiliation is approved. Keys are either a product URL or `slug:<product-slug>`.

```
HOTMART_AFFILIATE_LINKS={"https://hotmart.com/pt-br/products/example-course":"https://go.hotmart.com/B12345678A"}
```

Product URLs are stored as `https://hotmart.com/products/<slug>`. `www`, `pay.hotmart.com`, locale prefixes, and query strings are ignored during matching. A `slug:` key matches that product slug directly.

This repository ships no product entries. Until the variable contains at least one valid pair, the route fails closed with `503` and `code: "not_configured"`. Every map value must be an owner-issued HotLink on `https://go.hotmart.com/<hotlink-id>`; ordinary product, sales, marketplace, and checkout pages are invalid destinations, even when they contain a `src` parameter. An unparsable map or invalid destination returns `503` with `code: "invalid_config"`. A recognized Hotmart product that is not in the map returns `404`.

## Offline product and offer catalog

The public endpoint uses `HOTMART_AFFILIATE_CATALOG` when it is configured. The catalog is server-only and can be supplied directly from the normalized JSON printed by `scripts/hotmart-catalog.mjs normalize`. When catalog mode is absent, the endpoint retains the existing `HOTMART_AFFILIATE_LINKS` behavior and response. A configured catalog is authoritative for runtime lookups: pending or absent products/offers return `not_found` for queue handling, while inactive, ambiguous, or not-affiliated products are blocked. These results never fall through to a product-only legacy mapping, which could select a different offer.

The catalog is a JSON object with `version: 1`, explicit `externalHosts`, and registered products. Every product binds explicitly owner-verified input aliases to a product id and slug, records affiliation state, and contains offers with their own offer identifiers and explicitly owner-verified aliases. Each offer has one or more exact owner-verified links and owner-verified link aliases. Offer aliases match Hotmart's `off` query value. Product aliases can be exact URLs or `slug:<product-slug>` keys. Offer parameters are retained during URL matching; non-`off` query parameters and fragments require an exact registered product alias. No offer is inferred when multiple offers exist.

```json
{
  "version": 1,
  "externalHosts": ["producer.example"],
  "products": [
    {
      "productId": "product-1",
      "slug": "example-course",
      "aliases": [
        {
          "value": "https://hotmart.com/products/example-course",
          "ownerVerified": true
        }
      ],
      "affiliationStatus": "approved",
      "offers": [
        {
          "offerId": "offer-basic",
          "aliases": [{ "value": "abc123", "ownerVerified": true }],
          "status": "active",
          "links": [
            {
              "url": "https://go.hotmart.com/REPLACE_WITH_OWNER_ISSUED_HOTLINK_123456",
              "aliases": [],
              "kind": "standard",
              "status": "active",
              "ownerVerified": true
            },
            {
              "url": "https://producer.example/course/sales",
              "aliases": [],
              "kind": "sales_page",
              "status": "active",
              "ownerVerified": true,
              "issuedHotlinkUrl": "https://go.hotmart.com/REPLACE_WITH_OWNER_ISSUED_HOTLINK_123456"
            }
          ]
        }
      ]
    }
  ]
}
```

Supported link kinds are `standard`, `producer_alternative`, `dynamic_destination`, `sales_page`, `marketplace`, and `checkout`. Every link must use HTTPS and set `ownerVerified: true`; `dynamic_destination` also requires `dynamicDestinationAuthorized: true`, and `producer_alternative` requires `producerAlternativeAuthorized: true`. `sales_page`, `marketplace`, and `checkout` entries describe approved source URLs and are never returned as affiliate results. Map each source entry with `issuedHotlinkUrl` to the exact `url` of one active or inactive Hotlink record inside the same offer. The target record must have kind `standard`, `producer_alternative`, or `dynamic_destination`, be owner-verified, and use `https://go.hotmart.com/<single-hotlink-id>`; dynamic and alternative targets also require their corresponding authorization flag. Missing, duplicate, mismatched, inactive, or unverified targets fail closed. A direct external destination or alias can be retained for matching, but it is never returned as `affiliateUrl` by itself.

The URL shown above is a replacement placeholder, not a live Hotlink. Replace both occurrences only with the exact Hotlink copied from the owner's Hotmart account. The resolver never invents a label, appends a tracking value, fetches aliases, or follows destinations. External source URLs are accepted only on explicitly listed `externalHosts` and are matched exactly. Operators should list only producer hosts they have verified and are authorized to use.

Product affiliation states are `approved`, `pending`, and `not_affiliated`; offer and link states are `active` or `inactive`. The resolver returns `pending` for pending affiliation or an unregistered offer, `enrollment_required` for a product with no affiliation, and `no_match`, `inactive`, or `ambiguous` when appropriate. These are operator queue states; they do not trigger enrollment or terms acceptance. Multiple active links for one offer are ambiguous unless the request exactly matches a registered link URL or alias. Duplicate product, offer, or link aliases invalidate the full catalog.

Validate or print a normalized import offline with Node 24.13.0 or newer. The tool reads only the named local JSON file and never calls Hotmart or follows its URLs:

```sh
node scripts/hotmart-catalog.mjs validate ./hotmart-catalog.json
node scripts/hotmart-catalog.mjs normalize ./hotmart-catalog.json
```

`validate` prints counts only. `normalize` prints catalog JSON that the runtime can consume directly. There are no sample owner links in the repository; replace placeholders only with links issued to the owner.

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
    "affiliateUrl": "https://go.hotmart.com/B12345678A",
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
| 404 | `not_found` | Product, offer, or exact source-to-issued-Hotlink mapping is unavailable |
| 409 | `inactive_offer`, `ambiguous_offer`, `enrollment_required` | Catalog selection is blocked and cannot safely resolve to one active authorized offer |
| 429 | `rate_limited` | Shared IP rate limit exceeded |
| 503 | `not_configured`, `invalid_config` | Allowlist is missing, empty, or invalid |

Error bodies are `{ "success": false, "error": "...", "code": "...", "field"?: "..." }` and do not include stack traces.

## Attack matrix

Applicable: 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 18, 19, 20.

Skipped: 1 (public), 11 (no state change), 12 (no stored mutation), 16 (no credits), 17 (no per-user id), 21 (exact map read, no secret comparison).
