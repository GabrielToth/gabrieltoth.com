import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
const mocks = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock("@/lib/db", () => ({ db: { query: mocks.query } }))
import { GET, PATCH } from "./route"

describe("privacy admin API authorization and input validation", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        process.env.PRIVACY_ADMIN_SECRET = "test-secret-constant"
    })
    it("rejects requests without the dedicated owner credential", async () => {
        const response = await GET(
            new NextRequest("https://example.test/api/admin/privacy-requests")
        )
        expect(response.status).toBe(401)
    })
    it("rejects wrong-length credentials without querying", async () => {
        const response = await GET(
            new NextRequest("https://example.test/api/admin/privacy-requests", {
                headers: { "x-privacy-admin": "x" },
            })
        )
        expect(response.status).toBe(401)
        expect(mocks.query).not.toHaveBeenCalled()
    })
    it("rejects malformed update payloads", async () => {
        const response = await PATCH(
            new NextRequest("https://example.test/api/admin/privacy-requests", {
                method: "PATCH",
                headers: {
                    "x-privacy-admin": "test-secret-constant",
                    "content-type": "application/json",
                },
                body: JSON.stringify({
                    id: "not-uuid",
                    status: "completed",
                    isAdmin: true,
                }),
            })
        )
        expect(response.status).toBe(400)
        expect(mocks.query).not.toHaveBeenCalled()
    })
})
