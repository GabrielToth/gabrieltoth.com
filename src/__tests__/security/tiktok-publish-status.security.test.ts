/**
 * Security Tests for GET /api/platform/tiktok/publish/status — Attack Matrix
 *
 * Attack matrix applicable rows:
 * 1  (auth bypass — null, empty, expired, malformed, non-existent session)
 * 2  (HTTP method confusion — no POST/PUT/DELETE/PATCH handlers)
 * 3  (type attacks — publishId query shapes)
 * 4  (value attacks — missing, empty, whitespace, numeric boundaries)
 * 5  (structure attacks — duplicate and extra query params)
 * 6  (prototype pollution — __proto__ and constructor query keys)
 * 7  (injection — SQL, XSS, command, NoSQL strings passed only as an id)
 * 8  (unicode/encoding — emoji, null byte, control chars, RTL override)
 * 9  (size attacks — oversized publishId rejected before the upstream call)
 * 10 (rate limiting — 30 authenticated status checks per minute per session user)
 * 12 (race conditions — concurrent status reads)
 * 14 (HTTP header attacks — spoofed forwarding and host headers)
 * 15 (info disclosure — failures use a fixed message, no stack or paths)
 * 17 (IDOR — status is fetched with the session user's token only)
 * 18 (path traversal — publishId is not used as a filesystem path)
 * 20 (SSRF — publishId cannot change the upstream URL)
 * 21 (timing side-channel — missing and invalid sessions fail the same way)
 *
 * SKIP:
 *   11 (CSRF) — safe GET, no cookie mutation or state change
 *   13 (Content-Type) — GET has no request body
 *   16 (business logic) — read of one publish id for the linked account
 *   19 (mass assignment) — no body and no writable fields
 */

import { GET } from "@/app/api/platform/tiktok/publish/status/route"
import { getValidTikTokToken } from "@/lib/tiktok/get-valid-token"
import {
    installTikTokReadRateLimitForTests,
    resetTikTokReadRateLimitForTests,
    TIKTOK_STATUS_LIMIT,
} from "@/lib/tiktok/read-rate-limit"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.hoisted(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = ""
    process.env.SUPABASE_SERVICE_ROLE_KEY = ""
})

const mockGetPublishStatus = vi.hoisted(() =>
    vi.fn().mockResolvedValue({
        status: "PUBLISH_COMPLETE",
        postUrl: "https://www.tiktok.com/@creator/video/1",
        failReason: null,
    })
)

const mockGetServerSession = vi.hoisted(() =>
    vi.fn().mockResolvedValue({ user: { id: "test-user-123" } })
)
const mockJobLookup = vi.hoisted(() =>
    vi.fn().mockResolvedValue({
        data: { mode: "direct", draft_status: null },
        error: null,
    })
)
const mockUpdateJob = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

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
        getPublishStatus: mockGetPublishStatus,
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
vi.mock("@/lib/supabase/server", () => ({
    getAdminClient: () => ({
        from: () => ({
            select: () => ({
                eq: () => ({
                    eq: () => ({ maybeSingle: mockJobLookup }),
                }),
            }),
        }),
    }),
}))
vi.mock("@/lib/tiktok/publish-jobs", () => ({
    updateTikTokPublishJob: mockUpdateJob,
}))

const ROUTE = "http://localhost/api/platform/tiktok/publish/status"

function makeGet(
    url = `${ROUTE}?publishId=pub-123`,
    headers: Record<string, string> = {}
): NextRequest {
    return new NextRequest(url, { method: "GET", headers })
}

