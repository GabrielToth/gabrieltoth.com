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
 * Optional public IP allowlist for admin.gabrieltoth.com.
 * Enforced only when ADMIN_IP_ALLOWLIST_ENABLED is exactly "true", so a stale
 * ADMIN_ALLOWED_IPS value left in the environment cannot lock the host out.
 * Admin data stays protected by the owner secret on /api/admin/*.
 */
const ADMIN_IP_ALLOWLIST_ENABLED =
    process.env.ADMIN_IP_ALLOWLIST_ENABLED === "true"

const ADMIN_ALLOWED_IPS = (process.env.ADMIN_ALLOWED_IPS || "")
    .split(",")
    .map(ip => ip.trim())
    .filter(Boolean)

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
 * Auth screen segment names across every shipped locale.
 * These must stay reachable on the admin host, otherwise the login redirect
 * loops back into the protected route and the owner can never sign in.
 */
const AUTH_SEGMENTS = new Set([
    "login",
    "signin",
    "register",
    "forgot-password",
    "reset-password",
    "auth",
    "entrar",
    "registrar",
    "registrarse",
    "registrieren",
    "connexion",
    "anmelden",
    "s-inscrire",
    "iniciar-sesion",
])

function isAuthPath(pathname: string): boolean {
    const segments = pathname.split("/").filter(Boolean)
    const hasLocale = /^[a-z]{2}(-[A-Z]{2})?$/.test(segments[0] || "")
    const first = hasLocale ? segments[1] : segments[0]
    return Boolean(first && AUTH_SEGMENTS.has(first))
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
 * - admin.gabrieltoth.com → admin telemetry + admin API (auth protected)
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
    // Opt-in IP allowlist, then session auth on admin routes
    // =========================================================================
    if (isSubdomain(host, ADMIN_SUBDOMAIN)) {
        // The allowlist is opt-in. When enabled it must contain the client IP.
        const ipAllowed =
            !ADMIN_IP_ALLOWLIST_ENABLED ||
            ADMIN_ALLOWED_IPS.includes(getClientIp(request))

        if (!ipAllowed) {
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

        // API routes → pass through (admin APIs are protected by secret)
        if (pathname.startsWith("/api/")) {
            return NextResponse.next()
        }

        // Auth screens → pass through so the owner can sign in
        if (isAuthPath(pathname)) {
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
