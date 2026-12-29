# Affiliate request status

The public affiliates page first uses the platform's existing link-generation or owner-issued mapping flow. Only an explicit unavailable or missing-configuration result for a valid product URL may then use this same-origin request endpoint. Invalid URLs, account pages, invalid configuration, upstream rejections, generic permission failures, CSRF failures, and rate-limited responses must not be queued. The catalog service remains responsible for confirming product eligibility before a request is accepted.

The request endpoint is optional and is not part of the public affiliate lookup routes. Until it is deployed and configured, the page treats `404` or `503` as disabled and does not claim that a request was accepted.

The page may ask the catalog to recheck Hotmart products only after the existing Hotmart lookup returns `not_found` or `not_configured`. An `invalid_config` response is an operator configuration problem and must not be queued.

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

The client polls only for a bounded period, keeps the request token in memory, and supports cancellation. It sends no affiliate credentials and performs no platform API call directly.
