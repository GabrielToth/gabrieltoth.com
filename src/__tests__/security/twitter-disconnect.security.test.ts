/**
 * Security Tests for POST /api/oauth/disconnect/twitter — Attack Matrix
 *
 * Attack matrix applicable rows:
 * 1  (auth bypass — missing/invalid session)
 * 2  (HTTP method confusion)
 * 3  (type attacks — body)
 * 4  (value attacks — body)
 * 5  (structure attacks — body)
 * 6  (prototype pollution — body)
 * 7  (injection — body fields)
 * 8  (unicode/encoding — body)
 * 9  (size attacks — body)
 * 10 (rate limiting)
 * 11 (CSRF — session-bound, no body mutation)
 * 12 (race conditions — concurrent disconnects)
 * 13 (Content-Type confusion)
 * 14 (HTTP header attacks)
 * 15 (info disclosure — error messages)
 * 16 (business logic — double disconnect / not linked)
 * 17 (IDOR — deletes only the session user's token)
 * 19 (mass assignment — extra body fields)
 *
 * SKIP:
 *   18 (path traversal) — no filename params
 *   20 (SSRF) — no URL params; returns a constant revoke URL
 *   21 (timing side-channel) — all paths return JSON
 */

import { POST } from "@/app/api/oauth/disconnect/twitter/route"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const {
    mockGetServerSession,
    mockRateLimitByKey,
    mockDeleteToken,
    mockUpdate,
    mockEq,
    mockFrom,
} = vi.hoisted(() => ({
    mockGetServerSession: vi.fn(),
    mockRateLimitByKey: vi.fn(),
    mockDeleteToken: vi.fn(),
    mockUpdate: vi.fn(),
    mockEq: vi.fn(),
    mockFrom: vi.fn(),
}))

vi.mock("@/lib/auth/get-server-session", () => ({
    getServerSession: mockGetServerSession,
}))

vi.mock("@/lib/rate-limit", () => ({
    rateLimitByKey: mockRateLimitByKey,
}))

vi.mock("@/lib/token-store", () => ({
    getTokenStore: () => ({
        deleteToken: mockDeleteToken,
    }),
}))

vi.mock("@/lib/logger", () => ({
    createLogger: () => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}))

vi.mock("@supabase/supabase-js", () => ({
    createClient: () => ({
        from: mockFrom,
    }),
}))

const URL = "http://localhost:3000/api/oauth/disconnect/twitter"

function makePostRequest(
    body: unknown = {},
    headers: Record<string, string> = {}
): NextRequest {
    return new NextRequest(URL, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...headers,
        },
        body: body === null ? null : JSON.stringify(body),
    })
}

