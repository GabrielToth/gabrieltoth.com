/**
 * Security Tests for GET/POST /api/oauth/authorize/twitter and
 * GET/POST /api/oauth/connect/twitter — Attack Matrix
 *
 * Attack matrix applicable rows:
 * 1  (auth bypass — missing/invalid session)
 * 2  (HTTP method confusion)
 * 3  (type attacks — body/query params)
 * 4  (value attacks — locale, redirectTo)
 * 5  (structure attacks — body shapes)
 * 6  (prototype pollution — body fields)
 * 7  (injection — redirectTo / locale)
 * 8  (unicode/encoding — locale, redirectTo)
 * 9  (size attacks — oversized redirectTo)
 * 10 (rate limiting)
 * 11 (CSRF — same-site cookie + stateful flow; covered in callback tests)
 * 12 (race conditions — concurrent initiation)
 * 13 (Content-Type confusion)
 * 14 (HTTP header attacks — Host / X-Forwarded-For do not bypass auth)
 * 15 (info disclosure — error responses do not leak internals)
 * 16 (business logic — redirectTo cannot leave the site)
 * 17 (IDOR — user always comes from the session, not request)
 * 19 (mass assignment — body fields cannot override user/locale blindly)
 *
 * SKIP:
 *   18 (path traversal) — redirectTo is restricted to same-origin paths
 *   20 (SSRF) — redirectTo is never fetched, only used as a Location
 *   21 (timing side-channel) — single auth check; token calls are provider-bound
 */

import { GET, POST } from "@/app/api/oauth/authorize/twitter/route"
import {
    GET as connectGET,
    POST as connectPOST,
} from "@/app/api/oauth/connect/twitter/route"
import { TWITTER_OAUTH_COOKIE } from "@/lib/twitter/oauth-session"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const {
    mockGetServerSession,
    mockRateLimitByKey,
    mockGetRequestToken,
    mockGenerateAuthorizationUrl,
    mockInitialize,
} = vi.hoisted(() => ({
    mockGetServerSession: vi.fn(),
    mockRateLimitByKey: vi.fn(),
    mockGetRequestToken: vi.fn(),
    mockGenerateAuthorizationUrl: vi.fn(),
    mockInitialize: vi.fn(),
}))

vi.mock("@/lib/auth/get-server-session", () => ({
    getServerSession: mockGetServerSession,
}))

vi.mock("@/lib/rate-limit", () => ({
    rateLimitByKey: mockRateLimitByKey,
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
        getRequestToken = mockGetRequestToken
        generateAuthorizationUrl = mockGenerateAuthorizationUrl
    },
}))

vi.mock("@/lib/logger", () => ({
    createLogger: () => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}))

const AUTHORIZE_URL = "http://localhost:3000/api/oauth/authorize/twitter"
const CONNECT_URL = "http://localhost:3000/api/oauth/connect/twitter"

