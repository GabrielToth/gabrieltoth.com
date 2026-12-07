/**
 * Next.js Middleware
 * Protects dashboard routes by validating sessions before route handlers execute
 * Redirects non-locale-prefixed dashboard URLs to locale-prefixed versions
 * Handles subdomain-based routing for app and admin
 *
 * Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 10.1, 10.2, 10.3, 10.4, 10.5
 */

import { authMiddleware } from "@/lib/middleware/auth-middleware"
import { getLocalizedUrl, getRouteKeyFromPath } from "@/lib/url-mapping"
import type { Locale } from "@/lib/i18n"
import { NextRequest, NextResponse } from "next/server"

const SUPPORTED_LOCALES = ["en", "pt-BR", "es", "de", "fr"]
const DEFAULT_LOCALE = "pt-BR"

const APP_SUBDOMAIN = "app"
const ADMIN_SUBDOMAIN = "admin"
const BASE_DOMAIN = "gabrieltoth.com"

/**
 * Public IPs allowed to reach admin.gabrieltoth.com.
 * Comma-separated. Empty means the admin host is closed to everyone.
 * With Cloudflare Tunnel, this can be empty since tunnel handles access.
 */
const ADMIN_ALLOWED_IPS = (process.env.ADMIN_ALLOWED_IPS || "")
    .split(",")
    .map(ip => ip.trim())
    .filter(Boolean)

/**
 * Check if Cloudflare Tunnel is being used (via CF-Connecting-IP or tunnel headers)
 */
function isCloudflareTunnel(request: NextRequest): boolean {
    // Cloudflare Tunnel adds these headers
    return (
        request.headers.get("cf-connecting-ip") !== null ||
        request.headers.get("cf-ray") !== null
    )
}

/**
 * Extract the subdomain from the request host
 */
function getSubdomain(host: string): string | null {
    const hostname = host.split(":")[0] // Remove port if present
    const parts = hostname.split(".")
    if (parts.length >= 3) {
        return parts[0]
    }
    return null
}

/**
 * Client IP as seen by the platform. With Cloudflare proxy off, Vercel
 * sets x-real-ip / x-forwarded-for to the visitor's real public IP.
 */
function getClientIp(request: NextRequest): string {
    const forwarded = request.headers.get("x-forwarded-for")
    const first = forwarded?.split(",")[0]?.trim()
    return first || request.headers.get("x-real-ip") || ""
}

function adminAccessDenied(): NextResponse {
    return new NextResponse("Not found", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
    })
}

/**
 * Check if the request is on a specific subdomain
 */
function isSubdomain(host: string, subdomain: string): boolean {
    return getSubdomain(host) === subdomain
}

/**
 * Get the base domain for cookie sharing
 */
function _getCookieDomain(): string {
    return `.${BASE_DOMAIN}`
}

/**
 * Get the preferred locale from the request Accept-Language header
 */
function getPreferredLocale(request: NextRequest): string {
    const acceptLanguage = request.headers.get("accept-language") || ""
    for (const locale of SUPPORTED_LOCALES) {
        if (acceptLanguage.includes(locale)) {
            return locale
        }
    }
    return DEFAULT_LOCALE
}

/**
 * Middleware to protect dashboard routes and handle subdomain routing
 * Validates sessions before allowing access to protected routes.
 *
 * Subdomain routing:
 * - app.gabrieltoth.com → dashboard routes
 * - admin.gabrieltoth.com → admin telemetry + admin API
 * - www.gabrieltoth.com → main site (redirects dashboard/admin to subdomains)
 */
