import { basicFirewall, getClientIp } from "@/lib/firewall"
import { buildClientKey, rateLimitByKey } from "@/lib/rate-limit"
import { generateShopeeShortLink } from "@/lib/shopee-affiliate"
import {
    findShopeeAffiliateLink,
    normalizeShopeeSourceUrl,
} from "@/lib/shopee"
import { NextRequest, NextResponse } from "next/server"

/**
 * POST /api/affiliates/shopee/short-link
 *
 * Calls Shopee Brazil's official Affiliate Open API `generateShortLink`
 * GraphQL mutation for an HTTPS shopee.com.br URL. Optional `subIds` are
 * restricted to at most five alphanumeric/underscore/hyphen values (50 chars).
 * Input: `{ originUrl: string, subIds?: string[] }`; JSON body max: 8 KB.
 *
 * 200 success: `{ success: true, available: true, shortLink: string }`.
 * 200 unavailable: `{ success: false, available: false, error: "UNAVAILABLE" }`.
 * 429 rate limit; 400 invalid input; 502 upstream failure/rejection.
 * On unavailable/upstream failure, the server may return an exact owner-issued
 * link from SHOPEE_AFFILIATE_LINK_MAP. The map is never exposed to the client.
 *
 * Credentials are server-only: SHOPEE_AFFILIATE_APP_ID and
 * SHOPEE_AFFILIATE_SECRET. They are never logged/returned. Shopee's published
 * quota is 2000 calls/hour, error code 10030. Shopee's docs do not describe
 * account eligibility or credential prerequisites.
 *
 * Security: strict JSON and field allowlist, size/type/length validation,
 * rejects pollution keys and non-Shopee hosts; shared firewall and app rate
 * limit apply. Only JSON is accepted, no forms/multipart. CSRF is intentionally
 * not required: this public conversion creates no session and mutates no user
 * state, like the public contact/work-with-us forms; production firewall checks
 * same-origin Origin/Referer against this site. No auth/user resource is used.
 *
 * Attack matrix: 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 20
 * SKIP 1: public conversion, no session or user identity.
 * SKIP 11: public endpoint, no session; same-origin firewall documented above.
 * SKIP 12: no local mutable resource; external call mocked and conversion is
 *          idempotent for the same URL.
 * SKIP 16: no balances, roles, or credits.
 * SKIP 17: no resource identifiers or user-owned objects.
 * SKIP 18: no filesystem path inputs.
 * SKIP 19: allowlist rejects every extra body property (covered by row 5).
 * SKIP 21: no secret-dependent response/timing branch; details are generic.
 */
const MAX_BODY_BYTES = 8 * 1024
const MAX_URL_LENGTH = 2048
const MAX_SUB_IDS = 5
const MAX_SUB_ID_LENGTH = 50
const ALLOWED_KEYS = ["originUrl", "subIds"]
const ALLOWED_HOSTS = ["https://www.gabrieltoth.com", "https://gabrieltoth.com"]

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false
    }
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

function hasDuplicateJsonKeys(raw: string): boolean {
    let index = 0
    const skipWhitespace = () => {
        while (/\s/.test(raw[index] || "")) index += 1
    }
    const readString = (): string | null => {
        const start = index
        if (raw[index] !== '"') return null
        index += 1
        while (index < raw.length) {
            if (raw[index] === "\\") {
                index += 2
                continue
            }
            if (raw[index] === '"') {
                index += 1
                try {
                    return JSON.parse(raw.slice(start, index)) as string
                } catch {
                    return null
                }
            }
            index += 1
        }
        return null
    }
    const readValue = (): boolean => {
        skipWhitespace()
        if (raw[index] === '"') return readString() !== null
        if (raw[index] === "{") {
            index += 1
            skipWhitespace()
            const keys = new Set<string>()
            if (raw[index] === "}") {
                index += 1
                return true
            }
            while (index < raw.length) {
                skipWhitespace()
                const key = readString()
                if (key === null || keys.has(key)) return false
                keys.add(key)
                skipWhitespace()
                if (raw[index] !== ":") return false
                index += 1
                if (!readValue()) return false
                skipWhitespace()
                if (raw[index] === "}") {
                    index += 1
                    return true
                }
                if (raw[index] !== ",") return false
                index += 1
            }
            return false
        }
        if (raw[index] === "[") {
            index += 1
            skipWhitespace()
            if (raw[index] === "]") {
                index += 1
                return true
            }
            while (index < raw.length) {
                if (!readValue()) return false
                skipWhitespace()
                if (raw[index] === "]") {
                    index += 1
                    return true
                }
                if (raw[index] !== ",") return false
                index += 1
            }
            return false
        }
        while (index < raw.length && !",}] \t\r\n".includes(raw[index])) {
            index += 1
        }
        return true
    }
    return !readValue()
}

function json(body: Record<string, unknown>, status: number): NextResponse {
    return NextResponse.json(body, {
        status,
        headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    })
}

