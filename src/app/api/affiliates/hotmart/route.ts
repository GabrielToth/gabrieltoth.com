/**
 * POST /api/affiliates/hotmart
 *
 * Look up a Hotmart Hotlink that an operator already saved for a product.
 * The pasted URL is normalized locally and matched against the opt-in
 * HOTMART_AFFILIATE_CATALOG when configured, otherwise HOTMART_AFFILIATE_LINKS.
 * This route never fetches the URL and never builds a Hotlink from a tracking
 * code. Configured catalog misses never fall through to a product-only legacy
 * mapping.
 *
 * Unknown products return 404. A missing or invalid map returns 503.
 * See docs/api/hotmart-affiliate.md.
 *
 * Auth: public. Returned Hotlinks are the same public URLs Hotmart already
 * issued. No session is required.
 *
 * CSRF: not required. The handler is idempotent and stores nothing.
 *
 * Rate limit: shared rateLimitByKey when Upstash is configured.
 *
 * Request:
 *   Content-Type: application/json
 *   { "url": "https://hotmart.com/pt-br/products/example-course" }
 *
 * Response 200:
 *   {
 *     "success": true,
 *     "data": {
 *       "affiliateUrl": "https://go.hotmart.com/ISSUED",
 *       "productSlug": "example-course",
 *       "source": "operator_allowlist"
 *     }
 *   }
 *
 * Errors:
 *   400 invalid JSON, unexpected fields, or a URL that is not a Hotmart product
 *   403 empty user agent or oversized declared body
 *   404 product, offer, or exact source-to-issued-Hotlink mapping is not configured
 *   409 offer is inactive or ambiguous, or affiliation is not approved
 *   429 rate limit exceeded
 *   503 allowlist is missing or invalid
 *
 * Attack matrix: 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 18, 19, 20
 * SKIP: 1 (public by design; no session),
 *       11 (no state change),
 *       12 (no stored resource to race),
 *       16 (no credits, grants, or balances),
 *       17 (no per-user resource id),
 *       21 (no secret comparison; lookup is an exact map read)
 */

import { basicFirewall, getClientIp } from "@/lib/firewall"
import {
    HotmartLookupError,
    HOTMART_PRODUCT_URL_MAX_LENGTH,
    lookupHotmartRuntimeAffiliateLink,
} from "@/lib/hotmart"
import { getSecurityHeaders } from "@/lib/middleware/security-headers"
import { buildClientKey, rateLimitByKey } from "@/lib/rate-limit"
import { NextRequest, NextResponse } from "next/server"

const ALLOWED_HOSTS = ["https://www.gabrieltoth.com", "https://gabrieltoth.com"]

const ALLOWED_FIELDS = new Set(["url"])

const ERROR_MESSAGES: Record<string, string> = {
    invalid_url: "Product URL is not a valid http(s) URL",
    unsupported_host: "Only public Hotmart product URLs are accepted",
    unrecognized_product: "Hotmart product URL could not be recognized",
    not_found:
        "No exact owner-issued Hotmart Hotlink is configured for this product or offer",
    inactive_offer: "The requested Hotmart offer is inactive",
    ambiguous_offer: "The requested Hotmart offer is ambiguous",
    enrollment_required: "Hotmart affiliation is not approved for this product",
    not_configured: "Hotmart Hotlink allowlist is not configured",
    invalid_config: "Hotmart Hotlink allowlist is invalid",
    unexpected_field: "Unexpected field",
    invalid_json: "Invalid JSON body",
    invalid_body: "Body must be a JSON object",
    invalid_content_type: "Content-Type must be application/json",
    url_type: "url must be a string",
    forbidden: "Forbidden",
    rate_limited: "Too many requests. Please try again later.",
}

const STATUS_BY_CODE: Record<string, number> = {
    not_found: 404,
    inactive_offer: 409,
    ambiguous_offer: 409,
    enrollment_required: 409,
    not_configured: 503,
    invalid_config: 503,
}

function jsonError(status: number, code: string, field?: string): NextResponse {
    const base = ERROR_MESSAGES[code] || ERROR_MESSAGES.invalid_url
    const body: {
        success: false
        error: string
        code: string
        field?: string
    } = {
        success: false,
        error:
            code === "unexpected_field" && field
                ? `Unexpected field: ${field}`
                : base,
        code,
    }
    if (field) {
        body.field = field
    }
    return NextResponse.json(body, {
        status,
        headers: getSecurityHeaders(),
    })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return false
    }
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

export async function POST(request: NextRequest) {
    const firewall = basicFirewall(request, ALLOWED_HOSTS)
    if (!firewall.ok) {
        return jsonError(403, "forbidden")
    }

    const rate = await rateLimitByKey(
        buildClientKey({
            ip: getClientIp(request),
            path: "/api/affiliates/hotmart",
            userAgent: request.headers.get("user-agent"),
        })
    )
    if (!rate.success) {
        return jsonError(429, "rate_limited")
    }

    const contentType = request.headers.get("content-type") || ""
    if (!contentType.toLowerCase().includes("application/json")) {
        return jsonError(400, "invalid_content_type", "content-type")
    }

    let body: unknown
    try {
        body = await request.json()
    } catch {
        return jsonError(400, "invalid_json")
    }

    if (!isPlainObject(body)) {
        return jsonError(400, "invalid_body")
    }

    for (const key of Object.keys(body)) {
        if (!ALLOWED_FIELDS.has(key)) {
            return jsonError(400, "unexpected_field", key)
        }
    }

    if (typeof body.url !== "string") {
        return jsonError(400, "url_type", "url")
    }

    try {
        const match = lookupHotmartRuntimeAffiliateLink(body.url)
        return NextResponse.json(
            { success: true, data: match },
            { status: 200, headers: getSecurityHeaders() }
        )
    } catch (error) {
        if (error instanceof HotmartLookupError) {
            return jsonError(
                STATUS_BY_CODE[error.code] ?? 400,
                error.code,
                error.code === "not_configured" ||
                    error.code === "invalid_config"
                    ? undefined
                    : "url"
            )
        }
        return jsonError(400, "invalid_url", "url")
    }
}

export const hotmartRouteLimits = {
    maxUrlLength: HOTMART_PRODUCT_URL_MAX_LENGTH,
}
