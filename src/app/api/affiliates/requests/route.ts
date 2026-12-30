import {
    createHash,
    createHmac,
    randomBytes,
    timingSafeEqual,
} from "node:crypto"
import {
    AffiliateRequestPlatform,
    isAffiliateRequestPlatform,
    validateAffiliateDestination,
    validateAffiliateProductUrl,
} from "@/lib/affiliates/request-validation"
import { getAdminClient } from "@/lib/supabase/server"
import { buildClientKey, rateLimitByKey } from "@/lib/rate-limit"
import { NextRequest, NextResponse } from "next/server"

/**
 * POST /api/affiliates/requests
 *
 * Public actions submit a supported product URL or check a high-entropy,
 * opaque request capability. Operator actions use a platform-specific bearer
 * secret to claim, complete, release, reject, register, or revoke an exact
 * owner-issued mapping. This handler never fetches a submitted URL or creates
 * an affiliate URL.
 *
 * Feature activation requires AFFILIATE_REQUESTS_ENABLED=true and the private
 * Supabase service-role environment. Operator tokens are configured separately
 * with AFFILIATE_OPERATOR_TOKEN_<PLATFORM>. Requests expire after
 * AFFILIATE_REQUEST_TTL_HOURS (default 168 hours); claims expire after
 * AFFILIATE_REQUEST_LEASE_SECONDS (default 300 seconds). The database enforces
 * a global queue cap and a per-client pending cap.
 *
 * All responses are no-store. Public responses contain only the contracted
 * pending, ready, unavailable, expired, or disabled status shape.
 */

const PATH = "/api/affiliates/requests"
const MAX_BODY_BYTES = 8192
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const NO_STORE_HEADERS = {
    "Cache-Control": "no-store, max-age=0",
    Pragma: "no-cache",
    "X-Content-Type-Options": "nosniff",
    Vary: "Authorization, Origin",
}
const STATUS_RATE_LIMIT = { limit: 40, window: "15 m" } as const
const STATUS_CLIENT_RATE_LIMIT = { limit: 240, window: "15 m" } as const
const OPERATOR_RATE_LIMIT = { limit: 120, window: "15 m" } as const

type RequestBody = Record<string, unknown>
type RpcObject = Record<string, unknown>

const OPERATOR_ACTIONS = new Set([
    "claim",
    "complete",
    "release",
    "reject",
    "register",
    "revoke",
])

const FIELDS_BY_ACTION: Record<string, readonly string[]> = {
    submit: ["action", "platform", "url"],
    status: ["action", "token"],
    claim: ["action", "platform"],
    complete: ["action", "platform", "id", "leaseToken", "affiliateUrl"],
    release: ["action", "platform", "id", "leaseToken"],
    reject: ["action", "platform", "id", "leaseToken"],
    register: ["action", "platform", "url", "affiliateUrl"],
    revoke: ["action", "platform", "url"],
}

function json(body: RpcObject, status = 200): NextResponse {
    return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

function publicStatus(
    status: "pending" | "ready" | "unavailable" | "expired" | "disabled",
    fields: RpcObject = {},
    httpStatus = 200
): NextResponse {
    return json({ status, ...fields }, httpStatus)
}

function readPositiveInteger(
    envName: string,
    defaultValue: number,
    minimum: number,
    maximum: number
): number | null {
    const raw = process.env[envName]
    if (raw === undefined || raw === "") return defaultValue
    if (!/^[1-9]\d{0,5}$/.test(raw)) return null
    const value = Number(raw)
    return value >= minimum && value <= maximum ? value : null
}

function featureConfiguration() {
    if (
        process.env.AFFILIATE_REQUESTS_ENABLED !== "true" ||
        !process.env.NEXT_PUBLIC_SUPABASE_URL ||
        !process.env.SUPABASE_SERVICE_ROLE_KEY
    ) {
        return null
    }

    const ttlHours = readPositiveInteger(
        "AFFILIATE_REQUEST_TTL_HOURS",
        168,
        1,
        720
    )
    const leaseSeconds = readPositiveInteger(
        "AFFILIATE_REQUEST_LEASE_SECONDS",
        300,
        30,
        3600
    )
    const maxQueueSize = readPositiveInteger(
        "AFFILIATE_REQUEST_QUEUE_MAX",
        500,
        1,
        5000
    )
    const maxPendingForClient = readPositiveInteger(
        "AFFILIATE_REQUEST_PENDING_PER_CLIENT",
        5,
        1,
        20
    )
    if (
        ttlHours === null ||
        leaseSeconds === null ||
        maxQueueSize === null ||
        maxPendingForClient === null
    ) {
        return null
    }

    return {
        ttlSeconds: ttlHours * 60 * 60,
        leaseSeconds,
        maxQueueSize,
        maxPendingForClient,
    }
}

function hashToken(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex")
}

function hashClient(ip: string): string {
    return createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY || "")
        .update(ip.slice(0, 128), "utf8")
        .digest("hex")
}

