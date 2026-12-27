import {
    AliExpressAffiliateError,
    generateAliExpressAffiliateLink,
    getAliExpressAffiliateConfig,
    validateAliExpressProductUrl,
} from "@/lib/aliexpress-affiliate"
import { buildClientKey, rateLimitByKey } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/firewall"
import { NextRequest, NextResponse } from "next/server"

const MAX_BODY_BYTES = 4096

// Attack matrix: 2,3,4,5,6,7,8,9,10,12,13,14,15,16,17,18,19,20,21
// SKIP 1: public URL conversion; no user session or account data is accessed.
// SKIP 11: same-origin public endpoint; there is no session-bound CSRF token.
export async function POST(request: NextRequest) {
    const origin = request.headers.get("origin")
    const host = request.headers.get("host")
    let originHost: string | null = null
    try {
        originHost = origin ? new URL(origin).host : null
    } catch {
        return NextResponse.json(
            { success: false, error: "Invalid request origin" },
            { status: 403 }
        )
    }
    if (!host || (originHost && originHost !== host)) {
        return NextResponse.json(
            { success: false, error: "Invalid request origin" },
            { status: 403 }
        )
    }

    const ip = getClientIp(request)
    const rate = await rateLimitByKey(
        buildClientKey({
            ip,
            path: "/api/affiliates/aliexpress",
            userAgent: request.headers.get("user-agent"),
        })
    )
    if (!rate.success) {
        return NextResponse.json(
            { success: false, error: "Too many requests" },
            { status: 429 }
        )
    }

    if (
        !request.headers
            .get("content-type")
            ?.toLowerCase()
            .startsWith("application/json")
    ) {
        return NextResponse.json(
            { success: false, error: "Content-Type must be application/json" },
            { status: 415 }
        )
    }
    const contentLengthHeader = request.headers.get("content-length")
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0
    if (!Number.isFinite(contentLength) || contentLength > MAX_BODY_BYTES) {
        return NextResponse.json(
            { success: false, error: "Request body too large" },
            { status: 413 }
        )
    }

    let body: unknown
    try {
        const rawBody = await request.text()
        if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
            return NextResponse.json(
                { success: false, error: "Request body too large" },
                { status: 413 }
            )
        }
        body = JSON.parse(rawBody) as unknown
    } catch {
        return NextResponse.json(
            { success: false, error: "Invalid JSON body" },
            { status: 400 }
        )
    }
    if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !Object.prototype.hasOwnProperty.call(body, "url") ||
        typeof (body as { url?: unknown }).url !== "string" ||
        (body as { url: string }).url.length > 2048
    ) {
        return NextResponse.json(
            { success: false, error: "Expected a single URL string" },
            { status: 400 }
        )
    }

    const config = getAliExpressAffiliateConfig()
    if (!config) {
        return NextResponse.json(
            {
                success: false,
                error: "AliExpress affiliate configuration is missing",
            },
            { status: 503 }
        )
    }
    const url = (body as { url: string }).url
    try {
        validateAliExpressProductUrl(url)
        const affiliateUrl = await generateAliExpressAffiliateLink(url, config)
        return NextResponse.json({ success: true, affiliateUrl })
    } catch (error) {
        if (error instanceof AliExpressAffiliateError) {
            const status =
                error.message === "Invalid AliExpress product URL" ? 400 : 502
            return NextResponse.json(
                { success: false, error: error.message },
                { status }
            )
        }
        return NextResponse.json(
            {
                success: false,
                error: "AliExpress affiliate service unavailable",
            },
            { status: 502 }
        )
    }
}
