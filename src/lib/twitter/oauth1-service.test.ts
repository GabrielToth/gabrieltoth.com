import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ServiceError } from "@/lib/youtube/base-service"
import { TwitterOAuth1Service } from "./oauth1-service"
import type { TwitterConfig } from "./config"

const config: TwitterConfig = {
    oauth: {
        clientId: "consumer-key",
        clientSecret: "consumer-secret",
        redirectUri: "https://example.com/api/oauth/callback/twitter",
        scopes: ["tweet.read", "tweet.write", "users.read"],
        apiVersion: "2",
    },
    rateLimit: {
        linkingAttemptsPerHour: 5,
        publishAttemptsPerHour: 10,
    },
    security: {
        tokenExpiryBufferMs: 300000,
    },
}

async function makeService(): Promise<TwitterOAuth1Service> {
    const service = new TwitterOAuth1Service(config)
    await service.initialize()
    return service
}

describe("TwitterOAuth1Service", () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it("exchanges a request token and requires callback confirmation", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValue(
                new Response(
                    "oauth_token=req-token&oauth_token_secret=req-secret&oauth_callback_confirmed=true",
                    { status: 200 }
                )
            )
        vi.stubGlobal("fetch", fetchMock)

        const service = await makeService()
        const token = await service.getRequestToken()

        expect(token).toEqual({
            oauthToken: "req-token",
            oauthTokenSecret: "req-secret",
            oauthCallbackConfirmed: true,
        })
        const [url, init] = fetchMock.mock.calls[0]
        expect(url).toBe("https://api.twitter.com/oauth/request_token")
        expect(init.method).toBe("POST")
        expect(init.headers.Authorization).toMatch(/^OAuth /)
        expect(init.headers.Authorization).toContain("oauth_callback=")
    })

    it("rejects request tokens without oauth_callback_confirmed=true", async () => {
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValue(
                    new Response(
                        "oauth_token=req-token&oauth_token_secret=req-secret&oauth_callback_confirmed=false",
                        { status: 200 }
                    )
                )
        )

        const service = await makeService()
        await expect(service.getRequestToken()).rejects.toMatchObject({
            code: "REQUEST_TOKEN_INVALID",
        })
    })

    it("builds the authorize URL with the request token", async () => {
        const service = await makeService()
        expect(service.generateAuthorizationUrl("req-token")).toBe(
            "https://api.twitter.com/oauth/authenticate?oauth_token=req-token"
        )
    })

    it("exchanges verifier for an access token pair", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValue(
                new Response(
                    "oauth_token=access-token&oauth_token_secret=access-secret&user_id=42&screen_name=testuser",
                    { status: 200 }
                )
            )
        vi.stubGlobal("fetch", fetchMock)

        const service = await makeService()
        const token = await service.getAccessToken(
            "req-token",
            "verifier",
            "req-secret"
        )

        expect(token).toEqual({
            oauthToken: "access-token",
            oauthTokenSecret: "access-secret",
            userId: "42",
            screenName: "testuser",
        })
        const [url, init] = fetchMock.mock.calls[0]
        expect(url).toBe("https://api.twitter.com/oauth/access_token")
        expect(init.headers.Authorization).toContain(
            'oauth_verifier="verifier"'
        )
        expect(init.headers.Authorization).toContain('oauth_token="req-token"')
    })

    it("rejects incomplete access token responses", async () => {
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValue(
                    new Response("oauth_token=access-token", { status: 200 })
                )
        )

        const service = await makeService()
        await expect(
            service.getAccessToken("req-token", "verifier", "req-secret")
        ).rejects.toMatchObject({ code: "ACCESS_TOKEN_INVALID" })
    })

    it("parses JSON API errors into ServiceError detail", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                new Response(
                    JSON.stringify({
                        title: "Too Many Requests",
                        detail: "Rate limit exceeded",
                    }),
                    { status: 429 }
                )
            )
        )

        const service = await makeService()
        await expect(
            service.apiRequest("GET", "/users/me", "token", "secret")
        ).rejects.toSatisfy((error: unknown) => {
            expect(error).toBeInstanceOf(ServiceError)
            expect((error as ServiceError).statusCode).toBe(429)
            expect((error as ServiceError).message).toContain(
                "Rate limit exceeded"
            )
            return true
        })
    })

    it("returns parsed JSON on successful API requests", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    data: { id: "42", name: "Test", username: "testuser" },
                }),
                { status: 200 }
            )
        )
        vi.stubGlobal("fetch", fetchMock)

        const service = await makeService()
        const user = await service.getUserInfo("token", "secret")

        expect(user).toEqual({ id: "42", name: "Test", username: "testuser" })
        const [url, init] = fetchMock.mock.calls[0]
        expect(url).toBe(
            "https://api.twitter.com/2/users/me?user.fields=profile_image_url"
        )
        expect(init.method).toBe("GET")
    })

    it("returns null from getUserInfo when the API call fails", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response("nope", { status: 401 }))
        )

        const service = await makeService()
        expect(await service.getUserInfo("token", "secret")).toBeNull()
    })

    it("refuses to call the API before initialize()", async () => {
        const service = new TwitterOAuth1Service(config)
        await expect(service.getRequestToken()).rejects.toMatchObject({
            code: "SERVICE_NOT_READY",
        })
    })
})
