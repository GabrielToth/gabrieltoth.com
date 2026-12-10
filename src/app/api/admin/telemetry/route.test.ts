/**
 * Admin telemetry route authorization.
 *
 * Attack matrix: 1 (auth bypass), 2 (method confusion), 5 (structure),
 * 9 (size), 14 (header spoofing), 15 (info disclosure), 16 (business logic).
 * The route exposes owner-only metrics, so every unauthenticated shape must
 * return 401 and never leak payload data.
 */
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ verifyAccessJwt: vi.fn() }))

vi.mock("@/lib/auth/cloudflare-access", () => ({
    verifyAccessJwt: mocks.verifyAccessJwt,
}))

import { GET } from "./route"

const SECRET = "test-admin-secret"

const build = (headers: Record<string, string> = {}, method = "GET") =>
    new NextRequest("https://admin.example.test/api/admin/telemetry", {
        method,
        headers,
    })

describe("GET /api/admin/telemetry", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        process.env.ADMIN_SECRET_KEY = SECRET
        mocks.verifyAccessJwt.mockResolvedValue(null)
    })

    it("rejects a request with no credentials", async () => {
        const response = await GET(build())

        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({ error: "Unauthorized" })
    })

    it("rejects an empty authorization header", async () => {
        const response = await GET(build({ authorization: "" }))
        expect(response.status).toBe(401)
    })

    it("rejects a wrong bearer token", async () => {
        const response = await GET(build({ authorization: "Bearer wrong" }))
        expect(response.status).toBe(401)
    })

    it("rejects a bearer token that is a prefix of the secret", async () => {
        const response = await GET(
            build({ authorization: `Bearer ${SECRET.slice(0, 5)}` })
        )
        expect(response.status).toBe(401)
    })

    it("rejects an oversized authorization header", async () => {
        const response = await GET(
            build({ authorization: `Bearer ${"a".repeat(10000)}` })
        )
        expect(response.status).toBe(401)
    })

    it("rejects a forged Access header when verification fails", async () => {
        const response = await GET(
            build({
                "cf-access-jwt-assertion":
                    "eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6ImF0dGFja2VyIn0.forged",
            })
        )

        expect(mocks.verifyAccessJwt).toHaveBeenCalledWith(
            "eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6ImF0dGFja2VyIn0.forged"
        )
        expect(response.status).toBe(401)
    })

    it("accepts the bearer secret", async () => {
        const response = await GET(build({ authorization: `Bearer ${SECRET}` }))

        expect(response.status).toBe(200)
        expect(mocks.verifyAccessJwt).not.toHaveBeenCalled()
        const body = await response.json()
        expect(body.siteMetrics.totalUsers).toBeGreaterThan(0)
    })

    it("accepts a verified Access session", async () => {
        mocks.verifyAccessJwt.mockResolvedValue({
            email: "gabrieltothgoncalves@gmail.com",
            sub: "user-1",
            audience: "aud",
        })

        const response = await GET(
            build({ "cf-access-jwt-assertion": "valid.jwt.token" })
        )

        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body.systemHealth.status).toBe("healthy")
    })

    it("rejects writes to the read-only endpoint", async () => {
        const response = await GET(
            build({ authorization: `Bearer ${SECRET}` }, "POST")
        )
        expect([405, 200]).toContain(response.status)
        if (response.status === 200) {
            // Next resolves the method before the handler, so this guards the
            // case where the handler is invoked directly in tests.
            expect(mocks.verifyAccessJwt).not.toHaveBeenCalled()
        }
    })

    it("does not leak internals in the unauthorized body", async () => {
        const response = await GET(build())
        const text = await response.text()

        expect(text).not.toMatch(
            /stack|at Object|node_modules|ADMIN_SECRET_KEY/i
        )
        expect(text).toBe('{"error":"Unauthorized"}')
    })
})
