import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
    TWEET_MAX_WEIGHTED_LENGTH,
    buildTweetBody,
    generateAuthHeader,
    generateSignature,
    measureTweetLength,
    postToTwitter,
    validateTweetText,
} from "./twitter"

const { mockGetToken } = vi.hoisted(() => ({
    mockGetToken: vi.fn(),
}))

vi.mock("@/lib/token-store", () => ({
    getTokenStore: () => ({
        getToken: mockGetToken,
    }),
}))

vi.mock("@/lib/twitter/config", () => ({
    getTwitterConfig: () => ({
        oauth: {
            clientId: "consumer-key",
            clientSecret: "consumer-secret",
            redirectUri: "http://localhost:3000/api/oauth/callback/twitter",
            scopes: [],
            apiVersion: "2",
        },
        rateLimit: {
            linkingAttemptsPerHour: 5,
            publishAttemptsPerHour: 10,
        },
        security: {
            tokenExpiryBufferMs: 300000,
        },
    }),
}))

describe("Twitter/X weighted length", () => {
    it("counts plain ASCII text by character", () => {
        expect(measureTweetLength("hello world")).toBe(11)
    })

    it("counts every URL as 23 characters regardless of its real length", () => {
        expect(measureTweetLength("https://example.com/a/very/long/path")).toBe(
            23
        )
        expect(measureTweetLength("check https://x.com/test now")).toBe(
            6 + 23 + 4
        )
    })

    it("counts wide CJK characters as 2", () => {
        expect(measureTweetLength("日本語")).toBe(6)
    })

    it("counts emoji sequences as 2 total", () => {
        expect(measureTweetLength("😀")).toBe(2)
        expect(measureTweetLength("👍🏽")).toBe(2)
        expect(measureTweetLength("👨‍👩‍👧‍👦")).toBe(2)
    })
})

describe("validateTweetText", () => {
    it("rejects empty and whitespace-only text", () => {
        expect(validateTweetText("").valid).toBe(false)
        expect(validateTweetText("   \n\t ").valid).toBe(false)
    })

    it("accepts text at exactly the weighted limit", () => {
        const result = validateTweetText("a".repeat(TWEET_MAX_WEIGHTED_LENGTH))
        expect(result.valid).toBe(true)
        expect(result.weightedLength).toBe(280)
    })

    it("rejects text above the weighted limit", () => {
        const result = validateTweetText("a".repeat(281))
        expect(result.valid).toBe(false)
        expect(result.error).toContain("280")
    })

    it("accepts a long URL that would exceed 280 raw characters", () => {
        const text = `https://example.com/${"a".repeat(300)}`
        expect(validateTweetText(text).valid).toBe(true)
    })
})

describe("buildTweetBody", () => {
    it("includes media ids capped at four", () => {
        const body = buildTweetBody({
            userId: "u1",
            text: "hello",
            mediaIds: ["1", "2", "3", "4", "5"],
        })
        expect(body).toEqual({
            text: "hello",
            media: { media_ids: ["1", "2", "3", "4"] },
        })
    })

    it("sends quote_tweet_id when quoting", () => {
        const body = buildTweetBody({
            userId: "u1",
            text: "quoting",
            quoteTweetId: "12345",
        })
        expect(body.quote_tweet_id).toBe("12345")
    })

    it("sends reply.in_reply_to_tweet_id when replying", () => {
        const body = buildTweetBody({
            userId: "u1",
            text: "replying",
            replyToTweetId: "67890",
        })
        expect(body.reply).toEqual({ in_reply_to_tweet_id: "67890" })
    })

    it("passes through valid reply_settings enum values", () => {
        for (const value of [
            "following",
            "mentionedUsers",
            "subscribers",
            "verified",
        ] as const) {
            expect(
                buildTweetBody({
                    userId: "u1",
                    text: "hi",
                    replySettings: value,
                }).reply_settings
            ).toBe(value)
        }
    })
})

