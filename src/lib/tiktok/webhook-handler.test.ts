import { beforeEach, describe, expect, it, vi } from "vitest"
import type { TikTokWebhookEvent } from "./webhook-types"

const mockFrom = vi.hoisted(() => vi.fn())
const mockClaimEvent = vi.hoisted(() => vi.fn())
const mockUpdateJob = vi.hoisted(() => vi.fn())

vi.mock("@/lib/supabase/server", () => ({
    getAdminClient: () => ({ from: mockFrom }),
}))

vi.mock("@/lib/tiktok/publish-jobs", () => ({
    claimTikTokWebhookEvent: mockClaimEvent,
    updateTikTokPublishJob: mockUpdateJob,
}))

vi.mock("@/lib/logger", () => ({
    createLogger: () => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}))

import { handleTikTokWebhookEvent } from "./webhook-handler"

interface QueryResult {
    data?: unknown
    error?: { message: string } | null
}

/**
 * Builds a chainable query stub. `await` resolves to the configured result,
 * matching the Supabase builder, which is thenable.
 */
function query(result: QueryResult) {
    const builder: Record<string, unknown> = {}
    const chain = () => builder
    for (const method of ["select", "delete", "eq", "in"]) {
        builder[method] = vi.fn(chain)
    }
    builder.then = (
        resolve: (value: QueryResult) => unknown,
        reject: (reason: unknown) => unknown
    ) => Promise.resolve(result).then(resolve, reject)
    return builder
}

function makeEvent(
    eventType: string,
    content: Record<string, unknown>,
    userOpenId = "open-123"
): TikTokWebhookEvent {
    return {
        client_key: "test-client-key",
        event: eventType,
        create_time: 1700000000,
        user_openid: userOpenId,
        content: JSON.stringify(content),
    }
}