export async function POST(request: NextRequest) {
    const clientIp = getClientIp(request)
    const userAgent = request.headers.get("user-agent") || ""
    const firewall = basicFirewall(request, ALLOWED_HOSTS)
    if (!firewall.ok) {
        return json({ success: false, error: "FORBIDDEN" }, 403)
    }

    const rate = await rateLimitByKey(
        buildClientKey({
            ip: clientIp,
            path: "/api/affiliates/shopee/short-link",
            userAgent,
        })
    )
    if (!rate.success) {
        return json({ success: false, error: "RATE_LIMITED" }, 429)
    }

    const contentType = request.headers.get("content-type") || ""
    const mediaType = contentType.split(";", 1)[0].trim().toLowerCase()
    if (mediaType !== "application/json") {
        return json({ success: false, error: "BAD_CONTENT_TYPE" }, 415)
    }

    const contentLength = Number(request.headers.get("content-length") || 0)
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return json({ success: false, error: "PAYLOAD_TOO_LARGE" }, 413)
    }

    const raw = await request.text()
    const firstCharCode = raw.charCodeAt(0)
    if (firstCharCode === 0xfeff) {
        return json({ success: false, error: "INVALID_JSON" }, 400)
    }
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
        return json({ success: false, error: "PAYLOAD_TOO_LARGE" }, 413)
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        return json({ success: false, error: "INVALID_JSON" }, 400)
    }
    if (hasDuplicateJsonKeys(raw)) {
        return json({ success: false, error: "INVALID_BODY" }, 400)
    }
    if (!isPlainObject(parsed)) {
        return json({ success: false, error: "INVALID_BODY" }, 400)
    }

    const keys = Object.keys(parsed)
    if (
        keys.some(
            key =>
                key === "__proto__" ||
                key === "constructor" ||
                key === "prototype"
        )
    ) {
        return json({ success: false, error: "INVALID_BODY" }, 400)
    }
    if (keys.some(key => !ALLOWED_KEYS.includes(key))) {
        return json({ success: false, error: "EXTRA_FIELDS" }, 400)
    }
    if (!("originUrl" in parsed)) {
        return json({ success: false, error: "MISSING_FIELDS" }, 400)
    }
    if (typeof parsed.originUrl !== "string") {
        return json({ success: false, error: "INVALID_TYPE" }, 400)
    }

    const originUrl = parsed.originUrl.trim()
    if (
        !originUrl ||
        originUrl.length > MAX_URL_LENGTH ||
        /[\u0000-\u001F\u007F\u202E]/.test(originUrl) ||
        !normalizeShopeeSourceUrl(originUrl)
    ) {
        return json({ success: false, error: "INVALID_URL" }, 400)
    }

    let subIds: string[] | undefined
    if ("subIds" in parsed) {
        if (!Array.isArray(parsed.subIds)) {
            return json({ success: false, error: "INVALID_TYPE" }, 400)
        }
        if (parsed.subIds.length > MAX_SUB_IDS) {
            return json({ success: false, error: "INVALID_URL" }, 400)
        }
        const cleaned: string[] = []
        for (const entry of parsed.subIds) {
            if (
                typeof entry !== "string" ||
                !/^[A-Za-z0-9_-]{1,50}$/.test(entry) ||
                entry.length > MAX_SUB_ID_LENGTH
            ) {
                return json({ success: false, error: "INVALID_TYPE" }, 400)
            }
            cleaned.push(entry)
        }
        subIds = cleaned
    }

    const result = await generateShopeeShortLink({ originUrl, subIds })
    if (!result.ok && result.reason !== "invalid_url") {
        const ownerIssuedLink = findShopeeAffiliateLink(
            originUrl,
            process.env.SHOPEE_AFFILIATE_LINK_MAP || ""
        )
        if (ownerIssuedLink) {
            return json(
                {
                    success: true,
                    available: false,
                    shortLink: ownerIssuedLink,
                    source: "owner_map",
                },
                200
            )
        }
    }
    if (!result.ok && result.reason === "unavailable") {
        return json(
            { success: false, available: false, error: "UNAVAILABLE" },
            200
        )
    }
    if (!result.ok && result.reason === "invalid_url") {
        return json({ success: false, error: "INVALID_URL" }, 400)
    }
    if (!result.ok && result.reason === "rate_limited") {
        return json(
            { success: false, available: true, error: "RATE_LIMITED" },
            429
        )
    }
    if (!result.ok) {
        return json(
            {
                success: false,
                available: true,
                error: result.reason === "rejected" ? "REJECTED" : "UPSTREAM",
            },
            502
        )
    }
    return json(
        { success: true, available: true, shortLink: result.shortLink },
        200
    )
}

export async function GET() {
    return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405)
}

export async function PUT() {
    return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405)
}

export async function DELETE() {
    return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405)
}