function operatorEnvName(platform: AffiliateRequestPlatform): string {
    const suffix: Record<AffiliateRequestPlatform, string> = {
        "mercado-livre": "MERCADO_LIVRE",
        hotmart: "HOTMART",
        aliexpress: "ALIEXPRESS",
        shopee: "SHOPEE",
    }
    return `AFFILIATE_OPERATOR_TOKEN_${suffix[platform]}`
}

function configuredOperatorTokens(): string[] {
    return (
        [
            "mercado-livre",
            "hotmart",
            "aliexpress",
            "shopee",
        ] as AffiliateRequestPlatform[]
    )
        .map(platform => process.env[operatorEnvName(platform)])
        .filter((token): token is string => Boolean(token))
}

function operatorTokenConfiguration(
    platform: AffiliateRequestPlatform
): boolean | null {
    const configured = process.env[operatorEnvName(platform)]
    if (
        !configured ||
        configured.length < 32 ||
        /[\u0000-\u0020\u007f]/.test(configured)
    ) {
        return null
    }

    const configuredTokens = configuredOperatorTokens()
    if (new Set(configuredTokens).size !== configuredTokens.length) return false
    return true
}

function trustedClientIp(request: NextRequest): string {
    // Vercel overwrites this platform header with the connection IP. Do not
    // trust X-Forwarded-For or other client-controlled headers here.
    if (process.env.VERCEL === "1") {
        const ip = request.headers.get("x-real-ip")?.trim()
        if (ip && ip.length <= 128) return ip
    }
    return "unattributed-client"
}

function hasStrongOperatorToken(
    request: NextRequest,
    platform: AffiliateRequestPlatform
): boolean | null {
    const configuration = operatorTokenConfiguration(platform)
    if (configuration !== true) return configuration
    const configured = process.env[operatorEnvName(platform)]!

    const authorization = request.headers.get("authorization") || ""
    const match = /^Bearer ([A-Za-z0-9._~+/-]+)$/i.exec(authorization)
    if (!match) return false

    const suppliedHash = createHash("sha256").update(match[1]).digest()
    const expectedHash = createHash("sha256").update(configured).digest()
    return timingSafeEqual(suppliedHash, expectedHash)
}

function hasSameOrigin(request: NextRequest): boolean {
    const origin = request.headers.get("origin")
    if (!origin) return false

    let parsedOrigin: URL
    let requestUrl: URL
    try {
        parsedOrigin = new URL(origin)
        requestUrl = new URL(request.url)
    } catch {
        return false
    }

    const host = request.headers.get("host")
    const forwardedHost = request.headers.get("x-forwarded-host")
    return (
        parsedOrigin.origin === requestUrl.origin &&
        (!host || host.toLowerCase() === requestUrl.host.toLowerCase()) &&
        (!forwardedHost ||
            forwardedHost.toLowerCase() === requestUrl.host.toLowerCase())
    )
}

function readJsonString(raw: string, cursor: { index: number }): string | null {
    const start = cursor.index
    if (raw[cursor.index] !== '"') return null
    cursor.index += 1
    while (cursor.index < raw.length) {
        const character = raw[cursor.index]
        if (character === "\\") {
            cursor.index += 2
            continue
        }
        if (character === '"') {
            cursor.index += 1
            try {
                return JSON.parse(raw.slice(start, cursor.index)) as string
            } catch {
                return null
            }
        }
        cursor.index += 1
    }
    return null
}

