import { afterEach, describe, expect, it, vi } from "vitest"

describe("TikTok read rate limit", () => {
    afterEach(() => {
        vi.resetModules()
        vi.doUnmock("@/lib/rate-limit")
        delete process.env.UPSTASH_REDIS_REST_URL
        delete process.env.UPSTASH_REDIS_REST_TOKEN
    })

    it("uses the distributed limiter outside tests", async () => {
        const rateLimitByKey = vi.fn().mockResolvedValue({
            success: true,
            limit: 30,
            remaining: 29,
            reset: 123,
        })
        vi.doMock("@/lib/rate-limit", () => ({
            buildAuthenticatedUserKey: (policy: string, userId: string) =>
                `${policy}:user:${userId.trim()}`,
            rateLimitByKey,
        }))

        const { limitTikTokRead } = await import("./read-rate-limit")
        const result = await limitTikTokRead(
            "tiktok-publish-status",
            " user-1 "
        )

        expect(result.success).toBe(true)
        expect(rateLimitByKey).toHaveBeenCalledWith(
            "tiktok-publish-status:user:user-1",
            "tiktok-publish-status"
        )
    })

    it("does not create a process memory limiter when Redis is absent", async () => {
        const { limitTikTokRead, TIKTOK_STATUS_LIMIT } =
            await import("./read-rate-limit")
        const results = []
        for (let i = 0; i < TIKTOK_STATUS_LIMIT + 5; i++) {
            results.push(
                await limitTikTokRead("tiktok-publish-status", "user-1")
            )
        }
        expect(results.every(result => result.success)).toBe(true)
        expect(results[0]?.limit).toBe(9999)
    })

    it("enforces inbox initialization and daily share limits per user", async () => {
        const {
            installTikTokReadRateLimitForTests,
            limitTikTokRead,
            resetTikTokReadRateLimitForTests,
            TIKTOK_INBOX_DAILY_LIMIT,
            TIKTOK_INBOX_INIT_LIMIT,
        } = await import("./read-rate-limit")
        let now = 1_700_000_000_000
        installTikTokReadRateLimitForTests(() => now)

        for (let attempt = 0; attempt < TIKTOK_INBOX_INIT_LIMIT; attempt++) {
            expect(
                (await limitTikTokRead("tiktok-publish-inbox-init", "user-1"))
                    .success
            ).toBe(true)
        }
        expect(
            (await limitTikTokRead("tiktok-publish-inbox-init", "user-1"))
                .success
        ).toBe(false)

        for (let attempt = 0; attempt < TIKTOK_INBOX_DAILY_LIMIT; attempt++) {
            expect(
                (await limitTikTokRead("tiktok-publish-inbox-daily", "user-1"))
                    .success
            ).toBe(true)
        }
        expect(
            (await limitTikTokRead("tiktok-publish-inbox-daily", "user-1"))
                .success
        ).toBe(false)

        now += 24 * 60 * 60 * 1000
        expect(
            (await limitTikTokRead("tiktok-publish-inbox-daily", "user-1"))
                .success
        ).toBe(true)
        resetTikTokReadRateLimitForTests()
    })
})
