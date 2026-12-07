import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
const mocks = vi.hoisted(() => ({ query: vi.fn(), transaction: vi.fn() }))
vi.mock("@/lib/db", () => ({
    db: { query: mocks.query, transaction: mocks.transaction },
}))
import { POST } from "./route"

describe("privacy erasure worker", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        process.env.CRON_SECRET = "cron-secret-constant"
        mocks.transaction.mockImplementation(async fn =>
            fn({ query: mocks.query })
        )
    })
    it("rejects unauthenticated cron calls", async () => {
        const response = await POST(
            new NextRequest("https://example.test/api/cron/privacy-erasure", {
                method: "POST",
            })
        )
        expect(response.status).toBe(401)
        expect(mocks.query).not.toHaveBeenCalled()
    })
    it("deletes only users whose grace period has elapsed", async () => {
        mocks.query
            .mockResolvedValueOnce({ rows: [{ id: "user-1" }] })
            .mockResolvedValueOnce({ rowCount: 1 })
        const response = await POST(
            new NextRequest("https://example.test/api/cron/privacy-erasure", {
                method: "POST",
                headers: { authorization: "Bearer cron-secret-constant" },
            })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
            success: true,
            deleted: 1,
        })
    })
})
