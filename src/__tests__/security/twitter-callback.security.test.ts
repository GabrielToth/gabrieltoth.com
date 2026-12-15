/**
 * Security Tests for GET /api/oauth/callback/twitter — Attack Matrix
 *
 * Attack matrix applicable rows:
 * 1  (auth bypass — missing session, wrong user, missing cookie)
 * 2  (HTTP method confusion)
 * 3  (type attacks — query params)
 * 4  (value attacks — empty/oversized tokens)
 * 5  (structure attacks — missing params, duplicate params)
 * 6  (prototype pollution — query params)
 * 7  (injection — token/verifier values)
 * 8  (unicode/encoding — token/verifier/redirect values)
 * 9  (size attacks — oversized params/cookie)
 * 11 (CSRF — encrypted user-bound cookie + token match)
 * 12 (race conditions — concurrent callbacks with same cookie)
 * 13 (Content-Type) — SKIP: GET with no body
 * 14 (HTTP header attacks)
 * 15 (info disclosure — redirect error codes only)
 * 16 (business logic — denial, replay, failed exchange)
 * 17 (IDOR — cookie userId must match authenticated user)
 * 18 (path traversal — redirectTo sanitized)
 * 20 (SSRF — redirectTo is same-origin only)
 *
 * SKIP:
 *   10 (rate limiting) — no rate limiter in callback; single-use cookie limits abuse
 *   19 (mass assignment) — no body
 *   21 (timing side-channel) — single decrypt + provider exchange
 */

import { GET } from "@/app/api/oauth/callback/twitter/route"
import {
    TWITTER_OAUTH_COOKIE,
    sealTwitterOAuthSession,
    type TwitterOAuthSession,
} from "@/lib/twitter/oauth-session"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const {
    mockGetServerSession,
    mockStoreToken,
    mockGetUserById,
    mockNotifyAudit,
    mockGetAccessToken,
    mockGetUserInfo,
    mockInitialize,
    mockUpsert,
    mockSupabaseFrom,
} = vi.hoisted(() => ({
    mockGetServerSession: vi.fn(),
    mockStoreToken: vi.fn(),
    mockGetUserById: vi.fn(),
    mockNotifyAudit: vi.fn(),
    mockGetAccessToken: vi.fn(),
    mockGetUserInfo: vi.fn(),
    mockInitialize: vi.fn(),
    mockUpsert: vi.fn(),
    mockSupabaseFrom: vi.fn(),
}))

vi.mock("@/lib/auth/get-server-session", () => ({
    getServerSession: mockGetServerSession,
}))

vi.mock("@/lib/auth/user", () => ({
    getUserById: mockGetUserById,
}))

vi.mock("@/lib/audit/discord-user-audit", () => ({
    getAuditEnvironment: () => "test",
    notifyUserAuditDiscord: mockNotifyAudit,
}))

vi.mock("@/lib/token-store", () => ({
    getTokenStore: () => ({
        storeToken: mockStoreToken,
    }),
}))

vi.mock("@/lib/twitter", () => ({
    getTwitterConfig: () => ({
        oauth: {
            clientId: "consumer-key",
            clientSecret: "consumer-secret",
            redirectUri: "http://localhost:3000/api/oauth/callback/twitter",
        },
    }),
}))

vi.mock("@/lib/twitter/oauth1-service", () => ({
    TwitterOAuth1Service: class {
        initialize = mockInitialize
        getAccessToken = mockGetAccessToken
        getUserInfo = mockGetUserInfo
    },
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
        from: mockSupabaseFrom,
    }),
}))

const CALLBACK_URL = "http://localhost:3000/api/oauth/callback/twitter"

function makeSession(
    overrides: Partial<TwitterOAuthSession> = {}
): TwitterOAuthSession {
    return {
        userId: "user-123",
        oauthToken: "request-token",
        oauthTokenSecret: "request-token-secret",
        locale: "pt-BR",
        nonce: "b".repeat(32),
        iat: Date.now(),
        ...overrides,
    }
}

function makeRequest(
    query: string,
    cookieSession?: unknown,
    headers: Record<string, string> = {}
): NextRequest {
    const headersObj: Record<string, string> = { ...headers }
    if (cookieSession === null) {
        headersObj.cookie = `${TWITTER_OAUTH_COOKIE}=`
    } else if (typeof cookieSession === "string") {
        headersObj.cookie = `${TWITTER_OAUTH_COOKIE}=${cookieSession}`
    } else if (typeof cookieSession === "object") {
        headersObj.cookie = `${TWITTER_OAUTH_COOKIE}=${sealTwitterOAuthSession(
            cookieSession as TwitterOAuthSession
        )}`
    }

    return new NextRequest(`${CALLBACK_URL}${query}`, { headers: headersObj })
}

