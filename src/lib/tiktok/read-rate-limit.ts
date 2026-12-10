import {
    buildAuthenticatedUserKey,
    rateLimitByKey,
    type RateLimitResult,
} from "@/lib/rate-limit"

export const TIKTOK_STATUS_LIMIT = 30
export const TIKTOK_CREATOR_INFO_LIMIT = 10
export const TIKTOK_INBOX_INIT_LIMIT = 6
export const TIKTOK_INBOX_DAILY_LIMIT = 5
const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

type PolicyName =
    | "tiktok-publish-status"
    | "tiktok-creator-info"
    | "tiktok-publish-inbox-init"
    | "tiktok-publish-inbox-daily"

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

function policyFor(policyName: PolicyName): {
    limit: number
    windowMs: number
} {
    switch (policyName) {
        case "tiktok-publish-status":
            return { limit: TIKTOK_STATUS_LIMIT, windowMs: MINUTE_MS }
        case "tiktok-creator-info":
            return { limit: TIKTOK_CREATOR_INFO_LIMIT, windowMs: MINUTE_MS }
        case "tiktok-publish-inbox-init":
            return { limit: TIKTOK_INBOX_INIT_LIMIT, windowMs: MINUTE_MS }
        case "tiktok-publish-inbox-daily":
            return { limit: TIKTOK_INBOX_DAILY_LIMIT, windowMs: DAY_MS }
    }
}

function consumeLocal(
    key: string,
    policy: { limit: number; windowMs: number },
    nowMs: number
): RateLimitResult {
    const current = windows.get(key) ?? { timestamps: [] }
    const active = current.timestamps.filter(
        stamp => nowMs - stamp < policy.windowMs
    )
    const oldest = active[0]
    const reset =
        oldest === undefined
            ? nowMs + policy.windowMs
            : oldest + policy.windowMs

    if (active.length >= policy.limit) {
        windows.set(key, { timestamps: active })
        return {
            success: false,
            limit: policy.limit,
            remaining: 0,
            reset,
        }
    }

    active.push(nowMs)
    windows.set(key, { timestamps: active })
    return {
        success: true,
        limit: policy.limit,
        remaining: policy.limit - active.length,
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
    const policy = policyFor(policyName)
    if (testNow) {
        return consumeLocal(key, policy, testNow())
    }
    return rateLimitByKey(key, policyName)
}
