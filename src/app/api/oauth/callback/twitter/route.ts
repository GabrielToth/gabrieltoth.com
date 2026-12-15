/**
 * Twitter/X OAuth 1.0a Callback Endpoint
 * GET /api/oauth/callback/twitter
 *
 * Query parameters from X:
 *   - oauth_token: request token issued by /oauth/request_token
 *   - oauth_verifier: verification PIN
 *   - denied: present when the user rejected the authorization
 *
 * Replay/CSRF protection: the request-token secret and user binding are read
 * from the encrypted, HttpOnly pending-session cookie set by the authorize
 * endpoint. The cookie has a 10-minute lifetime and is cleared on every
 * callback outcome. The authenticated session user must match the user that
 * started the flow.
 */

import {
    getAuditEnvironment,
    notifyUserAuditDiscord,
} from "@/lib/audit/discord-user-audit"
import { getServerSession } from "@/lib/auth/get-server-session"
import { getUserById } from "@/lib/auth/user"
import { createLogger } from "@/lib/logger"
import {
    resolveOAuthLocale,
    sanitizeRedirectPath,
} from "@/lib/oauth/redirect-safety"
import { getScopeVersion } from "@/lib/oauth/scope-versions"
import { getTokenStore } from "@/lib/token-store"
import { getTwitterConfig } from "@/lib/twitter"
import {
    TWITTER_OAUTH_COOKIE,
    unsealTwitterOAuthSession,
} from "@/lib/twitter/oauth-session"
import { TwitterOAuth1Service } from "@/lib/twitter/oauth1-service"
import { createClient } from "@supabase/supabase-js"
import { NextRequest, NextResponse } from "next/server"

const logger = createLogger("TwitterCallbackEndpoint")

function clearPendingCookie(response: NextResponse): NextResponse {
    response.cookies.set({
        name: TWITTER_OAUTH_COOKIE,
        value: "",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 0,
    })
    return response
}

function redirectWithError(
    request: NextRequest,
    locale: string,
    code: string,
    redirectTo?: string
): NextResponse {
    const safeRedirect = sanitizeRedirectPath(redirectTo)
    const target =
        safeRedirect || `/${resolveOAuthLocale(locale)}/dashboard/channels`
    const url = new URL(target, request.nextUrl.origin)
    url.searchParams.set("oauth_error", code)
    return clearPendingCookie(NextResponse.redirect(url))
}

