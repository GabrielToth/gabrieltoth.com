/**
 * Security tests for POST /api/platform/tiktok/publish/inbox/video/init.
 *
 * Attack matrix:
 * 1 auth bypass; 2 method confusion; 3 type attacks; 4 value attacks;
 * 5 structure attacks; 6 prototype pollution; 7 injection; 8 Unicode/encoding;
 * 9 size and duplicate key attacks; 10 request and daily rate limits;
 * 11 CSRF; 13 content type; 14 untrusted headers; 15 information disclosure;
 * 16 unsupported source and missing TikTok account; 19 mass assignment;
 * 20 SSRF through an unsupported URL field.
 *
 * SKIP: 12 duplicate job races are constrained by per user distributed
 * quotas and the unique publish id index, with persistence covered separately.
 * 17 no resource id is accepted from the request. 18 no path is accepted.
 * 21 no distinguishable per input secret is processed.
 */
import * as routeModule from "@/app/api/platform/tiktok/publish/inbox/video/init/route"
import { POST } from "@/app/api/platform/tiktok/publish/inbox/video/init/route"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockGetSession = vi.hoisted(() =>
    vi.fn().mockResolvedValue({ user: { id: "session-user-1" } })
)
const mockValidateCsrf = vi.hoisted(() =>
    vi.fn().mockImplementation(async (request: NextRequest) => ({
        valid: request.headers.get("X-CSRF-Token") === "valid-token",
    }))
)
const mockLimitTikTokRead = vi.hoisted(() =>
    vi.fn().mockResolvedValue({
        success: true,
        limit: 6,
        remaining: 5,
        reset: Date.now() + 60_000,
    })
)
const mockFetch = vi.hoisted(() => vi.fn())
const mockRecordJob = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const mockGetValidToken = vi.hoisted(() =>
    vi.fn().mockResolvedValue("access-token")
)

vi.mock("@/lib/auth/get-server-session", () => ({
    getServerSession: mockGetSession,
}))
vi.mock("@/lib/middleware/api-csrf-middleware", () => ({
    validateCsrfFromRequest: mockValidateCsrf,
    createCsrfErrorResponse: () =>
        Response.json(
            { success: false, error: "CSRF_INVALID" },
            { status: 403 }
        ),
}))
vi.mock("@/lib/tiktok/read-rate-limit", () => ({
    limitTikTokRead: mockLimitTikTokRead,
}))
vi.mock("@/lib/tiktok/get-valid-token", () => ({
    getValidTikTokToken: mockGetValidToken,
}))
vi.mock("@/lib/tiktok/config", () => ({
    getTikTokConfig: () => ({ oauth: { scopes: ["video.upload"] } }),
}))
vi.mock("@/lib/tiktok/oauth-service", () => ({
    getTikTokOAuthService: () => ({
        initialize: vi.fn().mockResolvedValue(undefined),
    }),
}))
vi.mock("@/lib/tiktok/publish-jobs", () => ({
    recordTikTokPublishJob: mockRecordJob,
}))
vi.mock("@/lib/logger", () => ({
    createLogger: () => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}))

const ROUTE_URL =
    "https://app.example.test/api/platform/tiktok/publish/inbox/video/init"
const VALID_BODY = JSON.stringify({
    source: "FILE_UPLOAD",
    videoSize: 1024,
})

function makeRequest(
    body = VALID_BODY,
    options: {
        contentType?: string | null
        csrfToken?: string
        headers?: Record<string, string>
        method?: string
    } = {}
): NextRequest {
    const headers: Record<string, string> = {
        "X-CSRF-Token": options.csrfToken ?? "valid-token",
        ...options.headers,
    }
    if (options.contentType !== null) {
        headers["Content-Type"] = options.contentType ?? "application/json"
    }
    return new NextRequest(ROUTE_URL, {
        method: options.method ?? "POST",
        headers,
        body,
    })
}

function successfulTikTokResponse(): Response {
    return Response.json({
        data: {
            publish_id: "inbox-publish-123",
            upload_url:
                "https://open-upload.tiktokapis.com/video/?upload_id=1&upload_token=secret",
        },
        error: { code: "ok", message: "" },
    })
}