describe("POST /api/oauth/disconnect/twitter — Attack Matrix", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockGetServerSession.mockResolvedValue({
            user: { id: "user-123" },
        })
        mockRateLimitByKey.mockResolvedValue({
            success: true,
            limit: 100,
            remaining: 99,
            reset: Date.now() + 60_000,
        })
        mockDeleteToken.mockResolvedValue(true)
        mockFrom.mockReturnValue({ update: mockUpdate })
        mockUpdate.mockReturnValue({ eq: mockEq })
        mockEq.mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
        })
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe("Row 1 — Auth bypass", () => {
        it("rejects a missing session", async () => {
            mockGetServerSession.mockResolvedValue(null)

            const response = await POST(makePostRequest())

            expect(response.status).toBe(401)
            await expect(response.json()).resolves.toEqual({
                error: "Unauthorized",
            })
            expect(mockDeleteToken).not.toHaveBeenCalled()
        })

        it("rejects a session without user id and ignores x-user-id header", async () => {
            mockGetServerSession.mockResolvedValue({ user: {} })

            const response = await POST(
                makePostRequest({}, { "x-user-id": "victim-user" })
            )

            expect(response.status).toBe(401)
            expect(mockDeleteToken).not.toHaveBeenCalled()
        })
    })

    describe("Row 2 — HTTP method confusion", () => {
        it("does not expose GET/PUT/DELETE handlers", async () => {
            const route =
                await import("@/app/api/oauth/disconnect/twitter/route")

            expect(Object.keys(route)).toEqual(["POST"])
        })
    })

    describe("Row 10 — Rate limiting", () => {
        it("returns 429 when the user exceeds the limit", async () => {
            mockRateLimitByKey.mockResolvedValue({
                success: false,
                limit: 1,
                remaining: 0,
                reset: Date.now() + 60_000,
            })

            const response = await POST(makePostRequest())

            expect(response.status).toBe(429)
            expect(mockDeleteToken).not.toHaveBeenCalled()
        })
    })

    describe("Rows 3-9, 11, 13, 19 — body and header attacks", () => {
        it.each([
            ["object", { userId: "victim-user" }],
            ["array", ["victim-user"]],
            ["null", null],
            ["string", "payload"],
            ["deep nesting", { a: { b: { c: { d: 1 } } } }],
            [
                "prototype pollution",
                JSON.parse('{"__proto__":{"role":"admin"}}'),
            ],
        ])(
            "ignores %s body and deletes only the session user's token",
            async (_, body) => {
                const response = await POST(makePostRequest(body))

                expect(response.status).toBe(200)
                expect(mockDeleteToken).toHaveBeenCalledWith(
                    "user-123",
                    "twitter"
                )
                expect(mockDeleteToken).not.toHaveBeenCalledWith(
                    "victim-user",
                    "twitter"
                )
            }
        )

        it("handles malformed JSON, unusual Content-Type and oversized bodies", async () => {
            const malformed = new NextRequest(URL, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: "{not-json",
            })
            const textPlain = new NextRequest(URL, {
                method: "POST",
                headers: { "Content-Type": "text/plain" },
                body: "x".repeat(100_000),
            })

            expect((await POST(malformed)).status).toBe(200)
            expect((await POST(textPlain)).status).toBe(200)
            expect(mockDeleteToken).toHaveBeenCalledTimes(2)
        })

        it("returns a constant revoke URL and does not reflect headers", async () => {
            const response = await POST(
                makePostRequest({}, { "x-forwarded-host": "evil.example" })
            )

            const body = await response.json()
            expect(body.revokeUrl).toBe("https://x.com/settings/connected_apps")
            expect(JSON.stringify(body)).not.toContain("evil.example")
        })
    })

    describe("Rows 12, 15, 16 — business logic and concurrency", () => {
        it("succeeds idempotently when the token is already gone", async () => {
            mockDeleteToken.mockResolvedValue(false)

            const response = await POST(makePostRequest())

            expect(response.status).toBe(200)
            expect((await response.json()).success).toBe(true)
        })

        it("returns 500 without leaking details when token deletion fails", async () => {
            mockDeleteToken.mockRejectedValue(
                new Error("database password leaked")
            )

            const response = await POST(makePostRequest())
            const body = await response.json()

            expect(response.status).toBe(500)
            expect(JSON.stringify(body)).not.toContain("password")
        })

        it("still succeeds locally if updating social_networks fails", async () => {
            mockUpdate.mockReturnValue({
                eq: vi.fn().mockReturnValue({
                    eq: vi
                        .fn()
                        .mockResolvedValue({ error: { message: "db down" } }),
                }),
            })

            const response = await POST(makePostRequest())

            expect(response.status).toBe(200)
            expect(mockDeleteToken).toHaveBeenCalledWith("user-123", "twitter")
        })

        it("handles concurrent disconnect requests without throwing", async () => {
            const results = await Promise.all([
                POST(makePostRequest()),
                POST(makePostRequest()),
                POST(makePostRequest()),
            ])

            expect(results.map(r => r.status)).toEqual([200, 200, 200])
        })
    })
})