export async function GET(request: NextRequest): Promise<NextResponse> {
    const pending = unsealTwitterOAuthSession(
        request.cookies.get(TWITTER_OAUTH_COOKIE)?.value
    )
    const locale = resolveOAuthLocale(pending?.locale)

    try {
        const { searchParams } = new URL(request.url)
        const oauthToken = searchParams.get("oauth_token")?.trim()
        const oauthVerifier = searchParams.get("oauth_verifier")?.trim()
        const denied = searchParams.get("denied")

        // User rejected authorization on X
        if (denied) {
            logger.info("User denied Twitter authorization", { denied })
            return redirectWithError(
                request,
                locale,
                "denied",
                pending?.redirectTo
            )
        }

        if (!oauthToken || !oauthVerifier) {
            logger.warn("Missing OAuth 1.0a parameters in Twitter callback", {
                hasToken: Boolean(oauthToken),
                hasVerifier: Boolean(oauthVerifier),
            })
            return redirectWithError(
                request,
                locale,
                "missing_params",
                pending?.redirectTo
            )
        }

        // Validate the pending cookie (signature, expiry, token binding)
        if (!pending || pending.oauthToken !== oauthToken) {
            logger.warn("Twitter OAuth session cookie missing or invalid", {
                hasCookie: Boolean(pending),
                tokenMatches: pending?.oauthToken === oauthToken,
            })
            return redirectWithError(request, locale, "invalid_session")
        }

        // The user completing the flow must be the one who started it
        const session = await getServerSession(request)
        if (!session?.user?.id || session.user.id !== pending.userId) {
            logger.warn("Twitter OAuth callback user mismatch", {
                hasSession: Boolean(session?.user?.id),
                userMatches: session?.user?.id === pending.userId,
            })
            return redirectWithError(
                request,
                locale,
                "unauthorized",
                pending.redirectTo
            )
        }

        const userId = pending.userId

        const config = getTwitterConfig()
        const oauthService = new TwitterOAuth1Service(config)
        await oauthService.initialize()

        // Exchange request token + verifier for a permanent access token pair
        const accessToken = await oauthService.getAccessToken(
            oauthToken,
            oauthVerifier,
            pending.oauthTokenSecret
        )

        logger.info("Twitter OAuth 1.0a access token obtained", {
            userId,
            screenName: accessToken.screenName,
            twitterUserId: accessToken.userId,
        })

        // Extended profile info is best-effort: the token exchange already
        // provides user_id and screen_name, so a /2/users/me failure (e.g.
        // missing read scope) must not block linking.
        let displayName = accessToken.screenName
        let profileImageUrl: string | undefined
        let twitterId = accessToken.userId
        let username = accessToken.screenName

        try {
            const twitterUser = await oauthService.getUserInfo(
                accessToken.oauthToken,
                accessToken.oauthTokenSecret
            )
            if (twitterUser) {
                displayName =
                    twitterUser.name || twitterUser.username || displayName
                username = twitterUser.username || username
                profileImageUrl = twitterUser.profileImageUrl
                twitterId = twitterUser.id || twitterId
            }
        } catch (userInfoErr) {
            logger.warn("Could not retrieve extended Twitter user info", {
                userId,
                error:
                    userInfoErr instanceof Error
                        ? userInfoErr.message
                        : String(userInfoErr),
                fallback: {
                    screenName: accessToken.screenName,
                    userId: accessToken.userId,
                },
            })
        }

        if (!twitterId) {
            logger.error("Twitter token exchange returned no user id", {
                userId,
            })
            return redirectWithError(
                request,
                locale,
                "missing_user_id",
                pending.redirectTo
            )
        }

        // Store tokens encrypted via the token store.
        // OAuth 1.0a mapping:
        //   accessToken  = oauth_token (permanent, does not expire)
        //   refreshToken = oauth_token_secret (HMAC signing secret)
        const tokenStore = getTokenStore()
        await tokenStore.storeToken({
            accessToken: accessToken.oauthToken,
            refreshToken: accessToken.oauthTokenSecret,
            platform: "twitter",
            userId,
        })

        // Upsert social_networks so the channel appears in the dashboard
        const supabase = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL || "",
            process.env.SUPABASE_SERVICE_ROLE_KEY || ""
        )

        const { error: socialError } = await supabase
            .from("social_networks")
            .upsert(
                {
                    user_id: userId,
                    platform: "twitter",
                    platform_user_id: twitterId,
                    platform_username: username
                        ? `@${username.replace(/^@/, "")}`
                        : `@${twitterId}`,
                    status: "connected",
                    linked_at: new Date().toISOString(),
                    metadata: {
                        twitterId,
                        name: displayName,
                        username,
                        profileImageUrl: profileImageUrl || null,
                        scopeVersion: getScopeVersion("twitter"),
                        authMethod: "oauth1a",
                    },
                    updated_at: new Date().toISOString(),
                },
                {
                    onConflict: "user_id, platform, platform_user_id",
                }
            )

        if (socialError) {
            logger.error("Failed to upsert Twitter social_networks record", {
                userId,
                error: socialError.message,
            })
        }

        try {
            const user = await getUserById(userId)
            void notifyUserAuditDiscord("platform_linked", {
                email: user?.google_email,
                userId,
                platform: "twitter",
                environment: getAuditEnvironment(),
            })
        } catch (auditError) {
            logger.warn("Twitter link audit notification failed", {
                userId,
                error:
                    auditError instanceof Error
                        ? auditError.message
                        : String(auditError),
            })
        }

        logger.info("Twitter/X account linked successfully", {
            userId,
            twitterId,
        })

        const safeRedirect =
            sanitizeRedirectPath(pending.redirectTo) ||
            `/${locale}/dashboard/channels`
        const successUrl = new URL(safeRedirect, request.nextUrl.origin)
        successUrl.searchParams.set("oauth_success", "twitter")
        return clearPendingCookie(NextResponse.redirect(successUrl))
    } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error))
        logger.error("Failed to complete Twitter linking", {
            error: err.message,
        })
        return redirectWithError(
            request,
            locale,
            "twitter_callback_failed",
            pending?.redirectTo
        )
    }
}