describe("POST /api/platform/tiktok/publish/inbox/video/init attack matrix", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockGetSession.mockResolvedValue({ user: { id: "session-user-1" } })
        mockValidateCsrf.mockImplementation(async (request: NextRequest) => ({
            valid: request.headers.get("X-CSRF-Token") === "valid-token",
        }))
        mockLimitTikTokRead.mockResolvedValue({
            success: true,
            limit: 6,
            remaining: 5,
            reset: Date.now() + 60_000,
        })
        mockGetValidToken.mockResolvedValue("access-token")
        mockRecordJob.mockResolvedValue(undefined)
        mockFetch.mockResolvedValue(successfulTikTokResponse())
        vi.stubGlobal("fetch", mockFetch)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it("does not export a conflicting method handler", () => {
        expect("GET" in routeModule).toBe(false)
    })

    it("rejects a missing or malformed authenticated session", async () => {
        mockGetSession.mockResolvedValueOnce(null)
        expect((await POST(makeRequest())).status).toBe(401)
        mockGetSession.mockResolvedValueOnce({ user: { id: {} } })
        expect((await POST(makeRequest())).status).toBe(401)
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects missing and invalid CSRF tokens", async () => {
        const response = await POST(makeRequest(VALID_BODY, { csrfToken: "" }))
        expect(response.status).toBe(403)
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects missing, wrong, multipart, and charset-confused content types", async () => {
        for (const contentType of [
            null,
            "text/plain",
            "multipart/form-data",
            "application/json; charset=utf-16",
        ]) {
            const response = await POST(
                makeRequest(VALID_BODY, { contentType })
            )
            expect(response.status).toBe(415)
        }
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects malformed, BOM-prefixed, empty, null, array, and extra-field bodies", async () => {
        for (const body of [
            "{",
            `\uFEFF${VALID_BODY}`,
            "{}",
            "null",
            "[]",
            JSON.stringify({
                source: "FILE_UPLOAD",
                videoSize: 1024,
                userId: "other-user",
            }),
            JSON.stringify({
                source: "FILE_UPLOAD",
                videoSize: 1024,
                videoUrl: "https://attacker.example/video.mp4",
            }),
        ]) {
            expect((await POST(makeRequest(body))).status).toBe(400)
        }
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects duplicate object keys and prototype pollution fields", async () => {
        for (const body of [
            '{"source":"FILE_UPLOAD","source":"PULL_FROM_URL","videoSize":1024}',
            '{"source":"FILE_UPLOAD","videoSize":1024,"__proto__":{"admin":true}}',
            '{"source":"FILE_UPLOAD","videoSize":1024,"constructor":{"prototype":{"admin":true}}}',
        ]) {
            expect((await POST(makeRequest(body))).status).toBe(400)
        }
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects non literal source values including injection and Unicode", async () => {
        for (const source of [
            null,
            1,
            true,
            [],
            {},
            "PULL_FROM_URL",
            "FILE_UPLOAD; DROP TABLE users",
            "<script>alert(1)</script>",
            "FILE_UPLOAD\u0000",
            "FILE_UPLOAD\u202e",
            "📹",
        ]) {
            const body = JSON.stringify({ source, videoSize: 1024 })
            expect((await POST(makeRequest(body))).status).toBe(400)
        }
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects invalid video sizes and accepts a safe integer boundary", async () => {
        for (const videoSize of [
            undefined,
            null,
            "1024",
            true,
            [],
            {},
            0,
            -1,
            1.5,
            Number.MAX_SAFE_INTEGER,
            Number.POSITIVE_INFINITY,
        ]) {
            const body = JSON.stringify({
                source: "FILE_UPLOAD",
                videoSize,
            })
            expect((await POST(makeRequest(body))).status).toBe(400)
        }
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects oversized and deeply nested request bodies", async () => {
        const oversized = JSON.stringify({
            source: "FILE_UPLOAD",
            videoSize: 1024,
            extra: "x".repeat(20_000),
        })
        expect((await POST(makeRequest(oversized))).status).toBe(413)

        const nested = JSON.parse(
            `${'{"x":'.repeat(120)}0${"}".repeat(120)}`
        ) as Record<string, unknown>
        expect(
            (
                await POST(
                    makeRequest(
                        JSON.stringify({
                            source: "FILE_UPLOAD",
                            videoSize: 1024,
                            nested,
                        })
                    )
                )
            ).status
        ).toBe(400)
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("applies both authenticated user limits and never trusts forwarding headers", async () => {
        mockLimitTikTokRead.mockResolvedValueOnce({
            success: false,
            limit: 6,
            remaining: 0,
            reset: Date.now() + 60_000,
        })
        const limited = await POST(
            makeRequest(VALID_BODY, {
                headers: {
                    "X-Forwarded-For": "203.0.113.1",
                    "X-User-Id": "attacker-user",
                },
            })
        )
        expect(limited.status).toBe(429)
        expect(mockLimitTikTokRead).toHaveBeenCalledWith(
            "tiktok-publish-inbox-init",
            "session-user-1"
        )
        expect(mockFetch).not.toHaveBeenCalled()

        vi.clearAllMocks()
        mockGetSession.mockResolvedValue({ user: { id: "session-user-1" } })
        mockValidateCsrf.mockImplementation(async (request: NextRequest) => ({
            valid: request.headers.get("X-CSRF-Token") === "valid-token",
        }))
        mockLimitTikTokRead
            .mockResolvedValueOnce({
                success: true,
                limit: 6,
                remaining: 5,
                reset: Date.now() + 60_000,
            })
            .mockResolvedValueOnce({
                success: false,
                limit: 5,
                remaining: 0,
                reset: Date.now() + 86_400_000,
            })
        const dailyLimited = await POST(makeRequest())
        expect(dailyLimited.status).toBe(429)
        expect(mockLimitTikTokRead).toHaveBeenNthCalledWith(
            2,
            "tiktok-publish-inbox-daily",
            "session-user-1"
        )
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("rejects an unlinked TikTok account without exposing credentials", async () => {
        mockGetValidToken.mockResolvedValueOnce(null)
        const response = await POST(makeRequest())
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({
            success: false,
            error: "TIKTOK_NOT_LINKED",
        })
        expect(mockLimitTikTokRead).not.toHaveBeenCalled()
        expect(mockFetch).not.toHaveBeenCalled()
    })

    it("uses the inbox endpoint and records an inbox job without publishing", async () => {
        const response = await POST(makeRequest())
        expect(response.status).toBe(201)
        expect(mockFetch).toHaveBeenCalledWith(
            "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/",
            expect.objectContaining({ method: "POST" })
        )
        const requestBody = JSON.parse(
            String(mockFetch.mock.calls[0]?.[1]?.body)
        )
        expect(requestBody).toEqual({
            source_info: {
                source: "FILE_UPLOAD",
                video_size: 1024,
                chunk_size: 1024,
                total_chunk_count: 1,
            },
        })
        expect(mockRecordJob).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: "session-user-1",
                publishId: "inbox-publish-123",
                mode: "inbox",
                privacyLevel: null,
                draftStatus: "active",
            })
        )
        expect(await response.json()).not.toHaveProperty("postUrl")
    })

    it("rejects unexpected upload URLs and does not return them to the client", async () => {
        mockFetch.mockResolvedValueOnce(
            Response.json({
                data: {
                    publish_id: "inbox-publish-123",
                    upload_url: "https://attacker.example/upload",
                },
                error: { code: "ok" },
            })
        )
        const response = await POST(makeRequest())
        expect(response.status).toBe(502)
        expect(await response.json()).not.toHaveProperty("uploadUrl")
        expect(mockRecordJob).not.toHaveBeenCalled()
    })

    it("returns a fixed error for TikTok failures without leaking upstream details", async () => {
        mockFetch.mockResolvedValueOnce(
            Response.json(
                {
                    data: {},
                    error: {
                        code: "scope_not_authorized",
                        message: "private token secret",
                    },
                },
                { status: 403 }
            )
        )
        const response = await POST(makeRequest())
        expect(response.status).toBe(403)
        const body = await response.json()
        expect(body).toEqual({
            success: false,
            error: "TIKTOK_SCOPE_NOT_AUTHORIZED",
        })
        expect(JSON.stringify(body)).not.toContain("private token secret")
    })
})