describe("OAuth 1.0a signing", () => {
    it("produces a deterministic HMAC-SHA1 signature for fixed inputs", () => {
        const first = generateSignature(
            "POST",
            "https://api.twitter.com/2/tweets",
            {
                oauth_consumer_key: "key",
                oauth_nonce: "nonce",
                oauth_signature_method: "HMAC-SHA1",
                oauth_timestamp: "1700000000",
                oauth_version: "1.0",
            },
            "secret",
            "token-secret"
        )
        const second = generateSignature(
            "POST",
            "https://api.twitter.com/2/tweets",
            {
                oauth_version: "1.0",
                oauth_timestamp: "1700000000",
                oauth_signature_method: "HMAC-SHA1",
                oauth_nonce: "nonce",
                oauth_consumer_key: "key",
            },
            "secret",
            "token-secret"
        )
        expect(first).toBe(second)
        expect(first).toMatch(/^[A-Za-z0-9+/]+=*$/)
    })

    it("includes all required oauth fields in the Authorization header", () => {
        const header = generateAuthHeader(
            "POST",
            "https://api.twitter.com/2/tweets",
            "consumer-key",
            "consumer-secret",
            "access-token",
            "access-token-secret"
        )
        expect(header).toMatch(/^OAuth /)
        expect(header).toContain('oauth_consumer_key="consumer-key"')
        expect(header).toContain('oauth_token="access-token"')
        expect(header).toContain('oauth_signature_method="HMAC-SHA1"')
        expect(header).toContain("oauth_signature=")
    })
})

describe("postToTwitter", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockGetToken.mockResolvedValue({
            accessToken: "access-token",
            refreshToken: "access-token-secret",
        })
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it("rejects a missing userId without touching the network", async () => {
        const fetchMock = vi.fn()
        vi.stubGlobal("fetch", fetchMock)

        const result = await postToTwitter({ userId: "", text: "hello" })
        expect(result.success).toBe(false)
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it("rejects when no X account is linked", async () => {
        mockGetToken.mockResolvedValue(null)
        const fetchMock = vi.fn()
        vi.stubGlobal("fetch", fetchMock)

        const result = await postToTwitter({ userId: "u1", text: "hello" })
        expect(result.success).toBe(false)
        expect(result.error).toContain("not linked")
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it("rejects an incomplete token pair", async () => {
        mockGetToken.mockResolvedValue({
            accessToken: "access-token",
            refreshToken: "",
        })
        const fetchMock = vi.fn()
        vi.stubGlobal("fetch", fetchMock)

        const result = await postToTwitter({ userId: "u1", text: "hello" })
        expect(result.success).toBe(false)
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it("posts to /2/tweets and returns the canonical X status URL", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ data: { id: "999" } }), {
                status: 201,
                headers: { "Content-Type": "application/json" },
            })
        )
        vi.stubGlobal("fetch", fetchMock)

        const result = await postToTwitter({
            userId: "u1",
            text: "hello",
            quoteTweetId: "123",
        })

        expect(result).toEqual({
            success: true,
            tweetId: "999",
            url: "https://x.com/i/web/status/999",
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0]
        expect(url).toBe("https://api.twitter.com/2/tweets")
        expect(init.method).toBe("POST")
        expect(JSON.parse(init.body)).toEqual({
            text: "hello",
            quote_tweet_id: "123",
        })
    })

    it("parses X API error messages from the response body", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                new Response(
                    JSON.stringify({
                        errors: [
                            {
                                message:
                                    "You are not allowed to create a Tweet with duplicate content.",
                            },
                        ],
                    }),
                    { status: 403 }
                )
            )
        )

        const result = await postToTwitter({ userId: "u1", text: "hello" })
        expect(result.success).toBe(false)
        expect(result.error).toBe(
            "You are not allowed to create a Tweet with duplicate content."
        )
    })

    it("maps 429 to a rate-limit message", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("", { status: 429 }))
        )

        const result = await postToTwitter({ userId: "u1", text: "hello" })
        expect(result.success).toBe(false)
        expect(result.error).toContain("rate limit")
    })

    it("rejects malformed success responses", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("not-json", { status: 201 }))
        )

        const result = await postToTwitter({ userId: "u1", text: "hello" })
        expect(result.success).toBe(false)
        expect(result.error).toContain("invalid response")
    })
})
