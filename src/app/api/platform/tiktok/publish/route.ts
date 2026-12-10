import { getServerSession } from "@/lib/auth/get-server-session"
import { createLogger } from "@/lib/logger"
import { getValidTikTokToken } from "@/lib/tiktok/get-valid-token"
import { getTikTokConfig } from "@/lib/tiktok/config"
import { getTikTokOAuthService } from "@/lib/tiktok/oauth-service"
import { recordTikTokPublishJob } from "@/lib/tiktok/publish-jobs"
import {
    planTikTokChunks,
    TIKTOK_PRIVACY_LEVELS,
    captionUtf16Length,
    TIKTOK_MAX_CAPTION_UTF16,
} from "@/lib/tiktok/publish-service"
import { NextRequest, NextResponse } from "next/server"

const logger = createLogger("TikTokPublishEndpoint")

const ALLOWED_KEYS = new Set([
    "source",
    "videoUrl",
    "title",
    "privacyLevel",
    "disableDuet",
    "disableStitch",
    "disableComment",
    "brandContentToggle",
    "brandOrganicToggle",
    "isAigc",
    "videoSize",
    "videoDurationSec",
    "videoCoverTimestampMs",
    "musicUsageConsent",
    "brandedContentConsent",
])

function invalid(message: string): NextResponse {
    return NextResponse.json(
        { success: false, error: "VALIDATION_ERROR", message },
        { status: 400 }
    )
}

/**
 * POST /api/platform/tiktok/publish
 * Starts a TikTok Direct Post after creator info, explicit privacy selection,
 * and Music Usage Confirmation. Does not transfer the video itself.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
    try {
        const session = await getServerSession(request)
        const userId = session?.user?.id

        if (!userId) {
            logger.warn("Missing user ID in TikTok publish request")
            return NextResponse.json(
                {
                    success: false,
                    error: "MISSING_USER_ID",
                    message: "User ID is required",
                },
                { status: 400 }
            )
        }

        const config = getTikTokConfig()
        const oauthService = getTikTokOAuthService(config)
        await oauthService.initialize()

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

        let body: Record<string, unknown>
        try {
            body = await request.json()
        } catch {
            return NextResponse.json(
                {
                    success: false,
                    error: "INVALID_INPUT",
                    message: "Invalid JSON body",
                },
                { status: 400 }
            )
        }

        if (!body || typeof body !== "object" || Array.isArray(body)) {
            return invalid("JSON object body is required")
        }

        for (const key of Object.keys(body)) {
            if (!ALLOWED_KEYS.has(key)) {
                return invalid(`Unexpected field: ${key}`)
            }
        }

        const source = body.source
        const title = body.title
        const privacyLevel = body.privacyLevel

        if (source !== "FILE_UPLOAD" && source !== "PULL_FROM_URL") {
            return invalid("source must be FILE_UPLOAD or PULL_FROM_URL")
        }
        if (typeof title !== "string" || !title.trim()) {
            return invalid("title is required and must be a non-empty string")
        }
        if (captionUtf16Length(title) > TIKTOK_MAX_CAPTION_UTF16) {
            return invalid("Title exceeds 2200 character limit")
        }
        if (
            typeof privacyLevel !== "string" ||
            !TIKTOK_PRIVACY_LEVELS.includes(
                privacyLevel as (typeof TIKTOK_PRIVACY_LEVELS)[number]
            )
        ) {
            return invalid("privacyLevel must be one of the creator options")
        }
        if (body.musicUsageConsent !== true) {
            return invalid("musicUsageConsent must be true")
        }

        const brandContent = body.brandContentToggle === true
        const brandOrganic = body.brandOrganicToggle === true
        if (brandContent && brandOrganic) {
            return invalid("brand content and brand organic cannot both be set")
        }
        if (brandContent && body.brandedContentConsent !== true) {
            return invalid(
                "brandedContentConsent is required for brand content"
            )
        }
        if (brandContent && privacyLevel === "SELF_ONLY") {
            return invalid("brand content cannot be posted as SELF_ONLY")
        }

        for (const flag of [
            "disableDuet",
            "disableStitch",
            "disableComment",
            "isAigc",
        ] as const) {
            if (body[flag] !== undefined && typeof body[flag] !== "boolean") {
                return invalid(`${flag} must be a boolean`)
            }
        }

        const creatorInfo = await oauthService.queryCreatorInfo(accessToken)
        if (!creatorInfo) {
            return NextResponse.json(
                {
                    success: false,
                    error: "CREATOR_INFO_FAILED",
                    message: "TikTok creator info is unavailable",
                },
                { status: 502 }
            )
        }
        if (!creatorInfo.privacyLevelOptions.includes(privacyLevel)) {
            return invalid("privacyLevel is not available for this creator")
        }

        let videoSize: number | undefined
        let chunkSize: number | undefined
        let totalChunkCount: number | undefined
        if (source === "FILE_UPLOAD") {
            if (typeof body.videoSize !== "number") {
                return invalid("videoSize is required for FILE_UPLOAD")
            }
            const plan = planTikTokChunks(body.videoSize)
            if (!plan) return invalid("videoSize cannot be transferred")
            videoSize = plan.videoSize
            chunkSize = plan.chunkSize
            totalChunkCount = plan.totalChunkCount
        } else if (typeof body.videoUrl !== "string" || !body.videoUrl) {
            return invalid("videoUrl is required when source is PULL_FROM_URL")
        }

        if (
            typeof body.videoDurationSec === "number" &&
            body.videoDurationSec > creatorInfo.maxVideoPostDurationSec
        ) {
            return invalid("video exceeds the creator duration limit")
        }

        logger.info("TikTok publish requested", { userId, source })

        const initResult = await oauthService.initVideoPublish(accessToken, {
            source,
            videoUrl:
                typeof body.videoUrl === "string" ? body.videoUrl : undefined,
            videoSize,
            title: title.trim(),
            privacyLevel,
            disableDuet: creatorInfo.duetDisabled || body.disableDuet === true,
            disableStitch:
                creatorInfo.stitchDisabled || body.disableStitch === true,
            disableComment:
                creatorInfo.commentDisabled || body.disableComment === true,
            brandContentToggle: brandContent,
            brandOrganicToggle: brandOrganic,
            isAigc: body.isAigc === true,
            videoCoverTimestampMs:
                typeof body.videoCoverTimestampMs === "number"
                    ? body.videoCoverTimestampMs
                    : undefined,
        })

        await recordTikTokPublishJob({
            userId,
            publishId: initResult.publishId,
            privacyLevel,
            videoSize: videoSize ?? null,
            chunkSize: chunkSize ?? null,
            totalChunkCount: totalChunkCount ?? null,
        })

        return NextResponse.json(
            {
                success: true,
                publishId: initResult.publishId,
                uploadUrl: initResult.uploadUrl,
                uploadMethod: initResult.uploadMethod,
                chunkSize: chunkSize ?? null,
                totalChunkCount: totalChunkCount ?? null,
                message:
                    source === "FILE_UPLOAD"
                        ? "Upload the video to uploadUrl with Content-Range, then poll status"
                        : "TikTok will fetch the video from the provided URL",
            },
            { status: 201 }
        )
    } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error))
        logger.error("Failed to publish to TikTok", err)

        return NextResponse.json(
            {
                success: false,
                error: "PUBLISH_FAILED",
                message: "Failed to start TikTok publish",
            },
            { status: 500 }
        )
    }
}
