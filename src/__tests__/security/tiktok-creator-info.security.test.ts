/**
 * Security Tests for GET /api/platform/tiktok/creator-info — Attack Matrix
 *
 * Attack matrix applicable rows:
 * 1  (auth bypass — null, empty, expired, malformed, non-existent session)
 * 2  (HTTP method confusion — no POST/PUT/DELETE/PATCH handlers)
 * 3  (type attacks — query values of unexpected shapes)
 * 4  (value attacks — empty, whitespace, zero, decimal, huge numbers)
 * 5  (structure attacks — extra and duplicate query params)
 * 6  (prototype pollution — __proto__ and constructor query keys)
 * 7  (injection — SQL, XSS, command, NoSQL operators in query values)
 * 8  (unicode/encoding — emoji, null byte, control chars, RTL override)
 * 9  (size attacks — oversized query values)
 * 10 (rate limiting — 10 authenticated reads per minute per session user)
 * 12 (race conditions — concurrent reads)
 * 14 (HTTP header attacks — spoofed forwarding and host headers)
 * 15 (info disclosure — errors stay generic, no stack or paths)
 * 17 (IDOR — caller identity comes only from the session)
 * 21 (timing side-channel — missing and invalid sessions fail the same way)
 *
 * SKIP:
 *   11 (CSRF) — safe GET, no cookie mutation or state change
 *   13 (Content-Type) — GET has no request body
 *   16 (business logic) — read of the session user's own creator options
 *   18 (path traversal) — no filename or directory parameter
 *   19 (mass assignment) — no body and no writable fields
 *   20 (SSRF) — query values are ignored; the upstream URL is fixed
 */

import { GET } from "@/app/api/platform/tiktok/creator-info/route"
import { getValidTikTokToken } from "@/lib/tiktok/get-valid-token"
import {
    installTikTokReadRateLimitForTests,
    resetTikTokReadRateLimitForTests,
    TIKTOK_CREATOR_INFO_LIMIT,
} from "@/lib/tiktok/read-rate-limit"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.hoisted(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = ""
    process.env.SUPABASE_SERVICE_ROLE_KEY = ""
})

const mockQueryCreatorInfo = vi.hoisted(() =>
    vi.fn().mockResolvedValue({
        creatorUsername: "creator",
        creatorNickname: "Creator",
        privacyLevelOptions: ["SELF_ONLY"],
        commentDisabled: false,
        duetDisabled: false,
        stitchDisabled: false,
        maxVideoPostDurationSec: 180,
    })
)

const mockGetServerSession = vi.hoisted(() =>
    vi.fn().mockResolvedValue({ user: { id: "test-user-123" } })
)

vi.mock("@/lib/tiktok/config", () => ({
    getTikTokConfig: () => ({
        oauth: {
            clientKey: "test-client-key",
            clientSecret: "test-client-secret",
            redirectUri: "http://localhost:3000/api/oauth/callback/tiktok",
            scopes: ["user.info.basic", "video.publish"],
            apiVersion: "v2",
        },
        rateLimit: {
            linkingAttemptsPerHour: 5,
            publishAttemptsPerHour: 6,
        },
        security: { tokenExpiryBufferMs: 300000 },
    }),
    resetTikTokConfig: vi.fn(),
}))

vi.mock("@/lib/tiktok/oauth-service", () => ({
    getTikTokOAuthService: () => ({
        initialize: vi.fn().mockResolvedValue(undefined),
        queryCreatorInfo: mockQueryCreatorInfo,
    }),
    resetTikTokOAuthService: vi.fn(),
}))

vi.mock("@/lib/tiktok/get-valid-token", () => ({
    getValidTikTokToken: vi.fn().mockResolvedValue("mock-user-token"),
}))

vi.mock("@/lib/logger", () => ({
    createLogger: () => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}))

vi.mock("@/lib/auth/get-server-session", () => ({
    getServerSession: mockGetServerSession,
}))

const ROUTE = "http://localhost/api/platform/tiktok/creator-info"

function makeGet(
    url = ROUTE,
    headers: Record<string, string> = {}
): NextRequest {
    return new NextRequest(url, { method: "GET", headers })
}

