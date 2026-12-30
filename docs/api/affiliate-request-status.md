# Affiliate request status

The public affiliates page first uses the platform's existing link-generation or owner-issued mapping flow. Only an explicit unavailable or missing-configuration result for a valid product URL may then use this same-origin request endpoint. Invalid URLs, account pages, invalid configuration, upstream rejections, generic permission failures, CSRF failures, and rate-limited responses must not be queued. The catalog service remains responsible for confirming product eligibility before a request is accepted.

The request endpoint is optional and is not part of the public affiliate lookup routes. Until it is deployed and configured, the page treats `404` or `503` as disabled and does not claim that a request was accepted.

The browser uses the canonical same-origin URL `/api/affiliates/requests/` so production `trailingSlash` settings do not redirect a POST. The endpoint requires a same-origin `Origin` header for public submit and status actions; browser `fetch` supplies it automatically. The exact JSON contract below does not include a CSRF token, and the client must not add extra fields.

The direct Hotmart lookup can match an exact owner-verified producer alias from the server-only offer catalog without fetching that URL. The page may ask the request service to recheck a valid public Hotmart product only when lookup returns `404` with `code: "not_found"`, or `503` with `code: "not_configured"` because the legacy allowlist is unset. Unknown external aliases are never queued. `invalid_config`, inactive offers, ambiguous offers, enrollment requirements, invalid input, and rate limits must not be queued.

The browser checks each returned destination against the platform's issued-link shape before displaying it. Mercado Livre accepts an official `/sec/<token>` URL or a tracked product URL with `matt_tool` or `matt_word`; a plain product listing is not an affiliate result. Hotmart accepts only a token path on `go.hotmart.com`. Shopee direct lookup uses the `shortLink` response field and accepts an issued `s.shopee.com.br/<token>` or `/universal-link?af=<id>` URL. AliExpress uses the `affiliateUrl` response field and accepts only `s.click.aliexpress.com/e/<token>` or `a.aliexpress.com/<token>`. Queue `ready` responses use `affiliateUrl` for all platforms and receive the same destination checks. The `mercadolivre.com` host used for issued `/sec/` links is kept separate from the product-source rules and is never treated as a Hotmart alias.

## Submit

`POST /api/affiliates/requests` with JSON:

```json
{
  "action": "submit",
  "platform": "aliexpress",
  "url": "https://www.aliexpress.com/item/1005001234567890.html"
}
```

Allowed platform values are `mercado-livre`, `hotmart`, `aliexpress`, and `shopee`. The request URL must be a valid public product URL for that platform, not a platform account or profile page.

The service may respond with `{"status":"pending","token":"opaque-token","retryAfterSeconds":5}` when it accepts a product for processing. `unavailable`, `expired`, and `disabled` are terminal states. Acceptance does not guarantee that a link will become available or that a purchase will earn a commission.

## Check status

Send the opaque token in the JSON body. Do not put it in the URL, browser storage, rendered markup, analytics, or logs.

```json
{
  "action": "status",
  "token": "opaque-token"
}
```

The response is `{"status":"pending","token":"opaque-token","retryAfterSeconds":5}`, `{"status":"ready","affiliateUrl":"https://..."}`, or one of the terminal states. The client must validate a ready URL as HTTPS and confirm that it belongs to the expected official affiliate destination for the selected platform before displaying it.

The client honors each server-provided `retryAfterSeconds` without polling early, polls for a bounded period, and lets the user resume status checks after a timeout without submitting a duplicate request. The opaque token stays in memory and is never persisted. The client supports cancellation, sends no affiliate credentials, and performs no platform API call directly.