function getSetCookie(response: Response): string {
    return response.headers.get("set-cookie") || ""
}

describe("GET /api/oauth/callback/twitter — Attack Matrix", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockGetServerSession.mockResolvedValue({
            user: { id: "user-123" },
        })
        mockInitialize.mockResolvedValue(undefined)
        mockGetAccessToken.mockResolvedValue({
            oauthToken: "access-token",
            oauthTokenSecret: "access-token-secret",
            userId: "x-user-1",
            screenName: "testuser",
        })
        mockGetUserInfo.mockResolvedValue({
            id: "x-user-1",
            name: "Test User",
            username: "testuser",
            profileImageUrl: "https://pbs.twimg.com/profile.png",
        })
        mockStoreToken.mockResolvedValue(undefined)
        mockGetUserById.mockResolvedValue({ google_email: "a@b.com" })
        mockNotifyAudit.mockResolvedValue(undefined)
        mockUpsert.mockResolvedValue({ error: null })
        mockSupabaseFrom.mockReturnValue({ upsert: mockUpsert })
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe("Rows 1, 11, 17 — auth, CSRF/cookie and IDOR", () => {
        it("rejects callback without the pending cookie", async () => {
            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    null
                )
            )

            expect(response.status).toBe(307)
            expect(response.headers.get("location")).toContain(
                "oauth_error=invalid_session"
            )
            expect(getSetCookie(response)).toContain(
                `${TWITTER_OAUTH_COOKIE}=;`
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })

        it("rejects tampered pending cookies", async () => {
            const sealed = sealTwitterOAuthSession(makeSession())
            const bytes = Buffer.from(sealed, "base64url")
            bytes[bytes.length - 1] ^= 0xff

            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    bytes.toString("base64url")
                )
            )

            expect(response.headers.get("location")).toContain(
                "oauth_error=invalid_session"
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })

        it("rejects expired pending cookies", async () => {
            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession({ iat: Date.now() - 11 * 60 * 1000 })
                )
            )

            expect(response.headers.get("location")).toContain(
                "oauth_error=invalid_session"
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })

        it("rejects a mismatched oauth_token", async () => {
            const response = await GET(
                makeRequest(
                    "?oauth_token=different-token&oauth_verifier=verifier",
                    makeSession()
                )
            )

            expect(response.headers.get("location")).toContain(
                "oauth_error=invalid_session"
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })

        it("rejects callback when the authenticated user differs from cookie userId", async () => {
            mockGetServerSession.mockResolvedValue({
                user: { id: "attacker-user" },
            })

            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession({ userId: "victim-user" })
                )
            )

            expect(response.headers.get("location")).toContain(
                "oauth_error=unauthorized"
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
            expect(mockStoreToken).not.toHaveBeenCalled()
        })

        it("rejects callback without a session", async () => {
            mockGetServerSession.mockResolvedValue(null)

            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession()
                )
            )

            expect(response.headers.get("location")).toContain(
                "oauth_error=unauthorized"
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })
    })

    describe("Rows 3-9 — query parameter attacks", () => {
        it("handles user denial before checking params", async () => {
            const response = await GET(
                makeRequest("?denied=request-token", makeSession())
            )

            expect(response.headers.get("location")).toContain(
                "oauth_error=denied"
            )
            expect(getSetCookie(response)).toContain(
                `${TWITTER_OAUTH_COOKIE}=;`
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })

        it.each([
            "",
            "?oauth_token=request-token",
            "?oauth_verifier=verifier",
            "?oauth_token=&oauth_verifier=",
            "?oauth_token=request-token&oauth_verifier=%20",
        ])("rejects missing/empty params %j", async query => {
            const response = await GET(makeRequest(query, makeSession()))

            expect(response.headers.get("location")).toContain(
                "oauth_error=missing_params"
            )
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })

        it("ignores duplicate query params safely", async () => {
            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_token=evil&oauth_verifier=verifier",
                    makeSession()
                )
            )

            expect(response.status).toBe(307)
            expect(mockGetAccessToken).toHaveBeenCalledWith(
                "request-token",
                "verifier",
                "request-token-secret"
            )
        })

        it("handles oversized and special-character params without reflection", async () => {
            const token = "x".repeat(10_000)
            const response = await GET(
                makeRequest(
                    `?oauth_token=${encodeURIComponent(token)}&oauth_verifier=${encodeURIComponent("<script>alert(1)</script>")}`,
                    makeSession()
                )
            )

            const location = response.headers.get("location") || ""
            expect(location).toContain("oauth_error=invalid_session")
            expect(location).not.toContain("script")
            expect(mockGetAccessToken).not.toHaveBeenCalled()
        })
    })

    describe("Row 16 — business logic", () => {
        it("stores tokens and redirects to channels with oauth_success", async () => {
            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession({ redirectTo: "/pt-BR/dashboard/posts" })
                )
            )

            const location = response.headers.get("location") || ""
            expect(location).toContain("/pt-BR/dashboard/posts")
            expect(location).toContain("oauth_success=twitter")
            expect(getSetCookie(response)).toContain(
                `${TWITTER_OAUTH_COOKIE}=;`
            )
            expect(mockStoreToken).toHaveBeenCalledWith({
                accessToken: "access-token",
                refreshToken: "access-token-secret",
                platform: "twitter",
                userId: "user-123",
            })
            expect(mockUpsert).toHaveBeenCalledWith(
                expect.objectContaining({
                    user_id: "user-123",
                    platform: "twitter",
                    platform_user_id: "x-user-1",
                    platform_username: "@testuser",
                    status: "connected",
                }),
                { onConflict: "user_id, platform, platform_user_id" }
            )
        })

        it("still succeeds when extended profile lookup returns null", async () => {
            mockGetUserInfo.mockResolvedValue(null)

            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession()
                )
            )

            expect(response.headers.get("location")).toContain(
                "oauth_success=twitter"
            )
            expect(mockUpsert).toHaveBeenCalledWith(
                expect.objectContaining({
                    platform_username: "@testuser",
                    platform_user_id: "x-user-1",
                }),
                expect.any(Object)
            )
        })

        it("redirects with a generic error when token exchange fails", async () => {
            mockGetAccessToken.mockRejectedValue(
                new Error("provider explosion")
            )

            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession()
                )
            )

            const location = response.headers.get("location") || ""
            expect(location).toContain("oauth_error=twitter_callback_failed")
            expect(location).not.toContain("provider explosion")
            expect(getSetCookie(response)).toContain(
                `${TWITTER_OAUTH_COOKIE}=;`
            )
            expect(mockStoreToken).not.toHaveBeenCalled()
        })

        it("rejects an exchange result without a user id", async () => {
            mockGetAccessToken.mockResolvedValue({
                oauthToken: "access-token",
                oauthTokenSecret: "access-token-secret",
                userId: "",
                screenName: "testuser",
            })
            mockGetUserInfo.mockResolvedValue(null)

            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession()
                )
            )

            expect(response.headers.get("location")).toContain(
                "oauth_error=missing_user_id"
            )
            expect(mockStoreToken).not.toHaveBeenCalled()
        })
    })

    describe("Rows 14, 15, 18, 20 — redirect safety and headers", () => {
        it.each([
            "https://evil.example/phish",
            "//evil.example",
            "/%2F%2Fevil.example",
            "/\\evil.example",
            "/pt-BR/dashboard\r\nX-Injected: 1",
        ])("ignores unsafe redirectTo %j from the cookie", async redirectTo => {
            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession({ redirectTo })
                )
            )

            const location = response.headers.get("location") || ""
            expect(location).toContain("/pt-BR/dashboard/channels")
            expect(location).toContain("oauth_success=twitter")
            expect(location).not.toContain("evil.example")
            expect(location).not.toContain("X-Injected")
        })

        it("does not trust host headers for redirects", async () => {
            const request = new NextRequest(
                `https://app.example/api/oauth/callback/twitter?oauth_token=request-token&oauth_verifier=verifier`,
                {
                    headers: {
                        cookie: `${TWITTER_OAUTH_COOKIE}=${sealTwitterOAuthSession(makeSession())}`,
                        "x-forwarded-host": "evil.example",
                        host: "evil.example",
                    },
                }
            )

            const response = await GET(request)
            const location = response.headers.get("location") || ""

            expect(location).not.toContain("evil.example")
        })

        it("does not expose error details in the redirect", async () => {
            mockGetAccessToken.mockRejectedValue(
                new Error("consumer-secret=top-secret")
            )

            const response = await GET(
                makeRequest(
                    "?oauth_token=request-token&oauth_verifier=verifier",
                    makeSession()
                )
            )

            expect(response.headers.get("location")).not.toContain("top-secret")
        })
    })
})
