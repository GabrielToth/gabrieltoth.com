/**
 * POST /api/affiliates/mercado-livre
 *
 * Resolve a customer-pasted Mercado Livre product URL to the exact official
 * affiliate URL the owner already configured. The mapping is empty by default.
 * This route never fabricates, rewrites, or attributes a link.
 *
 * Amazon Associates is not handled here.
 *
 * Body: { "url": string }
 * Success: { "available": true, "affiliateUrl": string }
 * Miss:    { "available": false, "code": "unavailable" | "invalid_url" | "unsupported_host" }
 *
 * Attack matrix: 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 16, 18, 19, 20, 21
 * SKIP: 1 — public lookup, no session. Identity is not an input.
 * SKIP: 11 — no session and no state change; CSRF does not apply.
 * SKIP: 12 — read-only lookup, no shared mutable state.
 * SKIP: 17 — no user-owned resource id.
 */

import { getClientIp } from "@/lib/firewall"
import { buildClientKey, rateLimitByKey } from "@/lib/rate-limit"
import {
    MAX_MERCADO_LIVRE_URL_LENGTH,
    resolveMercadoLivreAffiliateLink,
} from "@/lib/affiliates/mercado-livre-mapping"
import { NextRequest, NextResponse } from "next/server"

const PATH = "/api/affiliates/mercado-livre"
const MAX_BODY_BYTES = 8192
const ALLOWED_FIELDS = new Set(["url"])

const NO_STORE_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
}

function json(body: Record<string, unknown>, status: number): NextResponse {
    return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

function unavailable(code: "unavailable" | "invalid_url" | "unsupported_host") {
    return json({ available: false, code }, code === "unavailable" ? 200 : 400)
}

export async function POST(request: NextRequest): Promise<NextResponse> {
    const clientIP = getClientIp(request)
    const userAgent = request.headers.get("user-agent") || "unknown"
    const key = buildClientKey({
        ip: clientIP,
        path: PATH,
        userAgent,
    })
    const limit = await rateLimitByKey(key)
    if (!limit.success) {
        return json({ available: false, code: "rate_limited" }, 429)
    }

    const contentLength = Number(request.headers.get("content-length") || 0)
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return json({ available: false, code: "payload_too_large" }, 413)
    }

    const contentType = request.headers.get("content-type") || ""
    if (!contentType.toLowerCase().includes("application/json")) {
        return json({ available: false, code: "unsupported_media_type" }, 415)
    }

    const rawBody = await request.text()
    if (rawBody.length > MAX_BODY_BYTES) {
        return json({ available: false, code: "payload_too_large" }, 413)
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(rawBody)
    } catch {
        return json({ available: false, code: "invalid_body" }, 400)
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return json({ available: false, code: "invalid_body" }, 400)
    }

    const record = parsed as Record<string, unknown>
    const keys = Object.keys(record)
    if (keys.some(field => !ALLOWED_FIELDS.has(field))) {
        return json({ available: false, code: "invalid_body" }, 400)
    }
    if (!("url" in record)) {
        return json({ available: false, code: "invalid_body" }, 400)
    }

    const url = record.url
    if (typeof url !== "string") {
        return json({ available: false, code: "invalid_url" }, 400)
    }
    if (
        !url.trim() ||
        url.trim().length > MAX_MERCADO_LIVRE_URL_LENGTH ||
        /[\u0000-\u001f\u007f]/.test(url)
    ) {
        return unavailable("invalid_url")
    }

    const result = resolveMercadoLivreAffiliateLink(url)
    if (!result.available || !result.affiliateUrl) {
        return unavailable(result.code ?? "unavailable")
    }

    return json({ available: true, affiliateUrl: result.affiliateUrl }, 200)
}