function containsDuplicateJsonKeys(raw: string): boolean {
    const cursor = { index: 0 }
    const skipWhitespace = () => {
        while (/\s/.test(raw[cursor.index] || "")) cursor.index += 1
    }

    const readValue = (depth: number): boolean => {
        if (depth > 64) return false
        skipWhitespace()
        const current = raw[cursor.index]
        if (current === '"') return readJsonString(raw, cursor) !== null
        if (current === "[") {
            cursor.index += 1
            skipWhitespace()
            if (raw[cursor.index] === "]") {
                cursor.index += 1
                return true
            }
            while (cursor.index < raw.length) {
                if (!readValue(depth + 1)) return false
                skipWhitespace()
                if (raw[cursor.index] === "]") {
                    cursor.index += 1
                    return true
                }
                if (raw[cursor.index] !== ",") return false
                cursor.index += 1
            }
            return false
        }
        if (current === "{") {
            cursor.index += 1
            skipWhitespace()
            const keys = new Set<string>()
            if (raw[cursor.index] === "}") {
                cursor.index += 1
                return true
            }
            while (cursor.index < raw.length) {
                skipWhitespace()
                const key = readJsonString(raw, cursor)
                if (key === null || keys.has(key)) return false
                keys.add(key)
                skipWhitespace()
                if (raw[cursor.index] !== ":") return false
                cursor.index += 1
                if (!readValue(depth + 1)) return false
                skipWhitespace()
                if (raw[cursor.index] === "}") {
                    cursor.index += 1
                    return true
                }
                if (raw[cursor.index] !== ",") return false
                cursor.index += 1
            }
            return false
        }

        const start = cursor.index
        while (
            cursor.index < raw.length &&
            !",}] \t\r\n".includes(raw[cursor.index])
        ) {
            cursor.index += 1
        }
        return cursor.index > start
    }

    return !readValue(0)
}

function isPlainObject(value: unknown): value is RequestBody {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return false
    }
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

type BodyParseResult = { body: RequestBody } | { errorStatus: 400 | 413 | 415 }

async function parseBody(request: NextRequest): Promise<BodyParseResult> {
    const contentType = request.headers.get("content-type") || ""
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?\s*$/i.test(contentType)) {
        return { errorStatus: 415 }
    }

    const declaredLength = request.headers.get("content-length")
    if (declaredLength !== null && !/^\d+$/.test(declaredLength)) {
        return { errorStatus: 400 }
    }
    if (declaredLength !== null && Number(declaredLength) > MAX_BODY_BYTES) {
        return { errorStatus: 413 }
    }

    const reader = request.body?.getReader()
    if (!reader) return { errorStatus: 400 }

    const chunks: Uint8Array[] = []
    let totalBytes = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            totalBytes += value.byteLength
            if (totalBytes > MAX_BODY_BYTES) {
                await reader.cancel()
                return { errorStatus: 413 }
            }
            chunks.push(value)
        }
    } catch {
        return { errorStatus: 400 }
    } finally {
        reader.releaseLock()
    }

    const bytes = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }

    let raw: string
    try {
        raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
            bytes
        )
    } catch {
        return { errorStatus: 400 }
    }
    if (raw.startsWith("\uFEFF") || containsDuplicateJsonKeys(raw)) {
        return { errorStatus: 400 }
    }

    try {
        const parsed: unknown = JSON.parse(raw)
        return isPlainObject(parsed) ? { body: parsed } : { errorStatus: 400 }
    } catch {
        return { errorStatus: 400 }
    }
}

function hasExactFields(body: RequestBody, action: string): boolean {
    const expected = FIELDS_BY_ACTION[action]
    if (!expected || Object.keys(body).length !== expected.length) return false
    return Object.keys(body).every(field => expected.includes(field))
}

function readRpcObject(value: unknown): RpcObject | null {
    const unwrapped = Array.isArray(value) ? value[0] : value
    if (
        !unwrapped ||
        typeof unwrapped !== "object" ||
        Array.isArray(unwrapped)
    ) {
        return null
    }
    return unwrapped as RpcObject
}

async function callRpc(
    name: string,
    params: Record<string, unknown>
): Promise<RpcObject | null> {
    const { data, error } = await getAdminClient().rpc(name, params)
    if (error) {
        if (error.code === "53400") throw new Error("rate_limited")
        throw new Error("storage_unavailable")
    }
    return readRpcObject(data)
}

function operatorAuthorized(
    request: NextRequest,
    platform: AffiliateRequestPlatform
): boolean | null {
    return hasStrongOperatorToken(request, platform)
}

async function publicRateLimit(
    request: NextRequest,
    action: "submit"
): Promise<boolean> {
    const ip = trustedClientIp(request)
    const rate = await rateLimitByKey(
        buildClientKey({
            ip,
            path: `${PATH}:${action}`,
            userAgent: request.headers.get("user-agent")?.slice(0, 128),
        })
    )
    return rate.success
}

