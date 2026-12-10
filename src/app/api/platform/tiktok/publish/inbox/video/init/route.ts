import { getServerSession } from "@/lib/auth/get-server-session"
import {
    createCsrfErrorResponse,
    validateCsrfFromRequest,
} from "@/lib/middleware/api-csrf-middleware"
import { createLogger } from "@/lib/logger"
import { rateLimitExceededResponse, rateLimitHeaders } from "@/lib/rate-limit"
import { getValidTikTokToken } from "@/lib/tiktok/get-valid-token"
import { limitTikTokRead } from "@/lib/tiktok/read-rate-limit"
import {
    planTikTokChunks,
    TIKTOK_MAX_VIDEO_BYTES,
} from "@/lib/tiktok/publish-service"
import { recordTikTokPublishJob } from "@/lib/tiktok/publish-jobs"
import { getTikTokConfig } from "@/lib/tiktok/config"
import { getTikTokOAuthService } from "@/lib/tiktok/oauth-service"
import { NextRequest, NextResponse } from "next/server"

const logger = createLogger("TikTokPublishInboxInitEndpoint")
const MAX_BODY_BYTES = 16 * 1024
const ALLOWED_KEYS = new Set(["source", "videoSize"])
const TIKTOK_INBOX_INIT_URL =
    "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/"
const TIKTOK_UPLOAD_HOST = "open-upload.tiktokapis.com"

type JsonBodyResult =
    | { ok: true; value: unknown; rawText: string }
    | { ok: false; tooLarge: boolean }

async function readJsonBody(request: NextRequest): Promise<JsonBodyResult> {
    const declaredLength = Number(request.headers.get("content-length"))
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
        return { ok: false, tooLarge: true }
    }

    const reader = request.body?.getReader()
    if (!reader) return { ok: false, tooLarge: false }

    const chunks: Uint8Array[] = []
    let totalBytes = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        totalBytes += value.byteLength
        if (totalBytes > MAX_BODY_BYTES) {
            await reader.cancel()
            return { ok: false, tooLarge: true }
        }
        chunks.push(value)
    }

    const bytes = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }

    try {
        const text = new TextDecoder("utf-8", {
            fatal: true,
            ignoreBOM: true,
        }).decode(bytes)
        if (text.charCodeAt(0) === 0xfeff) {
            return { ok: false, tooLarge: false }
        }
        return { ok: true, value: JSON.parse(text) as unknown, rawText: text }
    } catch {
        return { ok: false, tooLarge: false }
    }
}

function hasDuplicateJsonKeys(text: string): boolean {
    const matches = text.matchAll(/"((?:\\.|[^"\\])*)"\s*:/g)
    const keys = new Set<string>()
    for (const match of matches) {
        let key: string
        try {
            key = JSON.parse(`"${match[1]}"`) as string
        } catch {
            return true
        }
        if (keys.has(key)) return true
        keys.add(key)
    }
    return false
}

