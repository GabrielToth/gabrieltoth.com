import crypto from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { createLogger } from "@/lib/logger"
import { handleTikTokWebhookEvent } from "@/lib/tiktok/webhook-handler"
import type { TikTokWebhookEventType } from "@/lib/tiktok/webhook-types"

const logger = createLogger("TikTokWebhook")
const MAX_SIGNATURE_AGE_SECONDS = 5 * 60
const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024

const KNOWN_EVENTS = new Set<TikTokWebhookEventType>([
    "authorization.removed",
    "video.upload.failed",
    "video.publish.completed",
    "portability.download.ready",
    "post.publish.failed",
    "post.publish.complete",
    "post.publish.inbox_delivered",
    "post.publish.publicly_available",
    "post.publish.no_longer_publicaly_available",
])

const USER_SCOPED_EVENTS = new Set([
    "authorization.removed",
    "video.upload.failed",
    "video.publish.completed",
    "post.publish.failed",
    "post.publish.complete",
    "post.publish.inbox_delivered",
    "post.publish.publicly_available",
    "post.publish.no_longer_publicaly_available",
])

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * TikTok signs `timestamp.rawBody` with HMAC SHA256 and sends
 * `TikTok-Signature: t=<unix>,s=<hex>`.
 */
function verifySignature(
    rawBody: string,
    header: string | null,
    nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
    const secret = process.env.TIKTOK_CLIENT_SECRET
    if (!secret || !header) return false

    const parts = new Map<string, string>()
    for (const element of header.split(",")) {
        const separator = element.indexOf("=")
        if (separator <= 0) return false

        const key = element.slice(0, separator).trim()
        const value = element.slice(separator + 1).trim()
        if (!key || !value || parts.has(key)) return false
        parts.set(key, value)
    }

    const timestamp = parts.get("t")
    const signature = parts.get("s")
    if (!timestamp || !signature || !/^\d{10}$/.test(timestamp)) return false
    if (!/^[0-9a-f]{64}$/i.test(signature)) return false

    const age = Math.abs(nowSeconds - Number(timestamp))
    if (age > MAX_SIGNATURE_AGE_SECONDS) return false

    const expected = crypto
        .createHmac("sha256", secret)
        .update(`${timestamp}.${rawBody}`)
        .digest("hex")
    const provided = Buffer.from(signature, "hex")
    const computed = Buffer.from(expected, "hex")
    return (
        provided.length === computed.length &&
        crypto.timingSafeEqual(provided, computed)
    )
}

function invalidBody(): NextResponse {
    return new NextResponse("Bad Request", { status: 400 })
}

/**
 * GET /api/webhooks/tiktok
 * Completes TikTok's callback URL challenge.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
    const challenge = request.nextUrl.searchParams.get("challenge")
    if (!challenge || challenge.length > 1024) {
        return new NextResponse("Forbidden", { status: 403 })
    }

    logger.info("TikTok webhook verified")
    return new NextResponse(challenge, { status: 200 })
}

/**
 * POST /api/webhooks/tiktok
 * Validates signed TikTok events and updates publish jobs idempotently.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
    try {
        const contentType = request.headers
            .get("content-type")
            ?.split(";", 1)[0]
            .trim()
            .toLowerCase()
        if (contentType !== "application/json") {
            return new NextResponse("Unsupported Media Type", { status: 415 })
        }

        const declaredLength = request.headers.get("content-length")
        if (declaredLength !== null) {
            const parsedLength = Number(declaredLength)
            if (
                !Number.isSafeInteger(parsedLength) ||
                parsedLength < 0 ||
                parsedLength > MAX_WEBHOOK_BODY_BYTES
            ) {
                return new NextResponse("Payload Too Large", { status: 413 })
            }
        }

        const rawBody = await request.text()
        if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
            return new NextResponse("Payload Too Large", { status: 413 })
        }

        if (
            !verifySignature(rawBody, request.headers.get("tiktok-signature"))
        ) {
            logger.warn("Invalid or missing TikTok webhook signature")
            return new NextResponse("Forbidden", { status: 403 })
        }

        let body: unknown
        try {
            body = JSON.parse(rawBody)
        } catch {
            return invalidBody()
        }

        if (!isRecord(body)) return invalidBody()

        if (typeof body.client_key !== "string" || !body.client_key.trim()) {
            return invalidBody()
        }

        const clientKey = process.env.TIKTOK_CLIENT_KEY
        if (!clientKey || body.client_key !== clientKey) {
            logger.warn("TikTok webhook client key did not match this app")
            return new NextResponse("Forbidden", { status: 403 })
        }

        if (
            typeof body.event !== "string" ||
            body.event.length < 1 ||
            body.event.length > 100 ||
            typeof body.create_time !== "number" ||
            !Number.isSafeInteger(body.create_time) ||
            body.create_time < 1 ||
            typeof body.content !== "string"
        ) {
            return invalidBody()
        }

        const userOpenId = body.user_openid
        if (
            USER_SCOPED_EVENTS.has(body.event) &&
            (typeof userOpenId !== "string" ||
                !userOpenId.trim() ||
                userOpenId.length > 128)
        ) {
            return invalidBody()
        }

        if (KNOWN_EVENTS.has(body.event as TikTokWebhookEventType)) {
            let content: unknown
            try {
                content = JSON.parse(body.content)
            } catch {
                return invalidBody()
            }
            if (!isRecord(content)) return invalidBody()
        }

        const event = {
            client_key: body.client_key,
            event: body.event,
            create_time: body.create_time,
            user_openid:
                typeof userOpenId === "string" ? userOpenId : undefined,
            content: body.content,
        }

        const result = await handleTikTokWebhookEvent(event)
        logger.info("TikTok webhook processed", {
            event: event.event,
            handled: result.handled,
            errors: result.errors,
        })

        if (result.errors > 0) {
            return NextResponse.json({ status: "error" }, { status: 500 })
        }

        return NextResponse.json({ status: "ok" }, { status: 200 })
    } catch (error) {
        logger.error(
            "TikTok webhook processing error",
            error instanceof Error ? error : new Error(String(error))
        )
        return NextResponse.json({ status: "error" }, { status: 500 })
    }
}