function limitedResponse(reset: number): NextResponse {
    const secondsUntilReset = Number.isFinite(reset)
        ? Math.ceil((reset - Date.now()) / 1000)
        : 30
    const retryAfterSeconds = Math.min(3600, Math.max(1, secondsUntilReset))
    return publicStatus("unavailable", { retryAfterSeconds }, 429)
}

function validToken(value: unknown): value is string {
    return typeof value === "string" && TOKEN_PATTERN.test(value)
}

function validId(value: unknown): value is string {
    return typeof value === "string" && UUID_PATTERN.test(value)
}

function requiredString(value: unknown, maxLength = 2048): value is string {
    return (
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= maxLength &&
        value.trim() === value &&
        !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
    )
}

async function handleSubmit(
    request: NextRequest,
    body: RequestBody,
    config: NonNullable<ReturnType<typeof featureConfiguration>>
): Promise<NextResponse> {
    if (!hasSameOrigin(request)) return publicStatus("unavailable", {}, 403)
    if (!(await publicRateLimit(request, "submit"))) {
        return publicStatus("unavailable", {}, 429)
    }
    if (
        !isAffiliateRequestPlatform(body.platform) ||
        !requiredString(body.url) ||
        !validateAffiliateProductUrl(body.platform, body.url)
    ) {
        return publicStatus("unavailable", {}, 400)
    }
    if (operatorTokenConfiguration(body.platform) !== true) {
        return publicStatus("unavailable")
    }

    const token = randomBytes(32).toString("base64url")
    const clientHash = hashClient(trustedClientIp(request))
    const result = await callRpc("affiliate_request_submit", {
        p_platform: body.platform,
        p_source_url: body.url,
        p_capability_hash: hashToken(token),
        p_client_hash: clientHash,
        p_ttl_seconds: config.ttlSeconds,
        p_max_pending_for_client: config.maxPendingForClient,
        p_max_queue_size: config.maxQueueSize,
    })

    if (
        result?.status === "ready" &&
        requiredString(result.affiliateUrl) &&
        validateAffiliateDestination(body.platform, result.affiliateUrl)
    ) {
        return publicStatus("ready", { affiliateUrl: result.affiliateUrl })
    }
    if (result?.status === "pending" || result?.status === "claimed") {
        return publicStatus("pending", { token, retryAfterSeconds: 30 })
    }
    if (result?.status === "expired") return publicStatus("expired")
    return publicStatus("unavailable")
}

async function handleStatus(
    request: NextRequest,
    body: RequestBody
): Promise<NextResponse> {
    if (!hasSameOrigin(request)) return publicStatus("unavailable", {}, 403)
    if (!validToken(body.token)) return publicStatus("unavailable", {}, 400)

    const clientRate = await rateLimitByKey(
        buildClientKey({
            ip: hashClient(trustedClientIp(request)),
            path: `${PATH}:status:client`,
        }),
        STATUS_CLIENT_RATE_LIMIT
    )
    if (!clientRate.success) return limitedResponse(clientRate.reset)

    const rate = await rateLimitByKey(
        buildClientKey({
            ip: hashToken(body.token),
            path: `${PATH}:status`,
        }),
        STATUS_RATE_LIMIT
    )
    if (!rate.success) return limitedResponse(rate.reset)

    const result = await callRpc("affiliate_request_status", {
        p_capability_hash: hashToken(body.token),
    })
    if (result?.status === "pending" || result?.status === "claimed") {
        const retryAfterSeconds =
            typeof result.retryAfterSeconds === "number" &&
            Number.isInteger(result.retryAfterSeconds) &&
            result.retryAfterSeconds > 0
                ? Math.min(result.retryAfterSeconds, 3600)
                : 30
        return publicStatus("pending", { retryAfterSeconds })
    }
    if (
        result?.status === "ready" &&
        isAffiliateRequestPlatform(result.platform) &&
        requiredString(result.affiliateUrl) &&
        validateAffiliateDestination(result.platform, result.affiliateUrl)
    ) {
        return publicStatus("ready", { affiliateUrl: result.affiliateUrl })
    }
    if (result?.status === "expired") return publicStatus("expired")
    return publicStatus("unavailable")
}

