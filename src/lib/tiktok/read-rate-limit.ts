import {
    buildAuthenticatedUserKey,
    RATE_LIMIT_POLICIES,
    rateLimitByKey,
    type RateLimitResult,
} from "@/lib/rate-limit"

export const TIKTOK_STATUS_LIMIT = 30
export const TIKTOK_CREATOR_INFO_LIMIT = 10
const WINDOW_MS = 60_000

type PolicyName = "tiktok-publish-status" | "tiktok-creator-info"

interface WindowState {
    timestamps: number[]
}

const windows = new Map<string, WindowState>()

/**
 * Test-only clock and store. Production routes use the distributed limiter.
 * This store is never consulted unless a test installs it.
 */
let testNow: (() => number) | null = null

export function installTikTokReadRateLimitForTests(now: () => number): void {
    testNow = now
    windows.clear()
}

export function resetTikTokReadRateLimitForTests(): void {
    testNow = null
    windows.clear()
}

function limitFor(policyName: PolicyName): number {
    return policyName === "tiktok-publish-status"
        ? TIKTOK_STATUS_LIMIT
        : TIKTOK_CREATOR_INFO_LIMIT
}

function consumeLocal(
    key: string,
    limit: number,
    nowMs: number
): RateLimitResult {
    const current = windows.get(key) ?? { timestamps: [] }
    const active = current.timestamps.filter(stamp => nowMs - stamp < WINDOW_MS)
    const oldest = active[0]
    const reset = oldest === undefined ? nowMs + WINDOW_MS : oldest + WINDOW_MS

    if (active.length >= limit) {
        windows.set(key, { timestamps: active })
        return {
            success: false,
            limit,
            remaining: 0,
            reset,
        }
    }

    active.push(nowMs)
    windows.set(key, { timestamps: active })
    return {
        success: true,
        limit,
        remaining: limit - active.length,
        reset,
    }
}

/**
 * Count one authenticated read. The user id must already be validated.
 * Without Redis, and outside tests, the shared helper allows the request.
 */
export async function limitTikTokRead(
    policyName: PolicyName,
    userId: string
): Promise<RateLimitResult> {
    const key = buildAuthenticatedUserKey(policyName, userId)
    if (testNow) {
        return consumeLocal(key, limitFor(policyName), testNow())
    }
    return rateLimitByKey(key, policyName)
}