describe("GET /api/platform/tiktok/publish/status — Attack Matrix", () => {
    let now = 1_700_000_000_000

    beforeEach(() => {
        now = 1_700_000_000_000
        installTikTokReadRateLimitForTests(() => now)
        vi.clearAllMocks()
        mockGetServerSession.mockResolvedValue({
            user: { id: "test-user-123" },
        })
        vi.mocked(getValidTikTokToken).mockResolvedValue("mock-user-token")
        mockGetPublishStatus.mockResolvedValue({
            status: "PUBLISH_COMPLETE",
            postUrl: "https://www.tiktok.com/@creator/video/1",
            failReason: null,
        })
        mockJobLookup.mockResolvedValue({
            data: { mode: "direct", draft_status: null },
            error: null,
        })
        mockUpdateJob.mockResolvedValue(undefined)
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
            expect(mockGetPublishStatus).not.toHaveBeenCalled()
        })

        it("should reject an empty user id", async () => {
            mockGetServerSession.mockResolvedValueOnce({ user: { id: "" } })
            const response = await GET(makeGet())
            expect(response.status).toBe(401)
        })

        it("should reject a whitespace-only user id", async () => {
            mockGetServerSession.mockResolvedValueOnce({ user: { id: " \t " } })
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
            mockGetServerSession.mockResolvedValueOnce({ user: undefined })
            const response = await GET(makeGet())
            expect(response.status).toBe(401)
        })

        it("should reject a non-existent user with no linked token", async () => {
            mockGetServerSession.mockResolvedValueOnce({
                user: { id: "missing-user" },
            })
            vi.mocked(getValidTikTokToken).mockResolvedValueOnce(null)
            const response = await GET(makeGet())
            expect(response.status).toBe(404)
            expect((await response.json()).error).toBe("TIKTOK_NOT_LINKED")
            expect(mockGetPublishStatus).not.toHaveBeenCalled()
        })

        it("should ignore a spoofed x-user-id when the session is missing", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const response = await GET(
                makeGet(`${ROUTE}?publishId=pub-123`, {
                    "x-user-id": "test-user-123",
                })
            )
            expect(response.status).toBe(401)
            expect(getValidTikTokToken).not.toHaveBeenCalled()
        })
    })

    it("does not return another user's job or query TikTok when the job is not owned", async () => {
        mockJobLookup.mockResolvedValueOnce({ data: null, error: null })
        const response = await GET(makeGet())
        expect(response.status).toBe(404)
        expect((await response.json()).error).toBe("PUBLISH_JOB_NOT_FOUND")
        expect(mockGetPublishStatus).not.toHaveBeenCalled()
    })

    it("never exposes a published URL for an inbox draft job", async () => {
        mockJobLookup.mockResolvedValueOnce({
            data: { mode: "inbox", draft_status: "active" },
            error: null,
        })
        mockGetPublishStatus.mockResolvedValueOnce({
            status: "SEND_TO_USER_INBOX",
            postUrl: "https://www.tiktok.com/@creator/video/1",
            failReason: null,
        })

        const response = await GET(makeGet())
        const body = await response.json()

        expect(response.status).toBe(200)
        expect(body.status).toBe("SEND_TO_USER_INBOX")
        expect(body.postUrl).toBeNull()
        expect(body).not.toHaveProperty("message")
        expect(mockUpdateJob).toHaveBeenCalledWith(
            expect.objectContaining({
                publishId: "pub-123",
                draftStatus: "sent_to_inbox",
            })
        )
    })

    describe("Row 2 — Method confusion", () => {
        it("should not export mutating handlers", async () => {
            const route =
                await import("@/app/api/platform/tiktok/publish/status/route")
            expect("POST" in route).toBe(false)
            expect("PUT" in route).toBe(false)
            expect("PATCH" in route).toBe(false)
            expect("DELETE" in route).toBe(false)
        })
    })

    describe("Row 3 — Type attacks", () => {
        it("should reject an array-style publishId", async () => {
            const response = await GET(makeGet(`${ROUTE}?publishId[]=pub-123`))
            expect(response.status).toBe(400)
            expect((await response.json()).error).toBe("VALIDATION_ERROR")
            expect(mockGetPublishStatus).not.toHaveBeenCalled()
        })

        it("should reject an object-style publishId", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?publishId[id]=pub-123`)
            )
            expect(response.status).toBe(400)
        })

        it("should treat boolean and null strings as ordinary ids", async () => {
            for (const value of ["true", "false", "null", "undefined"]) {
                const response = await GET(
                    makeGet(`${ROUTE}?publishId=${value}`)
                )
                expect(response.status).toBe(200)
            }
        })
    })

    describe("Row 4 — Value attacks", () => {
        it("should reject a missing publishId", async () => {
            const response = await GET(makeGet(ROUTE))
            expect(response.status).toBe(400)
            expect((await response.json()).error).toBe("VALIDATION_ERROR")
        })

        it("should reject an empty publishId", async () => {
            const response = await GET(makeGet(`${ROUTE}?publishId=`))
            expect(response.status).toBe(400)
        })

        it("should reject a whitespace-only publishId", async () => {
            const response = await GET(makeGet(`${ROUTE}?publishId=%20%20`))
            expect(response.status).toBe(400)
            expect(mockGetPublishStatus).not.toHaveBeenCalled()
        })

        it("should accept boundary numeric strings without changing the caller", async () => {
            const values = ["0", "-1", "1.5", "9007199254740993"]
            for (const value of values) {
                const response = await GET(
                    makeGet(`${ROUTE}?publishId=${value}`)
                )
                expect(response.status).toBe(200)
            }
            expect(
                mockGetPublishStatus.mock.calls.map(call => call[1])
            ).toEqual(values)
        })
    })

    describe("Row 5 — Structure attacks", () => {
        it("should use the first publishId when the key is duplicated", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?publishId=first-id&publishId=second-id`)
            )
            expect(response.status).toBe(200)
            expect(mockGetPublishStatus).toHaveBeenCalledWith(
                "mock-user-token",
                "first-id"
            )
        })

        it("should ignore extra query fields", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?publishId=pub-123&userId=victim&role=admin`)
            )
            expect(response.status).toBe(200)
            const body = await response.json()
            expect(body.role).toBeUndefined()
            expect(body.userId).toBeUndefined()
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })
    })

    describe("Row 6 — Prototype pollution", () => {
        it("should ignore __proto__ and constructor query keys", async () => {
            const response = await GET(
                makeGet(
                    `${ROUTE}?publishId=pub-123&__proto__[polluted]=true&constructor[prototype][polluted]=true`
                )
            )
            expect(response.status).toBe(200)
            expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
        })
    })

    describe("Row 7 — Injection", () => {
        it("should forward injection strings only as the publish id", async () => {
            const payloads = [
                "1' OR '1'='1",
                "<script>alert(1)</script>",
                "$(id)",
                '{"$ne":null}',
                "$gt",
            ]
            for (const payload of payloads) {
                const response = await GET(
                    makeGet(`${ROUTE}?publishId=${encodeURIComponent(payload)}`)
                )
                expect(response.status).toBe(200)
            }
            expect(
                mockGetPublishStatus.mock.calls.map(call => call[1])
            ).toEqual(payloads)
            for (const call of mockGetPublishStatus.mock.calls) {
                expect(call[0]).toBe("mock-user-token")
            }
        })
    })

    describe("Row 8 — Unicode and encoding", () => {
        it("should reject null bytes and other control characters", async () => {
            for (const payload of ["pub\u0000", "pub\u0001", "pub\u007F"]) {
                const response = await GET(
                    makeGet(`${ROUTE}?publishId=${encodeURIComponent(payload)}`)
                )
                expect(response.status).toBe(400)
            }
            expect(mockGetPublishStatus).not.toHaveBeenCalled()
        })

        it("should pass emoji and RTL text through as an opaque id", async () => {
            for (const payload of ["pub-🎥", "pub\u202E", "é"]) {
                const response = await GET(
                    makeGet(`${ROUTE}?publishId=${encodeURIComponent(payload)}`)
                )
                expect(response.status).toBe(200)
            }
        })
    })

    describe("Row 9 — Size attacks", () => {
        it("should reject an oversized publishId before calling TikTok", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?publishId=${"A".repeat(10000)}`)
            )
            expect(response.status).toBe(400)
            expect(mockGetPublishStatus).not.toHaveBeenCalled()
        })

        it("should accept a publishId at the length boundary", async () => {
            const publishId = "B".repeat(128)
            const response = await GET(
                makeGet(`${ROUTE}?publishId=${publishId}`)
            )
            expect(response.status).toBe(200)
            expect(mockGetPublishStatus).toHaveBeenCalledWith(
                "mock-user-token",
                publishId
            )
        })
    })

    describe("Row 10 — Rate limiting", () => {
        it("should allow a 30 request per minute polling stream", async () => {
            const statuses = []
            for (let i = 0; i < TIKTOK_STATUS_LIMIT; i++) {
                now += 2_000
                statuses.push((await GET(makeGet())).status)
            }
            expect(statuses.every(status => status === 200)).toBe(true)
            expect(mockGetPublishStatus).toHaveBeenCalledTimes(
                TIKTOK_STATUS_LIMIT
            )
        })

        it("should allow the exact threshold and reject the next request", async () => {
            for (let i = 0; i < TIKTOK_STATUS_LIMIT; i++) {
                expect((await GET(makeGet())).status).toBe(200)
            }
            const blocked = await GET(makeGet())
            expect(blocked.status).toBe(429)
            const body = await blocked.json()
            expect(body).toEqual({
                success: false,
                error: "RATE_LIMIT_EXCEEDED",
            })
            expect(body.message).toBeUndefined()
            expect(JSON.stringify(body)).not.toContain("pub-123")
            expect(blocked.headers.get("Retry-After")).toBeTruthy()
            expect(blocked.headers.get("X-RateLimit-Limit")).toBe(
                String(TIKTOK_STATUS_LIMIT)
            )
            expect(blocked.headers.get("X-RateLimit-Remaining")).toBe("0")
            expect(mockGetPublishStatus).toHaveBeenCalledTimes(
                TIKTOK_STATUS_LIMIT
            )
        })

        it("should reject a burst once the window is full", async () => {
            const responses = await Promise.all(
                Array.from({ length: TIKTOK_STATUS_LIMIT + 4 }, () =>
                    GET(makeGet())
                )
            )
            expect(
                responses.filter(response => response.status === 200)
            ).toHaveLength(TIKTOK_STATUS_LIMIT)
            expect(
                responses.filter(response => response.status === 429)
            ).toHaveLength(4)
            expect(mockGetPublishStatus).toHaveBeenCalledTimes(
                TIKTOK_STATUS_LIMIT
            )
        })

        it("should allow requests again after the window resets", async () => {
            for (let i = 0; i < TIKTOK_STATUS_LIMIT; i++) {
                expect((await GET(makeGet())).status).toBe(200)
            }
            expect((await GET(makeGet())).status).toBe(429)
            now += 60_000
            expect((await GET(makeGet())).status).toBe(200)
            expect(mockGetPublishStatus).toHaveBeenCalledTimes(
                TIKTOK_STATUS_LIMIT + 1
            )
        })

        it("should isolate quota between authenticated users", async () => {
            for (let i = 0; i < TIKTOK_STATUS_LIMIT; i++) {
                expect((await GET(makeGet())).status).toBe(200)
            }
            mockGetServerSession.mockResolvedValue({
                user: { id: "other-user" },
            })
            const other = await GET(makeGet())
            expect(other.status).toBe(200)
            expect(other.headers.get("X-RateLimit-Remaining")).toBe(
                String(TIKTOK_STATUS_LIMIT - 1)
            )
        })

        it("should not consume quota for unauthenticated or invalid requests", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            expect((await GET(makeGet())).status).toBe(401)
            mockGetServerSession.mockResolvedValueOnce({ user: { id: " " } })
            expect((await GET(makeGet())).status).toBe(401)
            expect((await GET(makeGet(ROUTE))).status).toBe(400)
            const allowed = await GET(makeGet())
            expect(allowed.status).toBe(200)
            expect(allowed.headers.get("X-RateLimit-Remaining")).toBe(
                String(TIKTOK_STATUS_LIMIT - 1)
            )
            expect(mockGetPublishStatus).toHaveBeenCalledTimes(1)
        })

        it("should ignore a spoofed user header when counting quota", async () => {
            for (let i = 0; i < TIKTOK_STATUS_LIMIT; i++) {
                expect(
                    (
                        await GET(
                            makeGet(`${ROUTE}?publishId=pub-123`, {
                                "x-user-id": `spoofed-${i}`,
                            })
                        )
                    ).status
                ).toBe(200)
            }
            const blocked = await GET(
                makeGet(`${ROUTE}?publishId=pub-123`, {
                    "x-user-id": "fresh-user",
                })
            )
            expect(blocked.status).toBe(429)
        })
    })

    describe("Row 12 — Race conditions", () => {
        it("should resolve concurrent status reads independently", async () => {
            const responses = await Promise.all(
                Array.from({ length: 5 }, () => GET(makeGet()))
            )
            expect(responses.map(response => response.status)).toEqual([
                200, 200, 200, 200, 200,
            ])
            expect(mockGetPublishStatus).toHaveBeenCalledTimes(5)
        })
    })

    describe("Row 14 — HTTP header attacks", () => {
        it("should ignore X-Forwarded-For and a spoofed Host", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?publishId=pub-123`, {
                    "X-Forwarded-For": "8.8.8.8",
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

        it("should stay unauthorized when forwarding headers spoof a user", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const response = await GET(
                makeGet(`${ROUTE}?publishId=pub-123`, {
                    "X-Forwarded-For": "127.0.0.1",
                    "X-Original-URL": `${ROUTE}?publishId=pub-123`,
                })
            )
            expect(response.status).toBe(401)
        })
    })

    describe("Row 15 — Info disclosure", () => {
        it("should hide upstream exception text", async () => {
            mockGetPublishStatus.mockRejectedValueOnce(
                new Error(
                    "Bearer secret-token failed at C:\\src\\lib\\tiktok\\oauth-service.ts"
                )
            )
            const response = await GET(makeGet())
            expect(response.status).toBe(500)
            const body = await response.json()
            expect(body).toEqual({
                success: false,
                error: "STATUS_CHECK_FAILED",
                message: "Failed to check TikTok publish status",
            })
            const serialized = JSON.stringify(body)
            expect(serialized).not.toContain("secret-token")
            expect(serialized).not.toContain("oauth-service")
            expect(serialized).not.toContain(":\\")
        })

        it("should return the public status fields only", async () => {
            mockGetPublishStatus.mockResolvedValueOnce({
                status: "FAILED",
                postUrl: undefined,
                failReason: "spam_risk",
                accessToken: "should-not-leak",
            })
            const response = await GET(makeGet())
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
                success: true,
                status: "FAILED",
                postUrl: null,
                failReason: "spam_risk",
            })
        })

        it("should not distinguish a missing session from a malformed one", async () => {
            mockGetServerSession.mockResolvedValueOnce(null)
            const missing = await GET(makeGet())
            mockGetServerSession.mockResolvedValueOnce({ user: {} })
            const malformed = await GET(makeGet())
            expect(missing.status).toBe(401)
            expect(await missing.json()).toEqual(await malformed.json())
        })
    })

    describe("Row 17 — IDOR", () => {
        it("should fetch status with the session token, ignoring a user id param", async () => {
            const response = await GET(
                makeGet(`${ROUTE}?publishId=victim-publish&userId=victim-user`)
            )
            expect(response.status).toBe(200)
            expect(mockGetPublishStatus).toHaveBeenCalledWith(
                "mock-user-token",
                "victim-publish"
            )
            expect(getValidTikTokToken).toHaveBeenCalledWith(
                "test-user-123",
                expect.any(Object)
            )
        })

        it("should use another session user's own token", async () => {
            mockGetServerSession.mockResolvedValueOnce({
                user: { id: "other-user" },
            })
            vi.mocked(getValidTikTokToken).mockResolvedValueOnce(
                "other-user-token"
            )
            const response = await GET(makeGet())
            expect(response.status).toBe(200)
            expect(mockGetPublishStatus).toHaveBeenCalledWith(
                "other-user-token",
                "pub-123"
            )
        })
    })

    describe("Row 18 — Path traversal", () => {
        it("should treat traversal strings as an opaque publish id", async () => {
            for (const payload of [
                "../../../etc/passwd",
                "..\\..\\windows\\system32",
                "/etc/passwd",
            ]) {
                const response = await GET(
                    makeGet(`${ROUTE}?publishId=${encodeURIComponent(payload)}`)
                )
                expect(response.status).toBe(200)
            }
            expect(
                mockGetPublishStatus.mock.calls.map(call => call[1])
            ).toEqual([
                "../../../etc/passwd",
                "..\\..\\windows\\system32",
                "/etc/passwd",
            ])
        })
    })

    describe("Row 20 — SSRF", () => {
        it("should not fetch a URL supplied as publishId itself", async () => {
            const fetchSpy = vi.spyOn(globalThis, "fetch")
            try {
                const response = await GET(
                    makeGet(
                        `${ROUTE}?publishId=${encodeURIComponent("http://127.0.0.1/latest/meta-data")}`
                    )
                )
                expect(response.status).toBe(200)
                expect(fetchSpy).not.toHaveBeenCalled()
                expect(mockGetPublishStatus).toHaveBeenCalledWith(
                    "mock-user-token",
                    "http://127.0.0.1/latest/meta-data"
                )
            } finally {
                fetchSpy.mockRestore()
            }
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

        it("should use one validation error for missing and blank publish ids", async () => {
            const missing = await (await GET(makeGet(ROUTE))).json()
            const blank = await (
                await GET(makeGet(`${ROUTE}?publishId=%20`))
            ).json()
            expect(missing).toEqual(blank)
        })
    })
})
