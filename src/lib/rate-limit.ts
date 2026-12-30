import { Ratelimit } from "@upstash/ratelimit"
import { Redis } from "@upstash/redis"

export interface RateLimitResult {
    success: boolean
    limit: number
    remaining: number
    reset: number
}

const ratelimits = new Map<string, Ratelimit>()

export interface RateLimitOptions {
    limit?: number
    window?: `${number} m`
}

/** @internal Test-only reset for cached limiter instances */
export function resetRateLimiterForTests(): void {
    ratelimits.clear()
}

function getRatelimiter(options: RateLimitOptions = {}): Ratelimit | null {
    try {
        const limit = options.limit ?? 5
        const window = options.window ?? "15 m"
        const key = `${limit}:${window}`
        const existing = ratelimits.get(key)
        if (existing) return existing
        const url = process.env.UPSTASH_REDIS_REST_URL
        const token = process.env.UPSTASH_REDIS_REST_TOKEN
        if (!url || !token) return null

        const redis = new Redis({ url, token })
        const ratelimit = new Ratelimit({
            redis,
            limiter: Ratelimit.slidingWindow(limit, window),
            analytics: true,
            prefix:
                limit === 5 && window === "15 m"
                    ? "rate-limit"
                    : `rate-limit:${key}`,
        })
        ratelimits.set(key, ratelimit)
        return ratelimit
    } catch {
        return null
    }
}

export async function rateLimitByKey(
    key: string,
    options: RateLimitOptions = {}
): Promise<RateLimitResult> {
    const rl = getRatelimiter(options)
    if (!rl) {
        // No rate limiter configured; allow by default
        return {
            success: true,
            limit: 9999,
            remaining: 9998,
            reset: Date.now() + 1000,
        }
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