export async function middleware(request: NextRequest) {
    const pathname = request.nextUrl.pathname
    const host = request.headers.get("host") || ""
    const search = request.nextUrl.search

    // Extract locale from path or cookie
    const localeMatch = pathname.match(/^\/([a-z]{2}(-[A-Z]{2})?)(\/|$)/)
    const localeFromPath = localeMatch?.[1]
    const locale =
        localeFromPath ||
        request.cookies.get("locale")?.value ||
        getPreferredLocale(request)

    // =========================================================================
    // APP SUBDOMAIN: app.gabrieltoth.com
    // =========================================================================
    if (isSubdomain(host, APP_SUBDOMAIN)) {
        // Root path → redirect to locale-prefixed dashboard
        if (pathname === "/") {
            return NextResponse.redirect(
                new URL(`/${locale}/dashboard${search}`, request.url),
                { status: 308 }
            )
        }

        // Non-locale dashboard paths → redirect to locale-prefixed
        if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
            const newPath = `/${locale}${pathname}${search}`
            return NextResponse.redirect(new URL(newPath, request.url), {
                status: 308,
            })
        }

        // Locale-prefixed dashboard routes → auth check
        const isLocaleDashboard =
            /^\/[a-z]{2}(-[A-Z]{2})?\/dashboard(\/|$)/.test(pathname)
        if (isLocaleDashboard) {
            // Admin routes on app subdomain → redirect to admin subdomain
            if (
                /\/dashboard\/(admin-telemetry|privacy-queue)(\/|$)/.test(
                    pathname
                )
            ) {
                return NextResponse.redirect(
                    new URL(
                        `https://${ADMIN_SUBDOMAIN}.${BASE_DOMAIN}${pathname}${search}`
                    ),
                    { status: 308 }
                )
            }
            const authResponse = await authMiddleware(request, pathname)
            if (authResponse) {
                return authResponse
            }
        }

        // Other paths on app subdomain → redirect to main site
        // (except API routes and locale-prefixed paths)
        const isApiRoute = pathname.startsWith("/api/")
        const isLocalePath = /^\/[a-z]{2}(-[A-Z]{2})?(\/|$)/.test(pathname)
        if (!isApiRoute && !isLocalePath) {
            return NextResponse.redirect(
                new URL(`https://www.${BASE_DOMAIN}${pathname}${search}`),
                { status: 308 }
            )
        }

        return NextResponse.next()
    }

    // =========================================================================
    // ADMIN SUBDOMAIN: admin.gabrieltoth.com
    // With Cloudflare Tunnel: tunnel handles access control
    // Without tunnel: check ADMIN_ALLOWED_IPS
    // =========================================================================
    if (isSubdomain(host, ADMIN_SUBDOMAIN)) {
        const isTunnel = isCloudflareTunnel(request)
        const ipAllowed = ADMIN_ALLOWED_IPS.includes(getClientIp(request))

        // Allow if tunnel is active OR IP is in allowlist
        // Block if neither condition is met
        if (!isTunnel && !ipAllowed) {
            return adminAccessDenied()
        }

        // Root path → redirect to admin telemetry
        if (pathname === "/") {
            return NextResponse.redirect(
                new URL(
                    `/${locale}/dashboard/admin-telemetry${search}`,
                    request.url
                ),
                { status: 308 }
            )
        }

        // Admin telemetry routes → auth check
        const isAdminRoute =
            /^\/[a-z]{2}(-[A-Z]{2})?\/dashboard\/admin-telemetry(\/|$)/.test(
                pathname
            ) ||
            /^\/[a-z]{2}(-[A-Z]{2})?\/dashboard\/privacy-queue(\/|$)/.test(
                pathname
            )

        if (isAdminRoute) {
            const authResponse = await authMiddleware(request, pathname)
            if (authResponse) {
                return authResponse
            }
            return NextResponse.next()
        }

        // Admin API routes → pass through (protected by secret)
        if (pathname.startsWith("/api/admin/")) {
            return NextResponse.next()
        }

        // Other paths on admin subdomain → redirect to admin telemetry
        return NextResponse.redirect(
            new URL(
                `/${locale}/dashboard/admin-telemetry${search}`,
                request.url
            ),
            { status: 308 }
        )
    }

    // =========================================================================
    // MAIN SITE: www.gabrieltoth.com / gabrieltoth.com
    // Admin UI and admin APIs exist only on the admin host.
    // =========================================================================
    if (
        pathname.startsWith("/api/admin") ||
        /\/dashboard\/(admin-telemetry|privacy-queue)(\/|$)/.test(pathname)
    ) {
        return adminAccessDenied()
    }

    // Dashboard routes on main site → redirect to app subdomain
    if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
        const newPath = `/${locale}${pathname}${search}`
        return NextResponse.redirect(
            new URL(`https://${APP_SUBDOMAIN}.${BASE_DOMAIN}${newPath}`),
            { status: 308 }
        )
    }

    // Locale-prefixed dashboard routes on main site → redirect to app subdomain
    const isLocaleDashboard = /^\/[a-z]{2}(-[A-Z]{2})?\/dashboard(\/|$)/.test(
        pathname
    )
    if (isLocaleDashboard) {
        return NextResponse.redirect(
            new URL(
                `https://${APP_SUBDOMAIN}.${BASE_DOMAIN}${pathname}${search}`
            ),
            { status: 308 }
        )
    }

    // Redirect mismatched route slugs (e.g. /pt-BR/acerca-de-mi -> /pt-BR/quem-sou-eu)
    const pathSegments = pathname.split("/").filter(Boolean)
    if (pathSegments.length >= 2) {
        const requestLocale = pathSegments[0] as Locale
        if (SUPPORTED_LOCALES.includes(requestLocale)) {
            const slug = pathSegments.slice(1).join("/")
            const routeKey = getRouteKeyFromPath(slug)
            const expectedSlug = getLocalizedUrl(routeKey, requestLocale)
            if (expectedSlug && slug !== expectedSlug) {
                const redirectUrl = `/${requestLocale}/${expectedSlug}${search}`
                return NextResponse.redirect(
                    new URL(redirectUrl, request.url),
                    { status: 308 }
                )
            }
        }
    }

    return NextResponse.next()
}

/**
 * Middleware configuration
 * Matches all paths to handle subdomain routing
 */
export const config = {
    matcher: [
        // Match all paths
        "/((?!_next/static|_next/image|favicon.ico).*)",
    ],
}
