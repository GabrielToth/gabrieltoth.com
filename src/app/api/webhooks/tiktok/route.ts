import { NextRequest, NextResponse } from "next/server"
import crypto from "crypto"
import { handleTikTokWebhookEvent } from "@/lib/tiktok/webhook-handler"
import type { TikTokWebhookEventType } from "@/lib/tiktok/webhook-types"
import { createLogger } from "@/lib/logger"

const logger = createLogger("TikTokWebhook")

const MAX_SIGNATURE_AGE_SECONDS = 5 * 60

/**
 * Official header: `TikTok-Signature: t=<unix>,s=<hex>`.
 * HMAC-SHA256 covers `"<timestamp>.<raw body>"` with the client secret.
 * A stale timestamp is rejected even when the signature matches.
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
        parts.set(element.slice(0, separator), element.slice(separator + 1))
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
    return crypto.timingSafeEqual(provided, computed)
}

export async function GET(req: NextRequest) {
    const searchParams = req.nextUrl.searchParams
    const challenge = searchParams.get("challenge")

    if (challenge) {
        logger.info("TikTok webhook verified")
        return new NextResponse(challenge, { status: 200 })
    }

    return new NextResponse("Forbidden", { status: 403 })
}

export async function POST(req: NextRequest) {
    try {
        const rawBody = await req.text()

        const signature =
            req.headers.get("tiktok-signature") ||
            req.headers.get("x-tiktok-signature")
        if (!verifySignature(rawBody, signature)) {
            logger.warn("Invalid or missing TikTok webhook signature")
            return new NextResponse("Forbidden", { status: 403 })
        }

        let body: unknown
        try {
            body = JSON.parse(rawBody)
        } catch {
            logger.warn("Invalid JSON in TikTok webhook payload")
            return new NextResponse("Bad Request", { status: 400 })
        }

        if (
            !body ||
            typeof body !== "object" ||
            !("event" in body) ||
            !("create_time" in body)
        ) {
            logger.warn("Invalid TikTok webhook event structure")
            return new NextResponse("Bad Request", { status: 400 })
        }

        const event = body as {
            event: string
            create_time: number
            content: string
        }

        const result = await handleTikTokWebhookEvent({
            event: event.event as TikTokWebhookEventType,
            create_time: event.create_time,
            content: event.content,
        })

        logger.info("TikTok webhook processed", {
            handled: result.handled,
            errors: result.errors,
        })

        return NextResponse.json({ status: "ok" }, { status: 200 })
    } catch (error) {
        logger.error(
            "TikTok webhook processing error",
            error instanceof Error ? error : new Error(String(error))
        )
        return NextResponse.json({ status: "error" }, { status: 500 })
    }
}
