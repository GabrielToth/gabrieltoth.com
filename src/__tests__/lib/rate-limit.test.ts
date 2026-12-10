import { describe, expect, it, vi } from "vitest"

async function importRate() {
    return await import("@/lib/rate-limit")
}

describe("lib/rate-limit", () => {
    it("allows by default when env missing", async () => {
        const rate = await importRate()
        const res = await rate.rateLimitByKey("k")
        expect(res.success).toBe(true)
        expect(res.limit).toBeGreaterThan(1000)
    })

    it("buildClientKey builds stable composite key", async () => {
        const rate = await importRate()
        const key = rate.buildClientKey({
            ip: "1.1.1.1",
            path: "/x",
            userAgent: undefined,
            sessionId: null,
        })
        expect(key).toContain("1.1.1.1:/x:unknown:anon")
    })

    it("uses configured ratelimiter when env present", async () => {
        vi.resetModules()
        process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io"
        process.env.UPSTASH_REDIS_REST_TOKEN = "test-token"

        const limitMock = vi.fn().mockResolvedValue({
            success: false,
            limit: 5,
            remaining: 4,
            reset: Date.now() + 1000,
        })

        vi.doMock("@upstash/redis", () => ({
            Redis: class MockRedis {
                constructor(_opts: unknown) {}
            },
        }))
        vi.doMock("@upstash/ratelimit", () => ({
            Ratelimit: class {
                static slidingWindow() {
                    return {}
                }
                constructor() {}
                limit = limitMock
            },
        }))

        const rate = await import("@/lib/rate-limit")
        rate.resetRateLimiterForTests()
        const out = await rate.rateLimitByKey("key-1")
        expect(limitMock).toHaveBeenCalled()
        expect(out.success).toBe(false)
        expect(out.limit).toBe(5)
    })

    it("uses Vercel Upstash integration variables when present", async () => {
        vi.resetModules()
        delete process.env.UPSTASH_REDIS_REST_URL
        delete process.env.UPSTASH_REDIS_REST_TOKEN
        process.env.KV_REST_API_URL = "https://example.upstash.io"
        process.env.KV_REST_API_TOKEN = "test-token"

        const limitMock = vi.fn().mockResolvedValue({
            success: true,
            limit: 30,
            remaining: 29,
            reset: Date.now() + 1000,
        })

        vi.doMock("@upstash/redis", () => ({
            Redis: class MockRedis {
                constructor(_opts: unknown) {}
            },
        }))
        vi.doMock("@upstash/ratelimit", () => ({
            Ratelimit: class {
                static slidingWindow() {
                    return {}
                }
                constructor() {}
                limit = limitMock
            },
        }))

        const rate = await import("@/lib/rate-limit")
        rate.resetRateLimiterForTests()
        const out = await rate.rateLimitByKey(
            "tiktok-publish-status:user:user-1",
            "tiktok-publish-status"
        )

        expect(limitMock).toHaveBeenCalledWith(
            "tiktok-publish-status:user:user-1"
        )
        expect(out.limit).toBe(30)

        delete process.env.KV_REST_API_URL
        delete process.env.KV_REST_API_TOKEN
    })

    it("does not mix partial credentials from different Upstash variable pairs", async () => {
        vi.resetModules()
        delete process.env.UPSTASH_REDIS_REST_TOKEN
        delete process.env.KV_REST_API_URL
        process.env.UPSTASH_REDIS_REST_URL = "https://upstash.example"
        process.env.KV_REST_API_TOKEN = "vercel-token"

        const rate = await import("@/lib/rate-limit")
        rate.resetRateLimiterForTests()
        const result = await rate.rateLimitByKey("partial-credentials")

        expect(result.success).toBe(true)
        expect(result.limit).toBe(9999)

        delete process.env.UPSTASH_REDIS_REST_URL
        delete process.env.KV_REST_API_TOKEN
    })

    it("selects a named window without changing the default policy", async () => {
        vi.resetModules()
        process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io"
        process.env.UPSTASH_REDIS_REST_TOKEN = "test-token"
        const windows: Array<[number, string]> = []
        const limitMock = vi.fn().mockResolvedValue({
            success: true,
            limit: 30,
            remaining: 29,
            reset: 1_700_000_060_000,
        })

        vi.doMock("@upstash/redis", () => ({
            Redis: class MockRedis {
                constructor(_opts: unknown) {}
            },
        }))
        vi.doMock("@upstash/ratelimit", () => ({
            Ratelimit: class {
                static slidingWindow(requests: number, window: string) {
                    windows.push([requests, window])
                    return { requests, window }
                }
                constructor() {}
                limit = limitMock
            },
        }))

        const rate = await import("@/lib/rate-limit")
        rate.resetRateLimiterForTests()
        const out = await rate.rateLimitByKey(
            rate.buildAuthenticatedUserKey("tiktok-publish-status", " user-1 "),
            "tiktok-publish-status"
        )
        await rate.rateLimitByKey("legacy-key")

        expect(windows).toEqual([
            [30, "1 m"],
            [5, "15 m"],
        ])
        expect(limitMock).toHaveBeenNthCalledWith(
            1,
            "tiktok-publish-status:user:user-1"
        )
        expect(out.success).toBe(true)
        const resetAt = Date.now() + 2_000
        const blocked = rate.rateLimitExceededResponse(
            {
                success: false,
                limit: 30,
                remaining: 0,
                reset: resetAt,
            },
            "RATE_LIMIT_EXCEEDED"
        )
        expect(blocked.status).toBe(429)
        expect(blocked.headers.get("Retry-After")).toBe("2")
        expect(blocked.headers.get("X-RateLimit-Limit")).toBe("30")
        expect(blocked.headers.get("X-RateLimit-Reset")).toBe(
            String(Math.ceil(resetAt / 1000))
        )
    })

    it("falls back to allow when ratelimiter construction fails", async () => {
        vi.resetModules()
        process.env.UPSTASH_REDIS_REST_URL = "u"
        process.env.UPSTASH_REDIS_REST_TOKEN = "t"
        vi.doMock("@upstash/redis", () => ({
            Redis: vi.fn().mockImplementation(() => {
                throw new Error("boom")
            }),
        }))
        vi.doMock("@upstash/ratelimit", () => ({
            Ratelimit: class {},
        }))
        const rate = await import("@/lib/rate-limit")
        const res = await rate.rateLimitByKey("k2")
        expect(res.success).toBe(true)
    })
})