/**
 * POST /api/platform/tiktok/publish/inbox/video/init
 * Starts a TikTok inbox upload. The creator must finish editing and posting in
 * TikTok. This endpoint never creates a Direct Post.
 *
 * Attack matrix: 1,2,3,4,5,6,7,8,9,10,11,13,14,15,16,19,20
 * SKIP: 12,17,18,21. There is no mutable identifier, path, or resource lookup;
 * request quotas and the unique TikTok publish id protect duplicate attempts.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
    try {
        const session = await getServerSession(request)
        const userId = session?.user?.id
        if (typeof userId !== "string" || !userId.trim()) {
            return NextResponse.json(
                { success: false, error: "MISSING_USER_ID" },
                { status: 401 }
            )
        }

        const { valid } = await validateCsrfFromRequest(request)
        if (!valid) return createCsrfErrorResponse()

        const contentType = request.headers.get("content-type")
        const [mediaType, ...contentTypeParameters] = (contentType ?? "")
            .split(";")
            .map(value => value.trim().toLowerCase())
        const charsetParameter = contentTypeParameters.find(parameter =>
            parameter.startsWith("charset=")
        )
        if (
            mediaType !== "application/json" ||
            (charsetParameter !== undefined &&
                charsetParameter !== "charset=utf-8" &&
                charsetParameter !== 'charset="utf-8"')
        ) {
            return NextResponse.json(
                { success: false, error: "UNSUPPORTED_CONTENT_TYPE" },
                { status: 415 }
            )
        }

        const bodyResult = await readJsonBody(request)
        if (!bodyResult.ok) {
            return NextResponse.json(
                {
                    success: false,
                    error: bodyResult.tooLarge
                        ? "REQUEST_TOO_LARGE"
                        : "INVALID_INPUT",
                },
                { status: bodyResult.tooLarge ? 413 : 400 }
            )
        }
        if (hasDuplicateJsonKeys(bodyResult.rawText)) {
            return NextResponse.json(
                { success: false, error: "VALIDATION_ERROR" },
                { status: 400 }
            )
        }
        const body = bodyResult.value
        if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body) ||
            Object.getPrototypeOf(body) !== Object.prototype
        ) {
            return NextResponse.json(
                { success: false, error: "VALIDATION_ERROR" },
                { status: 400 }
            )
        }

        const fields = body as Record<string, unknown>
        if (Object.keys(fields).some(key => !ALLOWED_KEYS.has(key))) {
            return NextResponse.json(
                { success: false, error: "VALIDATION_ERROR" },
                { status: 400 }
            )
        }
        if (fields.source !== "FILE_UPLOAD") {
            return NextResponse.json(
                { success: false, error: "VALIDATION_ERROR" },
                { status: 400 }
            )
        }
        if (
            typeof fields.videoSize !== "number" ||
            !Number.isSafeInteger(fields.videoSize) ||
            fields.videoSize < 1 ||
            fields.videoSize > TIKTOK_MAX_VIDEO_BYTES
        ) {
            return NextResponse.json(
                { success: false, error: "VALIDATION_ERROR" },
                { status: 400 }
            )
        }

        const chunkPlan = planTikTokChunks(fields.videoSize)
        if (!chunkPlan) {
            return NextResponse.json(
                { success: false, error: "INVALID_CHUNK_PLAN" },
                { status: 400 }
            )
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

        const perMinuteLimit = await limitTikTokRead(
            "tiktok-publish-inbox-init",
            userId
        )
        if (!perMinuteLimit.success) {
            return rateLimitExceededResponse(
                perMinuteLimit,
                "RATE_LIMIT_EXCEEDED"
            ) as NextResponse
        }

        // TikTok permits at most five pending inbox shares in a 24 hour window.
        // This conservative per-user limit prevents sending a sixth init request.
        const dailyLimit = await limitTikTokRead(
            "tiktok-publish-inbox-daily",
            userId
        )
        if (!dailyLimit.success) {
            return rateLimitExceededResponse(
                dailyLimit,
                "INBOX_DAILY_LIMIT_REACHED"
            ) as NextResponse
        }

        const response = await fetch(TIKTOK_INBOX_INIT_URL, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json; charset=UTF-8",
            },
            body: JSON.stringify({
                source_info: {
                    source: "FILE_UPLOAD",
                    video_size: chunkPlan.videoSize,
                    chunk_size: chunkPlan.chunkSize,
                    total_chunk_count: chunkPlan.totalChunkCount,
                },
            }),
        })

        let payload: {
            data?: { publish_id?: unknown; upload_url?: unknown }
            error?: { code?: unknown; message?: unknown }
        }
        try {
            payload = (await response.json()) as typeof payload
        } catch {
            return NextResponse.json(
                { success: false, error: "TIKTOK_INVALID_RESPONSE" },
                { status: 502 }
            )
        }

        if (!response.ok || payload.error?.code !== "ok") {
            logger.warn("TikTok inbox upload initialization failed", {
                status: response.status,
                errorCode: payload.error?.code,
            })
            if (payload.error?.code === "scope_not_authorized") {
                return NextResponse.json(
                    { success: false, error: "TIKTOK_SCOPE_NOT_AUTHORIZED" },
                    { status: 403 }
                )
            }
            return NextResponse.json(
                { success: false, error: "VIDEO_INIT_FAILED" },
                { status: response.status === 403 ? 403 : 502 }
            )
        }

        const publishId = payload.data?.publish_id
        const uploadUrl = payload.data?.upload_url
        if (
            typeof publishId !== "string" ||
            publishId.length < 1 ||
            publishId.length > 64 ||
            typeof uploadUrl !== "string" ||
            uploadUrl.length > 256
        ) {
            return NextResponse.json(
                { success: false, error: "TIKTOK_INVALID_RESPONSE" },
                { status: 502 }
            )
        }

        let uploadUrlObject: URL
        try {
            uploadUrlObject = new URL(uploadUrl)
        } catch {
            return NextResponse.json(
                { success: false, error: "TIKTOK_INVALID_RESPONSE" },
                { status: 502 }
            )
        }
        if (
            uploadUrlObject.protocol !== "https:" ||
            uploadUrlObject.hostname !== TIKTOK_UPLOAD_HOST
        ) {
            logger.error("TikTok returned an unexpected upload host", {
                hostname: uploadUrlObject.hostname,
            })
            return NextResponse.json(
                { success: false, error: "TIKTOK_INVALID_RESPONSE" },
                { status: 502 }
            )
        }

        await recordTikTokPublishJob({
            userId,
            publishId,
            privacyLevel: null,
            videoSize: chunkPlan.videoSize,
            chunkSize: chunkPlan.chunkSize,
            totalChunkCount: chunkPlan.totalChunkCount,
            mode: "inbox",
            draftStatus: "active",
        })

        const responseHeaders = rateLimitHeaders(perMinuteLimit)
        return NextResponse.json(
            {
                success: true,
                publishId,
                uploadUrl,
                uploadMethod: "FILE_UPLOAD",
                chunkSize: chunkPlan.chunkSize,
                totalChunkCount: chunkPlan.totalChunkCount,
            },
            { status: 201, headers: responseHeaders }
        )
    } catch (error) {
        logger.error(
            "Failed to initialize TikTok inbox upload",
            error instanceof Error ? error : new Error(String(error))
        )
        return NextResponse.json(
            { success: false, error: "PUBLISH_FAILED" },
            { status: 500 }
        )
    }
}
