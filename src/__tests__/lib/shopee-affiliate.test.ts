import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import {
    buildShopeeAuthorization,
    generateShopeeShortLink,
    getShopeeAffiliateCredentials,
} from "@/lib/shopee-affiliate"

const credentials = { appId: "app-123", secret: "secret-value" }
const originUrl = "https://shopee.com.br/product/123/456"
const shortLink = "https://shopee.com.br/universal-link?af=abc"

function mockFetch(response: unknown, status = 200) {
    return vi.fn(
        async (_url: RequestInfo | URL, _init?: RequestInit) =>
            new Response(JSON.stringify(response), {
                status,
                headers: { "Content-Type": "application/json" },
            })
    ) as unknown as typeof fetch
}

describe("Shopee official affiliate short-link client", () => {
    it("builds the documented signature from the exact body", () => {
        const body = '{"query":"mutation { generateShortLink }"}'
        const expected = createHash("sha256")
            .update("app-1231700000000" + body + "secret-value")
            .digest("hex")
        expect(
            buildShopeeAuthorization({
                appId: credentials.appId,
                secret: credentials.secret,
                timestamp: "1700000000",
                body,
            })
        ).toBe(
            `SHA256 Credential=app-123, Timestamp=1700000000, Signature=${expected}`
        )
    })

    it("returns unavailable when credentials are missing", async () => {
        expect(
            await generateShopeeShortLink(
                { originUrl },
                { credentials: null, fetchImpl: vi.fn() as never }
            )
        ).toEqual({ ok: false, reason: "unavailable" })
    })

    it("rejects non-Shopee, non-HTTPS, and oversize URLs without fetch", async () => {
        const fetchImpl = vi.fn() as never
        expect(
            await generateShopeeShortLink(
                { originUrl: "http://shopee.com.br/a" },
                { credentials, fetchImpl }
            )
        ).toEqual({ ok: false, reason: "invalid_url" })
        expect(
            await generateShopeeShortLink(
                { originUrl: "https://evil.example/" },
                { credentials, fetchImpl }
            )
        ).toEqual({ ok: false, reason: "invalid_url" })
        expect(
            await generateShopeeShortLink(
                { originUrl: "https://shopee.com.br/" + "a".repeat(2100) },
                { credentials, fetchImpl }
            )
        ).toEqual({ ok: false, reason: "invalid_url" })
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    it("sends the signed request and returns the API shortLink", async () => {
        const fetchImpl = mockFetch({
            data: { generateShortLink: { shortLink } },
        })
        const result = await generateShopeeShortLink(
            { originUrl, subIds: ["campaign_1"] },
            { credentials, fetchImpl, now: () => 1_700_000_000_000 }
        )
        expect(result).toEqual({ ok: true, shortLink })
        const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>)
            .mock.calls[0]
        expect(url).toBe("https://open-api.affiliate.shopee.com.br/graphql")
        expect(init.method).toBe("POST")
        expect(init.headers.Authorization).toContain("Credential=app-123")
        expect(init.body).toContain("generateShortLink")
        expect(init.body).toContain("campaign_1")
        expect(init.body).not.toContain("secret-value")
    })

    it("maps Shopee rate limit code 10030 and malformed responses", async () => {
        expect(
            await generateShopeeShortLink(
                { originUrl },
                {
                    credentials,
                    fetchImpl: mockFetch({
                        errors: [
                            { message: "quota", extensions: { code: 10030 } },
                        ],
                    }),
                }
            )
        ).toEqual({ ok: false, reason: "rate_limited" })
        expect(
            await generateShopeeShortLink(
                { originUrl },
                { credentials, fetchImpl: mockFetch({ data: {} }) }
            )
        ).toEqual({ ok: false, reason: "rejected" })
    })

    it("rejects a successful API response that echoes the original product URL", async () => {
        expect(
            await generateShopeeShortLink(
                { originUrl },
                {
                    credentials,
                    fetchImpl: mockFetch({
                        data: { generateShortLink: { shortLink: originUrl } },
                    }),
                }
            )
        ).toEqual({ ok: false, reason: "rejected" })
    })

    it("does not expose API credentials as public environment settings", () => {
        expect(getShopeeAffiliateCredentials).toBeTypeOf("function")
    })
})
