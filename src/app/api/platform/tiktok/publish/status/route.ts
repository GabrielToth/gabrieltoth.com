import { getServerSession } from "@/lib/auth/get-server-session"
import { createLogger } from "@/lib/logger"
import { rateLimitExceededResponse, rateLimitHeaders } from "@/lib/rate-limit"
import { limitTikTokRead } from "@/lib/tiktok/read-rate-limit"
import { getValidTikTokToken } from "@/lib/tiktok/get-valid-token"
import { getTikTokConfig } from "@/lib/tiktok/config"
import { getTikTokOAuthService } from "@/lib/tiktok/oauth-service"
import { getAdminClient } from "@/lib/supabase/server"
import { updateTikTokPublishJob } from "@/lib/tiktok/publish-jobs"
import { NextRequest, NextResponse } from "next/server"

const logger = createLogger("TikTokPublishStatusEndpoint")

/**
 * GET /api/platform/tiktok/publish/status
 * Returns publish status for the authenticated user's TikTok account.
 *
 * Authenticated users are limited to 30 requests per minute, matching the
 * TikTok Get Post Status quota. That budget allows one check every two
 * seconds for up to 120 attempts. The key is the validated session user id.
 * Invalid publish ids and missing sessions do not consume quota. A missing
 * distributed limiter allows the request instead of using process memory.
 *
 * For inbox drafts (mode='inbox'), the postUrl is intentionally omitted
 * and the status indicates the video is in the creator's TikTok inbox.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
    try {
        const session = await getServerSession(request)
        const userId = session?.user?.id

        if (typeof userId !== "string" || !userId.trim()) {
            logger.warn("Missing user ID in TikTok publish status request")
            return NextResponse.json(
                {
                    success: false,
                    error: "MISSING_USER_ID",
                    message: "User ID is required",
                },
                { status: 401 }
            )
        }

        const { searchParams } = new URL(request.url)
        const publishId = searchParams.get("publishId")

        if (
            !publishId ||
            !publishId.trim() ||
            publishId.length > 128 ||
            // eslint-disable-next-line no-control-regex -- TikTok IDs must not contain control characters.
            /[\u0000-\u001F\u007F]/.test(publishId)
        ) {
            return NextResponse.json(
                {
                    success: false,
                    error: "VALIDATION_ERROR",
                    message: "publishId query parameter is required",
                },
                { status: 400 }
            )
        }

        const config = getTikTokConfig()
        const oauthService = getTikTokOAuthService(config)
        await oauthService.initialize()

        const rateLimit = await limitTikTokRead("tiktok-publish-status", userId)
        if (!rateLimit.success) {
            return rateLimitExceededResponse(
                rateLimit,
                "RATE_LIMIT_EXCEEDED"
            ) as NextResponse
        }

        const accessToken = await getValidTikTokToken(userId, { oauthService })

        if (!accessToken) {
            logger.warn("TikTok not linked for user", { userId })
            return NextResponse.json(
                {
                    success: false,
                    error: "TIKTOK_NOT_LINKED",
                    message: "TikTok account is not linked",
                },
                { status: 404 }
            )
        }

        // Query the publish job to check if this is an inbox draft
        const supabase = getAdminClient()
        const { data: job, error: jobError } = await supabase
            .from("tiktok_publish_jobs")
            .select("mode,draft_status")
            .eq("publish_id", publishId)
            .eq("user_id", userId)
            .maybeSingle()

        if (jobError) {
            logger.error("Failed to query TikTok publish job", {
                error: jobError.message,
            })
            return NextResponse.json(
                { success: false, error: "STATUS_CHECK_FAILED" },
                { status: 500 }
            )
        }
        if (!job) {
            return NextResponse.json(
                { success: false, error: "PUBLISH_JOB_NOT_FOUND" },
                { status: 404 }
            )
        }

        const isInboxDraft = job?.mode === "inbox"

        logger.info("Checking TikTok publish status", {
            userId,
            publishId,
            isInboxDraft,
        })

        const status = await oauthService.getPublishStatus(
            accessToken,
            publishId
        )
        const limitHeaders = rateLimitHeaders(rateLimit)
        if (isInboxDraft) {
            let draftStatus:
                | "active"
                | "sent_to_inbox"
                | "completed"
                | "failed" = "active"
            if (status.status === "SEND_TO_USER_INBOX") {
                draftStatus = "sent_to_inbox"
            } else if (status.status === "PUBLISH_COMPLETE") {
                draftStatus = "completed"
            } else if (status.status === "FAILED") {
                draftStatus = "failed"
            }
            if (draftStatus !== job.draft_status) {
                await updateTikTokPublishJob({
                    publishId,
                    status:
                        status.status === "FAILED" ? "failed" : "processing",
                    draftStatus,
                    failReason: status.failReason,
                })
            }
        }

        // For inbox drafts, omit the postUrl and add appropriate indication
        const responseBody: Record<string, unknown> = {
            success: true,
            status: status.status,
            failReason: status.failReason || null,
        }

        if (isInboxDraft) {
            // Never expose a Direct Post URL or published state for an inbox job.
            responseBody.status =
                status.status === "FAILED"
                    ? "FAILED"
                    : status.status === "SEND_TO_USER_INBOX" ||
                        status.status === "PUBLISH_COMPLETE"
                      ? "SEND_TO_USER_INBOX"
                      : status.status
            responseBody.postUrl = null
        } else {
            responseBody.postUrl = status.postUrl || null
        }

        return NextResponse.json(responseBody, {
            status: 200,
            headers: {
                "X-RateLimit-Limit": limitHeaders["X-RateLimit-Limit"],
                "X-RateLimit-Remaining": limitHeaders["X-RateLimit-Remaining"],
                "X-RateLimit-Reset": limitHeaders["X-RateLimit-Reset"],
                "Retry-After": limitHeaders["Retry-After"],
            },
        })
    } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error))
        logger.error("Failed to check TikTok publish status", err)

        return NextResponse.json(
            {
                success: false,
                error: "STATUS_CHECK_FAILED",
                message: "Failed to check TikTok publish status",
            },
            { status: 500 }
        )
    }
}
