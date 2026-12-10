import { getServerSession } from "@/lib/auth/get-server-session"
import { createLogger } from "@/lib/logger"
import { rateLimitExceededResponse, rateLimitHeaders } from "@/lib/rate-limit"
import { limitTikTokRead } from "@/lib/tiktok/read-rate-limit"
import { getTikTokConfig } from "@/lib/tiktok/config"
import { getValidTikTokToken } from "@/lib/tiktok/get-valid-token"
import { getTikTokOAuthService } from "@/lib/tiktok/oauth-service"
import { NextRequest, NextResponse } from "next/server"

const logger = createLogger("TikTokCreatorInfoEndpoint")

/**
 * GET /api/platform/tiktok/creator-info
 * Returns the creator options required before a Direct Post.
 * No privacy level is selected or defaulted here.
 *
 * Authenticated users are limited to 10 requests per minute. The key is the
 * validated session user id. Unauthenticated requests do not consume quota.
 * A missing distributed limiter allows the request instead of using process memory.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
    try {
        const session = await getServerSession(request)
        const userId = session?.user?.id
        if (typeof userId !== "string" || !userId.trim()) {
            return NextResponse.json(
                { success: false, error: "MISSING_USER_ID" },
                { status: 401 }
            )
        }

        const rateLimit = await limitTikTokRead("tiktok-creator-info", userId)
        if (!rateLimit.success) {
            return rateLimitExceededResponse(
                rateLimit,
                "RATE_LIMIT_EXCEEDED"
            ) as NextResponse
        }

        const config = getTikTokConfig()
        const oauthService = getTikTokOAuthService(config)
        await oauthService.initialize()
        const accessToken = await getValidTikTokToken(userId, { oauthService })
        if (!accessToken) {
            return NextResponse.json(
                { success: false, error: "TIKTOK_NOT_LINKED" },
                { status: 404 }
            )
        }

        const info = await oauthService.queryCreatorInfo(accessToken)
        if (!info) {
            return NextResponse.json(
                { success: false, error: "CREATOR_INFO_FAILED" },
                { status: 502 }
            )
        }

        const response = NextResponse.json({ success: true, ...info })
        for (const [name, value] of Object.entries(
            rateLimitHeaders(rateLimit)
        )) {
            response.headers.set(name, value)
        }
        return response
    } catch (error) {
        logger.error(
            "Failed to query TikTok creator info",
            error instanceof Error ? error : new Error(String(error))
        )
        return NextResponse.json(
            { success: false, error: "CREATOR_INFO_FAILED" },
            { status: 500 }
        )
    }
}