describe("handleTikTokWebhookEvent", () => {
    beforeEach(() => {
        mockFrom.mockReset()
        mockClaimEvent.mockReset().mockResolvedValue(true)
        mockUpdateJob.mockReset().mockResolvedValue(undefined)
    })

    describe("authorization.removed", () => {
        it("deletes the revoked user's token and linked account", async () => {
            const queries = [
                query({ data: [{ user_id: "user-1" }], error: null }),
                query({ error: null }),
                query({ error: null }),
            ]
            mockFrom.mockImplementation(() => queries.shift())

            const result = await handleTikTokWebhookEvent(
                makeEvent("authorization.removed", { reason: 1 })
            )

            expect(result).toEqual({
                handled: 1,
                errors: 0,
                details: ["processed:authorization.removed"],
            })
            expect(mockFrom).toHaveBeenNthCalledWith(1, "social_networks")

            const tokenQuery = mockFrom.mock.results[1].value
            expect(mockFrom).toHaveBeenNthCalledWith(2, "oauth_tokens")
            expect(tokenQuery.delete).toHaveBeenCalled()
            expect(tokenQuery.eq).toHaveBeenCalledWith("platform", "tiktok")
            expect(tokenQuery.in).toHaveBeenCalledWith("user_id", ["user-1"])

            const linkQuery = mockFrom.mock.results[2].value
            expect(mockFrom).toHaveBeenNthCalledWith(3, "social_networks")
            expect(linkQuery.delete).toHaveBeenCalled()
            expect(linkQuery.eq).toHaveBeenCalledWith(
                "platform_user_id",
                "open-123"
            )
            expect(mockClaimEvent).toHaveBeenCalledTimes(1)
        })

        it("removes the link when no local user is found", async () => {
            mockFrom.mockImplementation(() => query({ data: [], error: null }))

            const result = await handleTikTokWebhookEvent(
                makeEvent("authorization.removed", { reason: 2 })
            )

            expect(result.errors).toBe(0)
            expect(mockFrom).toHaveBeenCalledTimes(2)
            expect(mockFrom).not.toHaveBeenCalledWith("oauth_tokens")
        })

        it("does not claim the event when account cleanup fails", async () => {
            mockFrom.mockImplementation(() =>
                query({
                    data: null,
                    error: { message: "private database detail" },
                })
            )

            const result = await handleTikTokWebhookEvent(
                makeEvent("authorization.removed", { reason: 1 })
            )

            expect(result.errors).toBe(1)
            expect(mockClaimEvent).not.toHaveBeenCalled()
            expect(result.details).toEqual(["error:authorization.removed"])
        })

        it("rejects a missing user open id", async () => {
            const result = await handleTikTokWebhookEvent(
                makeEvent("authorization.removed", { reason: 1 }, "")
            )

            expect(result.errors).toBe(1)
            expect(mockFrom).not.toHaveBeenCalled()
            expect(mockClaimEvent).not.toHaveBeenCalled()
        })
    })

    describe("Content Posting API events", () => {
        it.each([
            {
                event: "post.publish.failed",
                content: {
                    publish_id: "publish-1",
                    reason: "spam_risk",
                    publish_type: "DIRECT_POST",
                },
                update: {
                    publishId: "publish-1",
                    status: "failed",
                    failReason: "spam_risk",
                },
            },
            {
                event: "post.publish.complete",
                content: {
                    publish_id: "publish-2",
                    publish_type: "DIRECT_POST",
                },
                update: {
                    publishId: "publish-2",
                    status: "published",
                },
            },
            {
                event: "post.publish.inbox_delivered",
                content: {
                    publish_id: "publish-3",
                    publish_type: "INBOX_SHARE",
                },
                update: {
                    publishId: "publish-3",
                    status: "processing",
                },
            },
            {
                event: "post.publish.publicly_available",
                content: {
                    publish_id: "publish-4",
                    post_id: "post-4",
                    publish_type: "DIRECT_POST",
                },
                update: {
                    publishId: "publish-4",
                    status: "published",
                },
            },
            {
                event: "post.publish.no_longer_publicaly_available",
                content: {
                    publish_id: "publish-5",
                    post_id: "post-5",
                    publish_type: "DIRECT_POST",
                },
                update: {
                    publishId: "publish-5",
                    status: "published",
                },
            },
        ])("updates the job for $event", async ({ event, content, update }) => {
            const result = await handleTikTokWebhookEvent(
                makeEvent(event, content)
            )

            expect(result.errors).toBe(0)
            expect(result.handled).toBe(1)
            expect(mockUpdateJob).toHaveBeenCalledWith(update)
            expect(mockClaimEvent).toHaveBeenCalledWith(
                expect.objectContaining({
                    eventType: event,
                    publishId: content.publish_id,
                    eventKey: expect.stringMatching(/^[a-f0-9]{64}$/),
                })
            )
        })

        it("keeps duplicate delivery safe and uses the same event key", async () => {
            mockClaimEvent
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(false)
            const event = makeEvent("post.publish.complete", {
                publish_id: "publish-duplicate",
                publish_type: "DIRECT_POST",
            })

            const first = await handleTikTokWebhookEvent(event)
            const duplicate = await handleTikTokWebhookEvent(event)

            expect(first.errors).toBe(0)
            expect(duplicate.errors).toBe(0)
            expect(duplicate.details).toEqual([
                "duplicate:post.publish.complete",
            ])
            expect(mockUpdateJob).toHaveBeenCalledTimes(2)
            expect(mockClaimEvent.mock.calls[0][0].eventKey).toBe(
                mockClaimEvent.mock.calls[1][0].eventKey
            )
        })

        it("allows TikTok to retry when job persistence fails", async () => {
            mockUpdateJob.mockRejectedValueOnce(
                new Error("private database detail")
            )

            const result = await handleTikTokWebhookEvent(
                makeEvent("post.publish.failed", {
                    publish_id: "publish-retry",
                    reason: "internal",
                    publish_type: "DIRECT_POST",
                })
            )

            expect(result.errors).toBe(1)
            expect(result.details).toEqual(["error:post.publish.failed"])
            expect(mockClaimEvent).not.toHaveBeenCalled()
        })

        it("returns an error when the receipt write fails after an idempotent update", async () => {
            mockClaimEvent.mockRejectedValueOnce(
                new Error("private database detail")
            )

            const result = await handleTikTokWebhookEvent(
                makeEvent("post.publish.complete", {
                    publish_id: "publish-receipt-failure",
                    publish_type: "DIRECT_POST",
                })
            )

            expect(result.errors).toBe(1)
            expect(mockUpdateJob).toHaveBeenCalledTimes(1)
        })
    })

    describe("other documented event families", () => {
        it("logs Video Kit events without treating share ids as publish ids", async () => {
            const result = await handleTikTokWebhookEvent(
                makeEvent("video.upload.failed", { share_id: "share-1" })
            )

            expect(result.errors).toBe(0)
            expect(mockUpdateJob).not.toHaveBeenCalled()
            expect(mockClaimEvent).toHaveBeenCalledWith(
                expect.objectContaining({ publishId: undefined })
            )
        })

        it("records the Data Portability event without a user id", async () => {
            const result = await handleTikTokWebhookEvent({
                client_key: "test-client-key",
                event: "portability.download.ready",
                create_time: 1700000000,
                content: JSON.stringify({ request_id: 123 }),
            })

            expect(result.errors).toBe(0)
            expect(mockClaimEvent).toHaveBeenCalledTimes(1)
        })

        it("acknowledges unknown event names without applying mutations", async () => {
            const result = await handleTikTokWebhookEvent(
                makeEvent("unknown.event", {})
            )

            expect(result).toEqual({
                handled: 0,
                errors: 0,
                details: ["unhandled"],
            })
            expect(mockUpdateJob).not.toHaveBeenCalled()
            expect(mockClaimEvent).not.toHaveBeenCalled()
        })
    })
})
