# ADR-001: Private Affiliate Request Queue

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

The site must let a visitor submit a supported product URL when an existing
resolver has no owner-issued commission link. Affiliate links are account
specific, so the service must not invent links or expose operator credentials.
Queue contents and request capabilities must remain private.

## Decision

Use one same-origin JSON `POST /api/affiliates/requests` endpoint for public
submission/status and authenticated operator actions. Persist exact source to
affiliate URL mappings and a bounded queue in Supabase Postgres. Enable RLS,
revoke client-role table/function access, and grant the server service role
only. Use atomic database functions for deduplication, queue caps, claims,
leases, completion, release, rejection, registration, and revocation.

Each public request and operator lease uses a 256-bit random opaque capability.
Only a SHA-256 digest is stored. Operators use distinct per-platform bearer
secrets kept server-side. All product URLs are validated locally, and no
customer URL is fetched. Exact owner-issued destinations are stored and
returned unchanged.

The feature stays disabled unless explicitly enabled. Requests expire after a
configurable duration; operator claims use shorter expiring leases.

## Consequences

- The public API can disclose only whether one capability is pending, ready,
  unavailable, expired, or disabled.
- Existing page flows and provider integrations remain independent; callers
  submit only after an existing resolver reports no link.
- Deployments must apply the migration, configure server-only credentials and
  platform operator tokens, then opt in.
- Operators need to retain a claim lease token until completing, releasing, or
  rejecting that item. A lost lease expires and the item becomes claimable
  again.