describe("GET /api/platform/tiktok/creator-info — Attack Matrix", () => {
    let now = 1_700_000_000_000

    beforeEach(() => {
        now = 1_700_000_000_000
        installTikTokReadRateLimitForTests(() => now)
        vi.clearAllMocks()
        mockGetServerSession.mockResolvedValue({
            user: { id: "test-user-123" },
        })
        vi.mocked(getValidTikTokToken).mockResolvedValue("mock-user-token")
        mockQueryCreatorInfo.mockResolvedValue({
            creatorUsername: "creator",
            privacyLevelOptions: ["SELF_ONLY"],
            maxVideoPostDurationSec: 180,
        })
    })

    afterEach(() => {
        resetTikTokReadRateLimitForTests()
        vi.clearAllMocks()
    })

    describe("Row 1 — Auth bypass", () => {
        it("should reject a null session", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const response = await GET(makeGet())
            expect(response.status).toBe(401)
            expect((await response.json()).error).toBe("MISSING_USER_ID")
            expect(mockQueryCreatorInfo).not.toHaveBeenCalled()
        })

        it("should reject an empty user id", async () => {
            mockGetServerSession.mockResolvedValueOnce({ user: { id: "" } })
            const response = await GET(makeGet())
            expect(response.status).toBe(401)
            expect(mockQueryCreatorInfo).not.toHaveBeenCalled()
        })

        it("should reject a whitespace-only user id", async () => {
            mockGetServerSession.mockResolvedValueOnce({ user: { id: "   " } })
            const response = await GET(makeGet())
            expect(response.status).toBe(401)
        })

        it("should reject non-string user ids", async () => {
            for (const id of [0, 123, false, true, null, [], {}]) {
                mockGetServerSession.mockResolvedValueOnce({ user: { id } })
                const response = await GET(makeGet())
                expect(response.status).toBe(401)
            }
            expect(getValidTikTokToken).not.toHaveBeenCalled()
        })

        it("should reject an expired session reported as null", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const response = await GET(makeGet())
            expect(response.status).toBe(401)
        })

        it("should reject a malformed session without a user", async () => {
            mockGetServerSession.mockResolvedValueOnce({ user: null })
            const response = await GET(makeGet())
            expect(response.status).toBe(401)
        })

        it("should reject a non-existent user with no linked token", async () => {
            mockGetServerSession.mockResolvedValueOnce({
                user: { id: "does-not-exist" },
            })
            vi.mocked(getValidTikTokToken).mockResolvedValueOnce(null)
            const response = await GET(makeGet())
            expect(response.status).toBe(404)
            expect((await response.json()).error).toBe("TIKTOK_NOT_LINKED")
        })

        it("should ignore a spoofed x-user-id when the session is missing", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const response = await GET(
                makeGet(ROUTE, { "x-user-id": "test-user-123" })
            )
            expect(response.status).toBe(401)
            expect(getValidTikTokToken).not.toHaveBeenCalled()
        })
    })

    describe("Row 2 — Method confusion", () => {
        it("should not export mutating handlers", async () => {
            const route =
                await import("@/app/api/platform/tiktok/creator-info/route")
            expect("POST" in route).toBe(false)
            expect("PUT" in route).toBe(false)
            expect("PATCH" in route).toBe(false)
            expect("DELETE" in route).toBe(false)
        })
    })

    describe("Row 3 — Type attacks", () => {
        it("should ignore array-style query keys", async () => {
            const response = await GET(makeGet(`${ROUTE}?userId[]=1`))
            expect(response.status).toBe(200)
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })

        it("should ignore object-style query keys", async () => {
            const response = await GET(makeGet(`${ROUTE}?userId[id]=1`))
            expect(response.status).toBe(200)
        })

        it("should ignore boolean-like query values", async () => {
            const response = await GET(makeGet(`${ROUTE}?linked=true`))
            expect(response.status).toBe(200)
        })

        it("should ignore null-like query values", async () => {
            const response = await GET(makeGet(`${ROUTE}?userId=null`))
            expect(response.status).toBe(200)
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })
    })

    describe("Row 4 — Value attacks", () => {
        it("should succeed with no query string", async () => {
            const response = await GET(makeGet())
            expect(response.status).toBe(200)
            expect((await response.json()).success).toBe(true)
        })

        it("should ignore an empty userId query value", async () => {
            const response = await GET(makeGet(`${ROUTE}?userId=`))
            expect(response.status).toBe(200)
        })

        it("should ignore a whitespace userId query value", async () => {
            const response = await GET(makeGet(`${ROUTE}?userId=%20%20`))
            expect(response.status).toBe(200)
        })

        it("should ignore zero, decimal, negative, and unsafe integer values", async () => {
            const values = [
                "0",
                "1.5",
                "-1",
                "9007199254740993",
                "NaN",
                "Infinity",
            ]
            for (const value of values) {
                const response = await GET(makeGet(`${ROUTE}?userId=${value}`))
                expect(response.status).toBe(200)
            }
            expect(getValidTikTokToken).toHaveBeenCalledTimes(values.length)
        })
    })

    describe("Row 5 — Structure attacks", () => {
        it("should ignore duplicate query keys", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?userId=attacker&userId=test-user-123`)
            )
            expect(response.status).toBe(200)
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })

        it("should ignore extra unknown query params", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?role=admin&isAdmin=true`)
            )
            expect(response.status).toBe(200)
            const body = await response.json()
            expect(body.role).toBeUndefined()
            expect(body.isAdmin).toBeUndefined()
        })
    })

    describe("Row 6 — Prototype pollution", () => {
        it("should ignore __proto__ query keys", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?__proto__[polluted]=true`)
            )
            expect(response.status).toBe(200)
            expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
        })

        it("should ignore constructor.prototype query keys", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?constructor[prototype][polluted]=true`)
            )
            expect(response.status).toBe(200)
            expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
        })
    })

    describe("Row 7 — Injection", () => {
        it("should not interpret SQL, XSS, command, or NoSQL query values", async () => {
            const payloads = [
                "1' OR '1'='1",
                "<script>alert(1)</script>",
                "$(id)",
                '{"$ne":null}',
                "$gt",
            ]
            for (const payload of payloads) {
                const response = await GET(
                    makeGet(`${ROUTE}?q=${encodeURIComponent(payload)}`)
                )
                expect(response.status).toBe(200)
            }
            expect(mockQueryCreatorInfo).toHaveBeenCalledTimes(payloads.length)
            for (const call of mockQueryCreatorInfo.mock.calls) {
                expect(call[0]).toBe("mock-user-token")
            }
        })
    })

    describe("Row 8 — Unicode and encoding", () => {
        it("should ignore emoji, null bytes, control chars, and RTL overrides", async () => {
            const payloads = [
                "🎥",
                "id\u0000",
                "id\u0001",
                "id\u202Eadmin",
                "é",
            ]
            for (const payload of payloads) {
                const response = await GET(
                    makeGet(`${ROUTE}?userId=${encodeURIComponent(payload)}`)
                )
                expect(response.status).toBe(200)
            }
        })
    })

    describe("Row 9 — Size attacks", () => {
        it("should ignore an oversized query value", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?userId=${"A".repeat(10000)}`)
            )
            expect(response.status).toBe(200)
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })
    })

    describe("Row 10 — Rate limiting", () => {
        it("should allow requests within the per user limit", async () => {
            const response = await GET(makeGet())
            expect(response.status).toBe(200)
            expect(response.headers.get("X-RateLimit-Limit")).toBe(
                String(TIKTOK_CREATOR_INFO_LIMIT)
            )
            expect(response.headers.get("X-RateLimit-Remaining")).toBe(
                String(TIKTOK_CREATOR_INFO_LIMIT - 1)
            )
            expect(mockQueryCreatorInfo).toHaveBeenCalledTimes(1)
        })

        it("should allow the exact threshold and reject the next request", async () => {
            for (let i = 0; i < TIKTOK_CREATOR_INFO_LIMIT; i++) {
                const allowed = await GET(makeGet())
                expect(allowed.status).toBe(200)
            }
            const blocked = await GET(makeGet())
            expect(blocked.status).toBe(429)
            expect((await blocked.json()).error).toBe("RATE_LIMIT_EXCEEDED")
            expect(blocked.headers.get("Retry-After")).toBeTruthy()
            expect(blocked.headers.get("X-RateLimit-Remaining")).toBe("0")
            expect(mockQueryCreatorInfo).toHaveBeenCalledTimes(
                TIKTOK_CREATOR_INFO_LIMIT
            )
        })

        it("should reject a burst once the window is full", async () => {
            const responses = await Promise.all(
                Array.from({ length: TIKTOK_CREATOR_INFO_LIMIT + 5 }, () =>
                    GET(makeGet())
                )
            )
            const allowed = responses.filter(
                response => response.status === 200
            )
            const blocked = responses.filter(
                response => response.status === 429
            )
            expect(allowed).toHaveLength(TIKTOK_CREATOR_INFO_LIMIT)
            expect(blocked).toHaveLength(5)
            expect(mockQueryCreatorInfo).toHaveBeenCalledTimes(
                TIKTOK_CREATOR_INFO_LIMIT
            )
        })

        it("should allow requests again after the window resets", async () => {
            for (let i = 0; i < TIKTOK_CREATOR_INFO_LIMIT; i++) {
                expect((await GET(makeGet())).status).toBe(200)
            }
            expect((await GET(makeGet())).status).toBe(429)
            now += 60_000
            const reset = await GET(makeGet())
            expect(reset.status).toBe(200)
            expect(mockQueryCreatorInfo).toHaveBeenCalledTimes(
                TIKTOK_CREATOR_INFO_LIMIT + 1
            )
        })

        it("should isolate quota between authenticated users", async () => {
            for (let i = 0; i < TIKTOK_CREATOR_INFO_LIMIT; i++) {
                expect((await GET(makeGet())).status).toBe(200)
            }
            mockGetServerSession.mockResolvedValue({
                user: { id: "other-user" },
            })
            const other = await GET(makeGet())
            expect(other.status).toBe(200)
            expect(other.headers.get("X-RateLimit-Remaining")).toBe(
                String(TIKTOK_CREATOR_INFO_LIMIT - 1)
            )
        })

        it("should not consume quota for unauthenticated or invalid requests", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            expect((await GET(makeGet())).status).toBe(401)
            mockGetServerSession.mockResolvedValueOnce({ user: { id: "" } })
            expect((await GET(makeGet())).status).toBe(401)
            mockGetServerSession.mockResolvedValueOnce({
                user: { id: "test-user-123" },
            })
            const response = await GET(
                makeGet(ROUTE, { "x-user-id": "someone-else" })
            )
            expect(response.status).toBe(200)
            expect(response.headers.get("X-RateLimit-Remaining")).toBe(
                String(TIKTOK_CREATOR_INFO_LIMIT - 1)
            )
            expect(mockQueryCreatorInfo).toHaveBeenCalledTimes(1)
        })
    })

    describe("Row 12 — Race conditions", () => {
        it("should resolve concurrent reads for the session user", async () => {
            const responses = await Promise.all(
                Array.from({ length: 5 }, () => GET(makeGet()))
            )
            expect(responses.map(response => response.status)).toEqual([
                200, 200, 200, 200, 200,
            ])
        })
    })

    describe("Row 14 — HTTP header attacks", () => {
        it("should ignore X-Forwarded-For and a spoofed Host", async () => {
            const response = await GET(
                makeGet(ROUTE, {
                    "X-Forwarded-For": "1.2.3.4, 10.0.0.1",
                    "X-Forwarded-Host": "evil.example",
                    Host: "evil.example",
                })
            )
            expect(response.status).toBe(200)
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })

        it("should not change auth when cache-poisoning headers are present", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const response = await GET(
                makeGet(ROUTE, {
                    "X-Original-URL": "/api/platform/tiktok/creator-info",
                    "X-Forwarded-For": "127.0.0.1",
                })
            )
            expect(response.status).toBe(401)
        })
    })

    describe("Row 15 — Info disclosure", () => {
        it("should return a generic error when creator info fails", async () => {
            mockQueryCreatorInfo.mockResolvedValueOnce(null)
            const response = await GET(makeGet())
            expect(response.status).toBe(502)
            const body = await response.json()
            expect(body).toEqual({
                success: false,
                error: "CREATOR_INFO_FAILED",
            })
            expect(JSON.stringify(body)).not.toMatch(/\/src\/|stack|Bearer /)
        })

        it("should hide thrown error details", async () => {
            mockQueryCreatorInfo.mockRejectedValueOnce(
                new Error(
                    "secret token sk-live at /src/lib/tiktok/oauth-service.ts"
                )
            )
            const response = await GET(makeGet())
            expect(response.status).toBe(500)
            const body = await response.json()
            expect(body).toEqual({
                success: false,
                error: "CREATOR_INFO_FAILED",
            })
            expect(JSON.stringify(body)).not.toContain("sk-live")
            expect(JSON.stringify(body)).not.toContain("/src/")
        })

        it("should not distinguish a missing session from a malformed one", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const missing = await GET(makeGet())
            mockGetServerSession.mockResolvedValueOnce({})
            const malformed = await GET(makeGet())
            expect(missing.status).toBe(malformed.status)
            expect(await missing.json()).toEqual(await malformed.json())
        })
    })

    describe("Row 17 — IDOR", () => {
        it("should query the token of the session user, not a query user id", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?userId=victim-user&user_id=other-user`)
            )
            expect(response.status).toBe(200)
            expect(getValidTikTokToken).toHaveBeenCalledTimes(1)
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })

        it("should use a different session user's own token", async () => {
            mockGetServerSession.mockResolvedValueOnce({
                user: { id: "other-user" },
            })
            vi.mocked(getValidTikTokToken).mockResolvedValueOnce(
                "other-user-token"
            )
            const response = await GET(makeGet())
            expect(response.status).toBe(200)
            expect(mockQueryCreatorInfo).toHaveBeenCalledWith(
                "other-user-token"
            )
        })
    })

    describe("Row 21 — Timing and error consistency", () => {
        it("should return the same body for invalid session shapes", async () => {
            const bodies = []
            for (const session of [
                null,
                undefined,
                {},
                { user: {} },
                { user: { id: 0 } },
            ]) {
                mockGetServerSession.mockResolvedValueOnce(session)
                const response = await GET(makeGet())
                expect(response.status).toBe(401)
                bodies.push(await response.json())
            }
            expect(new Set(bodies.map(body => JSON.stringify(body))).size).toBe(
                1
            )
        })
    })
})
