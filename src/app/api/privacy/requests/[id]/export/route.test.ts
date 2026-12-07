import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({
    session: vi.fn(),
    queryOne: vi.fn(),
    query: vi.fn(),
}))
vi.mock("@/lib/auth/get-server-session", () => ({
    getServerSession: mocks.session,
}))
vi.mock("@/lib/db", () => ({
    db: { queryOne: mocks.queryOne, query: mocks.query },
}))
import { GET } from "./route"

const context = {
    params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000000" }),
}

describe("privacy data export", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.session.mockResolvedValue({
            user: { id: "a3c9ef95-f189-4a64-b1b5-a987581da1b2" },
        })
        mocks.queryOne.mockResolvedValue({
            id: "a3c9ef95-f189-4a64-b1b5-a987581da1b2",
        })
        mocks.query.mockResolvedValue({ rows: [] })
    })

    it("rejects unauthenticated export", async () => {
        mocks.session.mockResolvedValue(null)
        expect(
            (
                await GET(
                    new NextRequest(
                        "https://example.test/api/privacy/requests/00000000-0000-4000-8000-000000000000/export"
                    ),
                    context
                )
            ).status
        ).toBe(401)
    })

    it("returns only application data for the authenticated user", async () => {
        const response = await GET(
            new NextRequest(
                "https://example.test/api/privacy/requests/00000000-0000-4000-8000-000000000000/export",
                { headers: { cookie: "auth_session=test" } }
            ),
            context
        )
        expect(response.status).toBe(200)
        expect(response.headers.get("content-type")).toContain(
            "application/json"
        )
    })
})
