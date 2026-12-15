/**
 * Twitter/X OAuth 1.0a Authorize Endpoint
 *
 * GET  /api/oauth/authorize/twitter  → browser redirect flow used by the dashboard
 * POST /api/oauth/authorize/twitter  → JSON flow returning { authorizationUrl }
 *
 * Flow:
 *   1. POST https://api.twitter.com/oauth/request_token (HMAC-SHA1 signed)
 *   2. Seal the request-token secret + user binding into an HttpOnly cookie
 *   3. Redirect the user to https://api.twitter.com/oauth/authenticate
 *
 * The callback URL is fixed at app registration, so the OAuth session is kept
 * in an encrypted, short-lived cookie instead of a query `state` parameter.
 *
 * NOTE: OAuth 2.0 PKCE is not available for apps created in the new
 * X Developer Console (console.x.com). OAuth 1.0a is used instead.
 */

import { getServerSession } from "@/lib/auth/get-server-session"
import { createLogger } from "@/lib/logger"
import {
    resolveOAuthLocale,
    sanitizeRedirectPath,
} from "@/lib/oauth/redirect-safety"
import { rateLimitByKey } from "@/lib/rate-limit"
import { getTwitterConfig } from "@/lib/twitter"
import {
    TWITTER_OAUTH_COOKIE,
    TWITTER_OAUTH_COOKIE_MAX_AGE_SECONDS,
    sealTwitterOAuthSession,
} from "@/lib/twitter/oauth-session"
import { TwitterOAuth1Service } from "@/lib/twitter/oauth1-service"
import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"

const logger = createLogger("TwitterAuthorizeEndpoint")

interface BeginResult {
    authorizationUrl: string
    cookieValue: string
    locale: string
}

async function setSessionCookie(
    response: NextResponse,
    cookieValue: string
): Promise<NextResponse> {
    response.cookies.set({
        name: TWITTER_OAUTH_COOKIE,
        value: cookieValue,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: TWITTER_OAUTH_COOKIE_MAX_AGE_SECONDS,
    })
    return response
}

async function beginTwitterAuthorization(
    request: NextRequest,
    localeInput: unknown,
    redirectToInput: unknown
): Promise<
    | { kind: "unauthorized" }
    | { kind: "rate_limited" }
    | { kind: "ok"; result: BeginResult }
> {
    const session = await getServerSession(request)
    if (!session?.user?.id) {
        return { kind: "unauthorized" }
    }
    const userId = session.user.id

    const rateLimitResult = await rateLimitByKey(
        `oauth:authorize:twitter:${userId}`
    )
    if (!rateLimitResult.success) {
        return { kind: "rate_limited" }
    }

    const locale = resolveOAuthLocale(localeInput)
    const redirectTo = sanitizeRedirectPath(redirectToInput) || undefined

    const config = getTwitterConfig()
    const oauthService = new TwitterOAuth1Service(config)
    await oauthService.initialize()

    // Step 1: request token (signed with the registered callback URL)
    const requestToken = await oauthService.getRequestToken()

    // Step 2: seal the pending session into an encrypted cookie
    const cookieValue = sealTwitterOAuthSession({
        userId,
        oauthToken: requestToken.oauthToken,
        oauthTokenSecret: requestToken.oauthTokenSecret,
        locale,
        redirectTo,
        nonce: crypto.randomBytes(16).toString("hex"),
        iat: Date.now(),
    })

    // Step 3: authorization URL
    const authorizationUrl = oauthService.generateAuthorizationUrl(
        requestToken.oauthToken
    )

    logger.info("Twitter/X OAuth 1.0a authorization started", {
        userId,
        locale,
        hasRedirectTo: Boolean(redirectTo),
    })

    return {
        kind: "ok",
        result: { authorizationUrl, cookieValue, locale },
    }
}

/**
 * GET /api/oauth/authorize/twitter
 * Browser-navigation entry point used by /api/oauth/connect/twitter.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
    const locale = resolveOAuthLocale(
        request.nextUrl.searchParams.get("locale")
    )
    const redirectTo = sanitizeRedirectPath(
        request.nextUrl.searchParams.get("redirectTo")
    )

    try {
        const outcome = await beginTwitterAuthorization(
            request,
            locale,
            redirectTo
        )

        if (outcome.kind === "unauthorized") {
            logger.warn("Unauthorized Twitter OAuth authorization attempt", {
                platform: "twitter",
            })
            const loginUrl = new URL(
                `/${locale}/auth/login`,
                request.nextUrl.origin
            )
            loginUrl.searchParams.set("redirect", "/dashboard/channels")
            return NextResponse.redirect(loginUrl)
        }

        if (outcome.kind === "rate_limited") {
            logger.warn("Rate limit exceeded for Twitter authorization", {
                platform: "twitter",
            })
            const channelsUrl = new URL(
                `/${locale}/dashboard/channels`,
                request.nextUrl.origin
            )
            channelsUrl.searchParams.set("oauth_error", "rate_limited")
            return NextResponse.redirect(channelsUrl)
        }

        const response = NextResponse.redirect(
            outcome.result.authorizationUrl,
            302
        )
        return await setSessionCookie(response, outcome.result.cookieValue)
    } catch (error) {
        logger.error("Failed to initiate Twitter/X linking", {
            error: error instanceof Error ? error.message : String(error),
        })

        const channelsUrl = new URL(
            `/${locale}/dashboard/channels`,
            request.nextUrl.origin
        )
        channelsUrl.searchParams.set("oauth_error", "twitter_authorize_failed")
        return NextResponse.redirect(channelsUrl)
    }
}

/**
 * POST /api/oauth/authorize/twitter
 * JSON API flow. Returns the provider URL and sets the pending-session cookie.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
    let localeInput: unknown = request.nextUrl.searchParams.get("locale")
    let redirectToInput: unknown =
        request.nextUrl.searchParams.get("redirectTo")

    try {
        const body = await request.clone().json()
        if (body && typeof body === "object") {
            localeInput = body.locale ?? localeInput
            redirectToInput = body.redirectTo ?? redirectToInput
        }
    } catch {
        // Not a JSON body — query params are enough.
    }

    const locale = resolveOAuthLocale(localeInput)

    try {
        const outcome = await beginTwitterAuthorization(
            request,
            locale,
            redirectToInput
        )

        if (outcome.kind === "unauthorized") {
            logger.warn("Unauthorized Twitter OAuth authorization attempt", {
                platform: "twitter",
            })
            return NextResponse.json(
                {
                    success: false,
                    error: "UNAUTHORIZED",
                    message: "Authentication required",
                },
                { status: 401 }
            )
        }

        if (outcome.kind === "rate_limited") {
            logger.warn("Rate limit exceeded for Twitter authorization", {
                platform: "twitter",
            })
            return NextResponse.json(
                {
                    success: false,
                    error: "RATE_LIMITED",
                    message: "Too many requests. Please try again later.",
                },
                { status: 429 }
            )
        }

        const response = NextResponse.json(
            {
                success: true,
                authorizationUrl: outcome.result.authorizationUrl,
            },
            { status: 200 }
        )
        return await setSessionCookie(response, outcome.result.cookieValue)
    } catch (error) {
        logger.error("Failed to initiate Twitter/X linking", {
            error: error instanceof Error ? error.message : String(error),
        })

        return NextResponse.json(
            {
                success: false,
                error: "LINKING_INITIATION_FAILED",
                message: "Could not initiate Twitter/X authorization.",
            },
            { status: 500 }
        )
    }
}