async function handleOperator(
    request: NextRequest,
    body: RequestBody,
    config: NonNullable<ReturnType<typeof featureConfiguration>>
): Promise<NextResponse> {
    if (!isAffiliateRequestPlatform(body.platform)) {
        return publicStatus("unavailable", {}, 400)
    }
    const authorized = operatorAuthorized(request, body.platform)
    if (authorized === null) return publicStatus("disabled", {}, 503)
    if (!authorized) return publicStatus("unavailable", {}, 401)

    const token = /^Bearer ([A-Za-z0-9._~+/-]+)$/i.exec(
        request.headers.get("authorization") || ""
    )?.[1]
    if (!token) return publicStatus("unavailable", {}, 401)
    const operatorRate = await rateLimitByKey(
        buildClientKey({
            ip: hashToken(token),
            path: `${PATH}:operator:${body.platform}`,
        }),
        OPERATOR_RATE_LIMIT
    )
    if (!operatorRate.success) return limitedResponse(operatorRate.reset)

    const platform = body.platform
    if (body.action === "claim") {
        const leaseToken = randomBytes(32).toString("base64url")
        const result = await callRpc("affiliate_request_claim", {
            p_platform: platform,
            p_lease_hash: hashToken(leaseToken),
            p_lease_seconds: config.leaseSeconds,
        })
        if (result?.status !== "claimed" || !validId(result.requestId)) {
            return json({ status: "empty" })
        }
        if (
            !isAffiliateRequestPlatform(result.platform) ||
            !requiredString(result.sourceUrl)
        ) {
            return publicStatus("unavailable", {}, 503)
        }
        return json({
            status: "claimed",
            id: result.requestId,
            leaseToken,
            url: result.sourceUrl,
            platform: result.platform,
        })
    }

    if (body.action === "complete") {
        if (
            !validId(body.id) ||
            !validToken(body.leaseToken) ||
            !requiredString(body.affiliateUrl) ||
            !validateAffiliateDestination(platform, body.affiliateUrl)
        ) {
            return publicStatus("unavailable", {}, 400)
        }
        await callRpc("affiliate_request_complete", {
            p_id: body.id,
            p_lease_hash: hashToken(body.leaseToken),
            p_affiliate_url: body.affiliateUrl,
            p_operator_platform: platform,
        })
        return json({ status: "ready" })
    }

    if (body.action === "release" || body.action === "reject") {
        if (!validId(body.id) || !validToken(body.leaseToken)) {
            return publicStatus("unavailable", {}, 400)
        }
        await callRpc(
            body.action === "release"
                ? "affiliate_request_release"
                : "affiliate_request_reject",
            {
                p_id: body.id,
                p_lease_hash: hashToken(body.leaseToken),
                p_platform: platform,
            }
        )
        return json({
            status: body.action === "release" ? "pending" : "unavailable",
        })
    }

    if (
        !requiredString(body.url) ||
        !validateAffiliateProductUrl(platform, body.url)
    ) {
        return publicStatus("unavailable", {}, 400)
    }

    if (body.action === "register") {
        if (
            !requiredString(body.affiliateUrl) ||
            !validateAffiliateDestination(platform, body.affiliateUrl)
        ) {
            return publicStatus("unavailable", {}, 400)
        }
        await callRpc("affiliate_request_register", {
            p_platform: platform,
            p_source_url: body.url,
            p_affiliate_url: body.affiliateUrl,
            p_operator_platform: platform,
        })
        return json({ status: "ready" })
    }

    if (body.action === "revoke") {
        await callRpc("affiliate_request_revoke", {
            p_platform: platform,
            p_source_url: body.url,
            p_operator_platform: platform,
        })
        return json({ status: "unavailable" })
    }

    return publicStatus("unavailable", {}, 400)
}

export async function POST(request: NextRequest): Promise<NextResponse> {
    const config = featureConfiguration()
    if (!config) return publicStatus("disabled", {}, 503)

    try {
        const parsed = await parseBody(request)
        if ("errorStatus" in parsed) {
            return publicStatus("unavailable", {}, parsed.errorStatus)
        }
        const body = parsed.body
        if (typeof body.action !== "string")
            return publicStatus("unavailable", {}, 400)
        if (!hasExactFields(body, body.action)) {
            return publicStatus("unavailable", {}, 400)
        }
        if (OPERATOR_ACTIONS.has(body.action)) {
            return await handleOperator(request, body, config)
        }
        if (request.headers.has("authorization")) {
            return publicStatus("unavailable", {}, 401)
        }
        if (body.action === "submit")
            return await handleSubmit(request, body, config)
        if (body.action === "status") return await handleStatus(request, body)
        return publicStatus("unavailable", {}, 400)
    } catch (error) {
        if (error instanceof Error && error.message === "rate_limited") {
            return publicStatus("unavailable", { retryAfterSeconds: 30 }, 429)
        }
        return publicStatus("unavailable", {}, 503)
    }
}
