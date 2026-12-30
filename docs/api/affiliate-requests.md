# Affiliate Request Queue API

`POST /api/affiliates/requests` is the single endpoint for public requests and
operator queue management. The feature is disabled until
`AFFILIATE_REQUESTS_ENABLED=true` and private Supabase service credentials are
configured. Public calls are intended after the existing platform resolver
returns unavailable.

## Public requests

Submit one known product URL:

```json
{
  "action": "submit",
  "platform": "shopee",
  "url": "https://shopee.com.br/product/123/456"
}
```

A pending response contains an opaque 256-bit capability. Save it locally and
send it back to poll. It is not a queue identifier and cannot be recovered if
lost.

```json
{
  "status": "pending",
  "token": "opaque-capability",
  "retryAfterSeconds": 30
}
```

An existing exact catalog mapping can resolve immediately:

```json
{
  "status": "ready",
  "affiliateUrl": "https://s.shopee.com.br/owner-issued"
}
```

Poll the capability with:

```json
{
  "action": "status",
  "token": "opaque-capability"
}
```

Public status is one of `pending`, `ready`, `unavailable`, `expired`, or
`disabled`. Status responses never disclose source URLs, platform names, queue
IDs, other submissions, or operator information. Requests are JSON only,
limited to 8 KiB, same-origin, rate limited, and returned with `no-store`.
Product and destination URLs must use HTTPS, match the selected platform, and
contain no credentials, fragment, sensitive query fields, or control chars.
Successful destinations must also match an issued-link format: Mercado Livre
`/sec/<code>` links or tracked product links with `matt_tool` or `matt_word`,
Shopee `s.shopee.com.br/<code>` short links or `/universal-link?af=<id>`,
Hotmart `go.hotmart.com/<code>` Hotlinks, and AliExpress `s.click.../e/<code>`
or `a.aliexpress.com/<code>` links. Plain product URLs, echoed sources, and
arbitrary paths are not reported as ready. Queue readback applies the same
provider-specific destination checks before returning `ready`.
Submissions use the shared application limit of 5 requests per 15 minutes.
Status checks allow 40 requests per 15 minutes per capability and 240 requests
per 15 minutes per trusted client. Both keys are hashed before storage. The
client limit prevents random capability probes from creating fresh buckets;
the per-capability limit prevents one leaked token from consuming a visitor's
whole budget. When a status check is limited, the generic response includes a
bounded `retryAfterSeconds` value. The endpoint never fetches customer URLs.

## Operator requests

Operator calls use `Authorization: Bearer <token>` with the server-side token
for the request's platform. There is no cookie or browser-session fallback.
Use a unique, randomly generated token of at least 32 characters for each
platform. A platform can accept new public queue submissions only when its own
token is present, at least 32 characters long, and contains no whitespace or
control characters. Configured platform tokens must be mutually distinct;
ambiguous configuration blocks new submissions and operator actions. Other
platform tokens may remain unset; this does not disable a platform with a
valid token. Missing or invalid credentials return the generic
`{ "status": "unavailable" }` response without writing a queue request.
Existing capability status checks continue to work when operator credentials
are absent, so already-issued capabilities can collect a completed result.
Authenticated operator requests are limited to 120 per token and platform per
15 minutes before any database work.

```text
AFFILIATE_OPERATOR_TOKEN_MERCADO_LIVRE
AFFILIATE_OPERATOR_TOKEN_HOTMART
AFFILIATE_OPERATOR_TOKEN_ALIEXPRESS
AFFILIATE_OPERATOR_TOKEN_SHOPEE
```

Configure only the platform tokens you can actively service. For example,
Shopee submissions require `AFFILIATE_OPERATOR_TOKEN_SHOPEE`; the Mercado
Livre, Hotmart, and AliExpress tokens can remain unset. Each configured value
must be a distinct random secret of at least 32 characters with no whitespace
or control characters. Do not enable the queue for a platform until its
operator is ready to claim and process requests.

All operator requests include `platform` and `action`:

| Action | Additional fields | Successful response |
| --- | --- | --- |
| `claim` | none | `{ "status": "claimed", "id", "leaseToken", "url", "platform" }` or `{ "status": "empty" }` |
| `complete` | `id`, `leaseToken`, `affiliateUrl` | `{ "status": "ready" }` |
| `release` | `id`, `leaseToken` | `{ "status": "pending" }` |
| `reject` | `id`, `leaseToken` | `{ "status": "unavailable" }` |
| `register` | `url`, `affiliateUrl` | `{ "status": "ready" }` |
| `revoke` | `url` | `{ "status": "unavailable" }` |

Example completion:

```json
{
  "action": "complete",
  "platform": "shopee",
  "id": "00000000-0000-4000-8000-000000000001",
  "leaseToken": "opaque-lease-capability",
  "affiliateUrl": "https://s.shopee.com.br/issued-by-owner"
}
```

Claim returns a high-entropy lease token once. Complete, release, and reject
must present the same token before the lease expires. Release returns the
request to the pending queue. Complete and register save the exact supplied
owner-issued URL; they do not alter or synthesize attribution. Revoke disables
the exact platform/source URL mapping and closes open requests for it.

## Expiry and limits

| Setting | Default | Valid range |
| --- | ---: | ---: |
| `AFFILIATE_REQUEST_TTL_HOURS` | 168 hours | 1–720 hours |
| `AFFILIATE_REQUEST_LEASE_SECONDS` | 300 seconds | 30–3600 seconds |
| `AFFILIATE_REQUEST_QUEUE_MAX` | 500 open requests per platform | 1–5000 |
| `AFFILIATE_REQUEST_PENDING_PER_CLIENT` | 5 open requests per client and platform | 1–20 |

Requests and leases are stored in private tables with RLS enabled and direct
client access revoked. Service-role-only Postgres functions serialize product
deduplication, claim work with `FOR UPDATE SKIP LOCKED`, and reject stale lease
tokens. Terminal queue history is kept for 30 days for expired status checks,
then lazily pruned on the next submission. Only token hashes are persisted.
