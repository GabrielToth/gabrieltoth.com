import { beforeEach, describe, expect, it, vi } from "vitest"

const mockFrom = vi.hoisted(() => vi.fn())

vi.mock("@/lib/supabase/server", () => ({
    getAdminClient: () => ({ from: mockFrom }),
}))

import { claimTikTokWebhookEvent, updateTikTokPublishJob } from "./publish-jobs"

describe("TikTok publish job persistence", () => {
    beforeEach(() => {
        mockFrom.mockReset()
    })

    it("does not clear existing post fields when an event omits them", async () => {
        const eq = vi.fn().mockResolvedValue({ error: null })
        const update = vi.fn().mockReturnValue({ eq })
        mockFrom.mockReturnValue({ update })

        await updateTikTokPublishJob({
            publishId: "publish-1",
            status: "published",
        })

        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
                status: "published",
                updated_at: expect.any(String),
            })
        )
        expect(update.mock.calls[0][0]).not.toHaveProperty("post_url")
        expect(update.mock.calls[0][0]).not.toHaveProperty("fail_reason")
        expect(eq).toHaveBeenCalledWith("publish_id", "publish-1")
    })

    it("writes supplied post fields", async () => {
        const eq = vi.fn().mockResolvedValue({ error: null })
        const update = vi.fn().mockReturnValue({ eq })
        mockFrom.mockReturnValue({ update })

        await updateTikTokPublishJob({
            publishId: "publish-2",
            status: "failed",
            failReason: "frame_rate_check_failed",
        })

        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
                status: "failed",
                fail_reason: "frame_rate_check_failed",
            })
        )
    })

    it("returns false for a duplicate webhook receipt", async () => {
        const insert = vi.fn().mockResolvedValue({
            error: { code: "23505", message: "duplicate key" },
        })
        mockFrom.mockReturnValue({ insert })

        await expect(
            claimTikTokWebhookEvent({
                eventKey: "a".repeat(64),
                eventType: "post.publish.complete",
                publishId: "publish-3",
            })
        ).resolves.toBe(false)

        expect(mockFrom).toHaveBeenCalledWith("tiktok_webhook_events")
        expect(insert).toHaveBeenCalledWith({
            event_key: "a".repeat(64),
            event_type: "post.publish.complete",
            publish_id: "publish-3",
        })
    })
})
