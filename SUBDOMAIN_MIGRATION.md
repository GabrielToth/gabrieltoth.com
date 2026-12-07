# Subdomain Separation Implementation

## Overview

This document describes the implementation of subdomain-based routing for the gabrieltoth.com platform.

## Architecture

### Subdomains

- **www.gabrieltoth.com** - Main site (landing pages, blog, public content)
- **app.gabrieltoth.com** - User dashboard (app.gabrieltoth.com/{locale}/dashboard/*)
- **admin.gabrieltoth.com** - Admin panel (admin.gabrieltoth.com/{locale}/dashboard/admin-telemetry)

### Middleware Routing

The middleware (`middleware.ts`) handles host-based routing:

1. **app.gabrieltoth.com**: 
   - `/` → `/{locale}/dashboard`
   - `/dashboard/*` → `/{locale}/dashboard/*`
   - Other paths → redirect to `www.gabrieltoth.com`

2. **admin.gabrieltoth.com**:
   - `/` → `/{locale}/dashboard/admin-telemetry`
   - `/dashboard/admin-telemetry/*` → auth check
   - `/api/admin/*` → pass through (protected by secret)
   - Other paths → redirect to `/{locale}/dashboard/admin-telemetry`

3. **www.gabrieltoth.com**:
   - `/dashboard/*` → redirect to `app.gabrieltoth.com/{locale}/dashboard/*`
   - `/{locale}/dashboard/*` → redirect to `app.gabrieltoth.com/{locale}/dashboard/*`
   - Other paths → normal site routing

### Cookie Sharing

Session cookies are configured with `domain: ".gabrieltoth.com"` to share authentication across subdomains:

- `auth_session` - Main session cookie (30 days)
- `remember_me_token` - Remember me token (30 days)
- `registration_session_id` - Registration flow session (30 minutes)

This allows users to log in on one subdomain and stay authenticated across all others.

### OAuth Callbacks

OAuth callbacks remain on the main domain (`www.gabrieltoth.com`) to avoid breaking existing provider configurations. After OAuth completion, users are redirected to the appropriate subdomain.

### Environment Variables

No new environment variables are required. The implementation uses:

- `NEXT_PUBLIC_APP_URL` - Main site URL (for OAuth callbacks)
- `ADMIN_SECRET_KEY` - Admin API authentication
- `PRIVACY_ADMIN_SECRET` - Privacy admin authentication

## Deployment Checklist

### Cloudflare DNS

Add CNAME records:

```
app.gabrieltoth.com    CNAME    cname.vercel-dns.com
admin.gabrieltoth.com  CNAME    cname.vercel-dns.com
```

Ensure SSL/TLS is set to **Full (strict)** mode.

### Vercel Domains

Add domains in Vercel project settings:

1. `app.gabrieltoth.com`
2. `admin.gabrieltoth.com`

Both should point to the same deployment.

### Testing

1. Verify `www.gabrieltoth.com` serves the main site
2. Verify `app.gabrieltoth.com` redirects to dashboard
3. Verify `admin.gabrieltoth.com` redirects to admin telemetry
4. Test login flow across subdomains
5. Test OAuth callbacks
6. Test admin API authentication

## Security Considerations

### Cloudflare Tunnel (Recommended)

For maximum security, use Cloudflare Tunnel to restrict admin access to specific machines:

1. **Zero Trust → Networks → Tunnels** → Create tunnel
2. Install `cloudflared` on admin machine
3. Configure DNS: `admin.gabrieltoth.com` → tunnel
4. Middleware detects tunnel via `cf-connecting-ip` header

### IP Allowlist (Alternative)

Set `ADMIN_ALLOWED_IPS` environment variable with comma-separated public IPs:

```
ADMIN_ALLOWED_IPS=203.0.113.1,198.51.100.2
```

Empty value closes admin to everyone.

- Session cookies use `HttpOnly`, `Secure`, and `SameSite=Lax`
- Admin routes require valid session + secret token
- OAuth state is HMAC-signed to prevent CSRF
- API routes validate CSRF tokens for state-changing operations

## Rollback Plan

If issues arise:
1. Remove `admin` CNAME from Cloudflare DNS
2. Remove `admin.gabrieltoth.com` domain from Vercel
3. Revert middleware changes
4. Session cookies will continue working on main domain
