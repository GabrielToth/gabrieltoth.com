import { afterEach, describe, expect, it, vi } from "vitest"
import {
    AliExpressAffiliateError,
    generateAliExpressAffiliateLink,
    getAliExpressAffiliateConfig,
    validateAliExpressProductUrl,
} from "./aliexpress-affiliate"

afterEach(() => {
    vi.unstubAllEnvs()
})

const config = {
    appKey: "app-key",
    appSecret: "app-secret",
    trackingId: "owner-track",
}
const productUrl = "https://www.aliexpress.com/item/1005001234567890.html"
const response = (overrides: Record<string, unknown> = {}) =>
    new Response(
        JSON.stringify({
            resp_result: {
                resp_code: "200",
                result: {
                    tracking_id: "owner-track",
                    promotion_links: [
                        {
                            source_value: productUrl,
                            promotion_link:
                                "https://s.click.aliexpress.com/e/owner",
                        },
                    ],
                    ...overrides,
                },
            },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
    )

describe("AliExpress affiliate links", () => {
    it("fails closed when any owner credential is missing", () => {
        vi.stubEnv("ALIEXPRESS_APP_KEY", "key")
        vi.stubEnv("ALIEXPRESS_APP_SECRET", "secret")
        vi.stubEnv("ALIEXPRESS_TRACKING_ID", "")
        expect(getAliExpressAffiliateConfig()).toBeNull()
    })

    it("accepts only HTTPS AliExpress product URLs", () => {
        expect(validateAliExpressProductUrl(productUrl).hostname).toBe(
            "www.aliexpress.com"
        )
        for (const url of [
            "http://www.aliexpress.com/item/1",
            "https://evil.example/item/1",
            "https://user@aliexpress.com/item/1",
        ]) {
            expect(() => validateAliExpressProductUrl(url)).toThrow(
                AliExpressAffiliateError
            )
        }
    })

    it("sends the owner tracking id and returns only a matching generated link", async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response())
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).resolves.toBe("https://s.click.aliexpress.com/e/owner")
        const [, options] = fetcher.mock.calls[0]
        expect(options).toBeDefined()
        expect(options!.method).toBe("POST")
        expect(options!.body).toBeInstanceOf(URLSearchParams)
        expect((options!.body as URLSearchParams).get("tracking_id")).toBe(
            "owner-track"
        )
        expect((options!.body as URLSearchParams).has("sign")).toBe(true)
        expect(options!.headers).toMatchObject({ Accept: "application/json" })
    })

    it("rejects a response that does not echo the configured tracking id", async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(
                JSON.stringify({
                    resp_result: {
                        resp_code: "200",
                        result: {
                            tracking_id: "other",
                            promotion_links: [],
                        },
                    },
                }),
                { headers: { "Content-Type": "application/json" } }
            )
        )
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).rejects.toThrow("could not verify")
    })

    it("rejects an unsafe or mismatched returned link", async () => {
        const bad = response({
            promotion_links: [
                {
                    source_value: productUrl,
                    promotion_link: "https://evil.example/",
                },
            ],
        })
        await expect(
            generateAliExpressAffiliateLink(
                productUrl,
                config,
                vi.fn<typeof fetch>().mockResolvedValue(bad)
            )
        ).rejects.toThrow("invalid affiliate link")
    })

    it("does not leak transport errors", async () => {
        await expect(
            generateAliExpressAffiliateLink(
                productUrl,
                config,
                vi.fn<typeof fetch>().mockRejectedValue(new Error("secret"))
            )
        ).rejects.toThrow("service unavailable")
    })
})