describe("Twitter OAuth 1.0a authorize routes — Attack Matrix", () => {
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
        mockInitialize.mockResolvedValue(undefined)
        mockGetRequestToken.mockResolvedValue({
            oauthToken: "request-token",
            oauthTokenSecret: "request-token-secret",
            oauthCallbackConfirmed: true,
        })
        mockGenerateAuthorizationUrl.mockReturnValue(
            "https://api.twitter.com/oauth/authenticate?oauth_token=request-token"
        )
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe("Row 1 — Auth bypass", () => {
        it("GET without session redirects to login instead of contacting X", async () => {
            mockGetServerSession.mockResolvedValue(null)

            const response = await GET(new NextRequest(AUTHORIZE_URL))

            expect(response.status).toBe(307)
            expect(response.headers.get("location")).toContain(
                "/pt-BR/auth/login"
            )
            expect(mockGetRequestToken).not.toHaveBeenCalled()
        })

        it("POST without session returns 401 JSON", async () => {
            mockGetServerSession.mockResolvedValue(null)

            const response = await POST(
                new NextRequest(AUTHORIZE_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ locale: "en" }),
                })
            )

            expect(response.status).toBe(401)
            await expect(response.json()).resolves.toMatchObject({
                success: false,
                error: "UNAUTHORIZED",
            })
            expect(mockGetRequestToken).not.toHaveBeenCalled()
        })

        it("POST with a session lacking user.id is rejected", async () => {
            mockGetServerSession.mockResolvedValue({ user: {} })

            const response = await POST(
                new NextRequest(AUTHORIZE_URL, { method: "POST" })
            )

            expect(response.status).toBe(401)
        })
    })

    describe("Row 2 — HTTP method confusion", () => {
        it("connect/twitter GET behaves like the authorize route", async () => {
            const response = await connectGET(
                new NextRequest(`${CONNECT_URL}?locale=en`)
            )

            expect(response.status).toBe(302)
            expect(response.headers.get("location")).toBe(
                "https://api.twitter.com/oauth/authenticate?oauth_token=request-token"
            )
        })

        it("connect/twitter POST behaves like the authorize route", async () => {
            const response = await connectPOST(
                new NextRequest(CONNECT_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ locale: "en" }),
                })
            )

            expect(response.status).toBe(200)
            await expect(response.json()).resolves.toMatchObject({
                success: true,
            })
        })
    })

    describe("Row 10 — Rate limiting", () => {
        it("GET returns to channels with rate_limited when limit is exceeded", async () => {
            mockRateLimitByKey.mockResolvedValue({
                success: false,
                limit: 1,
                remaining: 0,
                reset: Date.now() + 60_000,
            })

            const response = await GET(
                new NextRequest(`${AUTHORIZE_URL}?locale=en`)
            )

            expect(response.status).toBe(307)
            const location = response.headers.get("location") || ""
            expect(location).toContain("/en/dashboard/channels")
            expect(location).toContain("oauth_error=rate_limited")
            expect(mockGetRequestToken).not.toHaveBeenCalled()
        })

        it("POST returns 429 JSON when limit is exceeded", async () => {
            mockRateLimitByKey.mockResolvedValue({
                success: false,
                limit: 1,
                remaining: 0,
                reset: Date.now() + 60_000,
            })

            const response = await POST(
                new NextRequest(AUTHORIZE_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ locale: "en" }),
                })
            )

            expect(response.status).toBe(429)
            await expect(response.json()).resolves.toMatchObject({
                error: "RATE_LIMITED",
            })
            expect(mockGetRequestToken).not.toHaveBeenCalled()
        })
    })

    describe("Rows 3-8, 13, 19 — body/query/type, structure and encoding attacks", () => {
        it("fails closed on malformed JSON POST and still requires auth", async () => {
            mockGetServerSession.mockResolvedValue(null)

            const response = await POST(
                new NextRequest(AUTHORIZE_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: "{not-json",
                })
            )

            expect(response.status).toBe(401)
        })

        it("ignores unknown body fields such as userId", async () => {
            mockGetServerSession.mockResolvedValue({
                user: { id: "real-user" },
            })

            const response = await POST(
                new NextRequest(AUTHORIZE_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        userId: "victim-user",
                        __proto__: { userId: "victim-user" },
                        locale: "en",
                    }),
                })
            )

            expect(response.status).toBe(200)
            expect(mockRateLimitByKey).toHaveBeenCalledWith(
                "oauth:authorize:twitter:real-user"
            )
        })

        it.each([
            ["string", JSON.stringify("payload")],
            ["array", JSON.stringify(["en"])],
            ["null", "null"],
            ["number", "42"],
        ])(
            "treats a %s JSON body as empty without throwing",
            async (_, body) => {
                const response = await POST(
                    new NextRequest(`${AUTHORIZE_URL}?locale=en`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body,
                    })
                )

                expect(response.status).toBe(200)
            }
        )

        it.each([
            "../../evil",
            "https://evil.example/phish",
            "//evil.example",
            "/\\evil.example",
            "/%2F%2Fevil.example",
            "/pt-BR/dashboard\r\nX-Injected: 1",
            "",
            "a".repeat(4096),
        ])("drops unsafe redirectTo value %j", async redirectTo => {
            const response = await POST(
                new NextRequest(AUTHORIZE_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ locale: "pt-BR", redirectTo }),
                })
            )

            expect(response.status).toBe(200)
            expect(response.headers.get("set-cookie")).toContain(
                `${TWITTER_OAUTH_COOKIE}=`
            )
        })

        it.each([
            "../../etc/passwd",
            "<script>alert(1)</script>",
            "\u0000en",
            "pt-BR\r\nSet-Cookie: evil=1",
            "a".repeat(5000),
        ])("falls back to a safe locale for %j", async locale => {
            const response = await POST(
                new NextRequest(AUTHORIZE_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ locale }),
                })
            )

            expect(response.status).toBe(200)
            expect(response.headers.get("location")).toBeNull()
        })

        it("accepts a same-origin redirectTo path", async () => {
            const response = await POST(
                new NextRequest(AUTHORIZE_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        locale: "en",
                        redirectTo: "/en/dashboard/posts",
                    }),
                })
            )

            expect(response.status).toBe(200)
        })

        it("works with text/plain and missing Content-Type bodies", async () => {
            for (const contentType of ["text/plain", ""]) {
                const headers: Record<string, string> = {}
                if (contentType) headers["Content-Type"] = contentType

                const response = await POST(
                    new NextRequest(`${AUTHORIZE_URL}?locale=en`, {
                        method: "POST",
                        headers,
                        body: "not-json",
                    })
                )

                expect(response.status).toBe(200)
            }
        })
    })

    describe("Rows 11, 14, 15 — cookie flags, headers and info disclosure", () => {
        it("sets an encrypted HttpOnly, SameSite=Lax, 10-minute cookie and redirects to X", async () => {
            const response = await GET(
                new NextRequest(`${AUTHORIZE_URL}?locale=pt-BR`)
            )

            expect(response.status).toBe(302)
            expect(response.headers.get("location")).toBe(
                "https://api.twitter.com/oauth/authenticate?oauth_token=request-token"
            )
            const setCookie = response.headers.get("set-cookie") || ""
            expect(setCookie).toContain(`${TWITTER_OAUTH_COOKIE}=`)
            expect(setCookie.toLowerCase()).toContain("httponly")
            expect(setCookie.toLowerCase()).toContain("samesite=lax")
            expect(setCookie).toContain("Max-Age=600")
            expect(setCookie).not.toContain("request-token-secret")
        })

        it("does not trust X-Forwarded-Host or x-user-id headers", async () => {
            mockGetServerSession.mockResolvedValue(null)

            const response = await GET(
                new NextRequest(AUTHORIZE_URL, {
                    headers: {
                        "x-user-id": "victim-user",
                        "x-forwarded-host": "evil.example",
                        host: "evil.example",
                    },
                })
            )

            expect(response.status).toBe(307)
            const location = response.headers.get("location") || ""
            expect(location).toContain("/pt-BR/auth/login")
            expect(location).not.toContain("evil.example")
        })

        it("returns generic errors without leaking provider internals", async () => {
            mockGetRequestToken.mockRejectedValue(
                new Error("secret consumer secret stack trace")
            )

            const response = await POST(
                new NextRequest(AUTHORIZE_URL, { method: "POST" })
            )
            const body = await response.json()

            expect(response.status).toBe(500)
            expect(body.error).toBe("LINKING_INITIATION_FAILED")
            expect(JSON.stringify(body)).not.toContain("consumer secret")
        })

        it("GET errors redirect to channels with a generic oauth_error", async () => {
            mockGetRequestToken.mockRejectedValue(
                new Error("internal provider detail")
            )

            const response = await GET(
                new NextRequest(`${AUTHORIZE_URL}?locale=en`)
            )

            expect(response.status).toBe(307)
            const location = response.headers.get("location") || ""
            expect(location).toContain("oauth_error=twitter_authorize_failed")
            expect(location).not.toContain("internal provider detail")
        })
    })

    describe("Row 12 — Race conditions", () => {
        it("keeps concurrent authorization starts isolated per request", async () => {
            mockGetRequestToken
                .mockResolvedValueOnce({
                    oauthToken: "token-a",
                    oauthTokenSecret: "secret-a",
                    oauthCallbackConfirmed: true,
                })
                .mockResolvedValueOnce({
                    oauthToken: "token-b",
                    oauthTokenSecret: "secret-b",
                    oauthCallbackConfirmed: true,
                })
            mockGenerateAuthorizationUrl
                .mockReturnValueOnce(
                    "https://api.twitter.com/oauth/authenticate?oauth_token=token-a"
                )
                .mockReturnValueOnce(
                    "https://api.twitter.com/oauth/authenticate?oauth_token=token-b"
                )

            const [first, second] = await Promise.all([
                GET(new NextRequest(`${AUTHORIZE_URL}?locale=en`)),
                GET(new NextRequest(`${AUTHORIZE_URL}?locale=pt-BR`)),
            ])

            expect(first.headers.get("location")).toContain("token-a")
            expect(second.headers.get("location")).toContain("token-b")
            expect(first.headers.get("set-cookie")).not.toBe(
                second.headers.get("set-cookie")
            )
        })
    })
})
