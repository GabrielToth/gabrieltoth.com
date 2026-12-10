import { Ratelimit } from "@upstash/ratelimit"
import { Redis } from "@upstash/redis"

export interface RateLimitResult {
    success: boolean
    limit: number
    remaining: number
    reset: number
}

let ratelimit: Ratelimit | null = null
const namedRatelimiters = new Map<string, Ratelimit>()

/**
 * Named sliding windows for routes that cannot share the default policy.
 * Status checks stay at the TikTok Get Post Status quota of 30 per minute,
 * which still allows one poll every two seconds for 120 attempts.
 * Creator info is not a poll, so it uses a tighter window.
 */
export const RATE_LIMIT_POLICIES = {
    default: { requests: 5, window: "15 m" },
    "tiktok-publish-status": { requests: 30, window: "1 m" },
    "tiktok-creator-info": { requests: 10, window: "1 m" },
    "tiktok-publish-inbox-init": { requests: 6, window: "1 m" },
    "tiktok-publish-inbox-daily": { requests: 5, window: "24 h" },
} as const

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES

/** @internal Test-only reset for module singleton */
export function resetRateLimiterForTests(): void {
    ratelimit = null
    namedRatelimiters.clear()
}

function readRedisCredentials(): { url: string; token: string } | null {
    const upstashUrl = process.env.UPSTASH_REDIS_REST_URL
    const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN
    if (upstashUrl && upstashToken) {
        return { url: upstashUrl, token: upstashToken }
    }

    const vercelUrl = process.env.KV_REST_API_URL
    const vercelToken = process.env.KV_REST_API_TOKEN
    if (vercelUrl && vercelToken) {
        return { url: vercelUrl, token: vercelToken }
    }

    return null
}

function getRatelimiter(): Ratelimit | null {
    try {
        if (ratelimit) return ratelimit
        const credentials = readRedisCredentials()
        if (!credentials) return null

        const policy = RATE_LIMIT_POLICIES.default
        const redis = new Redis(credentials)
        ratelimit = new Ratelimit({
            redis,
            limiter: Ratelimit.slidingWindow(policy.requests, policy.window),
            analytics: true,
            prefix: "rate-limit",
        })
        return ratelimit
    } catch {
        return null
    }
}

function getNamedRatelimiter(
    policyName: RateLimitPolicyName
): Ratelimit | null {
    try {
        const existing = namedRatelimiters.get(policyName)
        if (existing) return existing
        const credentials = readRedisCredentials()
        if (!credentials) return null

        const policy = RATE_LIMIT_POLICIES[policyName]
        const limiter = new Ratelimit({
            redis: new Redis(credentials),
            limiter: Ratelimit.slidingWindow(policy.requests, policy.window),
            analytics: true,
            prefix: `rate-limit:${policyName}`,
        })
        namedRatelimiters.set(policyName, limiter)
        return limiter
    } catch {
        return null
    }
}

function allowWithoutLimiter(): RateLimitResult {
    return {
        success: true,
        limit: 9999,
        remaining: 9998,
        reset: Date.now() + 1000,
    }
}

export async function rateLimitByKey(
    key: string,
    policyName: RateLimitPolicyName = "default"
): Promise<RateLimitResult> {
    const rl =
        policyName === "default"
            ? getRatelimiter()
            : getNamedRatelimiter(policyName)
    if (!rl) {
        // No distributed limiter configured. Do not fall back to process memory.
        return allowWithoutLimiter()
    }
    const res = await rl.limit(key)
    return {
        success: res.success,
        limit: res.limit,
        remaining: res.remaining,
        reset: res.reset,
    }
}

export function buildClientKey(params: {
    ip: string
    path: string
    userAgent?: string | null
    sessionId?: string | null
}): string {
    const ua = params.userAgent || "unknown"
    const sid = params.sessionId || "anon"
    return `${params.ip}:${params.path}:${ua}:${sid}`
}

/**
 * Build a limiter key from a session user id that has already been validated.
 * Callers must not pass headers, query values, or unvalidated session fields.
 */
export function buildAuthenticatedUserKey(
    policyName: RateLimitPolicyName,
    userId: string
): string {
    return `${policyName}:user:${userId.trim()}`
}

export function rateLimitHeaders(
    result: RateLimitResult
): Record<string, string> {
    const retryAfterSeconds = Math.max(
        1,
        Math.ceil((result.reset - Date.now()) / 1000)
    )
    return {
        "Retry-After": String(retryAfterSeconds),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": String(Math.max(0, result.remaining)),
        "X-RateLimit-Reset": String(Math.ceil(result.reset / 1000)),
    }
}

export function rateLimitExceededResponse(
    result: RateLimitResult,
    error: string
): Response {
    return Response.json(
        { success: false, error },
        {
            status: 429,
            headers: rateLimitHeaders(result),
        }
    )
}
