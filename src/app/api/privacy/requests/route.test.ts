import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({
    session: vi.fn(),
    csrf: vi.fn(),
    query: vi.fn(),
    transaction: vi.fn(),
}))
vi.mock("@/lib/auth/get-server-session", () => ({
    getServerSession: mocks.session,
}))
vi.mock("@/lib/middleware/api-csrf-middleware", () => ({
    validateCsrfFromRequest: mocks.csrf,
}))
vi.mock("@/lib/db", () => ({
    db: { query: mocks.query, transaction: mocks.transaction },
}))

import { GET, POST } from "./route"

describe("privacy subject API", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.session.mockResolvedValue({
            user: { id: "a3c9ef95-f189-4a64-b1b5-a987581da1b2" },
        })
        mocks.csrf.mockResolvedValue({ valid: true })
        mocks.transaction.mockImplementation(async fn =>
            fn({ query: mocks.query })
        )
    })

    it("rejects unauthenticated listing", async () => {
        mocks.session.mockResolvedValue(null)
        const response = await GET(
            new NextRequest("https://example.test/api/privacy/requests")
        )
        expect(response.status).toBe(401)
    })

    it("lists only the active user's requests", async () => {
        mocks.query.mockResolvedValue({ rows: [] })
        const response = await GET(
            new NextRequest("https://example.test/api/privacy/requests")
        )
        expect(response.status).toBe(200)
        expect(mocks.query.mock.calls[0][1]).toEqual([
            "a3c9ef95-f189-4a64-b1b5-a987581da1b2",
        ])
    })

    it("requires CSRF on creation", async () => {
        mocks.csrf.mockResolvedValue({ valid: false })
        const response = await POST(
            new NextRequest("https://example.test/api/privacy/requests", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ type: "access" }),
            })
        )
        expect(response.status).toBe(403)
    })

    it.each([
        [],
        null,
        { type: "access", isAdmin: true },
        { type: "__proto__" },
        { type: "erasure", reason: "x".repeat(10001) },
    ])("rejects malformed request body", async body => {
        const response = await POST(
            new NextRequest("https://example.test/api/privacy/requests", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-csrf-token": "csrf",
                },
                body: JSON.stringify(body),
            })
        )
        expect(response.status).toBe(400)
        expect(mocks.query).not.toHaveBeenCalled()
    })

    it("requires a platform for revocation", async () => {
        const response = await POST(
            new NextRequest("https://example.test/api/privacy/requests", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-csrf-token": "csrf",
                },
                body: JSON.stringify({ type: "revoke_platform" }),
            })
        )
        expect(response.status).toBe(400)
    })
})
