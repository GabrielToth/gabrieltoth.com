import { afterEach, describe, expect, it, vi } from "vitest"
import {
    AliExpressAffiliateError,
    generateAliExpressAffiliateLink,
    getAliExpressAffiliateConfig,
    getAliExpressAffiliateFallbacks,
    resolveAliExpressAffiliateLink,
    validateAliExpressProductUrl,
} from "./aliexpress-affiliate"

afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

const config = {
    appKey: "app-key",
    appSecret: "app-secret",
    trackingId: "owner-track",
}
const productUrl = "https://www.aliexpress.com/item/1005001234567890.html"
const ownerIssuedUrl = "https://s.click.aliexpress.com/e/owner"
const fallback = [{ sourceUrl: productUrl, affiliateUrl: ownerIssuedUrl }]
const response = (overrides: Record<string, unknown> = {}) =>
    new Response(
        JSON.stringify({
            aliexpress_affiliate_link_generate_response: {
                resp_result: {
                    resp_code: 200,
                    result: {
                        tracking_id: "owner-track",
                        promotion_links: {
                            promotion_link: [
                                {
                                    source_value: productUrl,
                                    promotion_link: ownerIssuedUrl,
                                },
                            ],
                        },
                        ...overrides,
                    },
                },
            },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
    )

describe("AliExpress affiliate links", () => {
    it("fails closed when any owner API credential is missing", () => {
        vi.stubEnv("ALIEXPRESS_APP_KEY", "key")
        vi.stubEnv("ALIEXPRESS_APP_SECRET", "secret")
        vi.stubEnv("ALIEXPRESS_TRACKING_ID", "")
        expect(getAliExpressAffiliateConfig()).toBeNull()
    })

    it("defaults owner-issued fallback configuration to empty", () => {
        vi.stubEnv("ALIEXPRESS_OWNER_ISSUED_LINKS", "")
        expect(getAliExpressAffiliateFallbacks()).toEqual([])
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

    it("sends owner tracking ID and returns the verified API response", async () => {
        vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000)
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response())
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).resolves.toBe(ownerIssuedUrl)
        const [, options] = fetcher.mock.calls[0]
        expect(options!.method).toBe("POST")
        expect((options!.body as URLSearchParams).get("tracking_id")).toBe(
            "owner-track"
        )
        expect((options!.body as URLSearchParams).get("sign")).toBe(
            "911EC6E352D6165D31EE27633C35BF97A28E2A57E501DD8DBABC6EDF000AAF2A"
        )
    })

    it("accepts the official AliExpress response envelope and promotion link shape", async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response())
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).resolves.toBe(ownerIssuedUrl)
    })

    it("continues to accept the root resp_result format", async () => {
        const legacyResponse = new Response(
            JSON.stringify({
                resp_result: {
                    resp_code: "200",
                    result: {
                        tracking_id: config.trackingId,
                        promotion_links: [
                            {
                                source_value: productUrl,
                                promotion_link: ownerIssuedUrl,
                            },
                        ],
                    },
                },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        )
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(legacyResponse)
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).resolves.toBe(ownerIssuedUrl)
    })

    it("rejects a response without the configured tracking ID", async () => {
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValue(response({ tracking_id: "other" }))
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).rejects.toThrow("could not verify")
    })

    it("rejects an error response envelope", async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(JSON.stringify({ error_response: { code: 50 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            })
        )
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).rejects.toThrow("could not verify")
    })

    it("rejects an unsafe API-returned affiliate destination", async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            response({
                promotion_links: [
                    {
                        source_value: productUrl,
                        promotion_link: "https://evil.example/",
                    },
                ],
            })
        )
        await expect(
            generateAliExpressAffiliateLink(productUrl, config, fetcher)
        ).rejects.toThrow("invalid affiliate link")
    })

    it("uses only an exact owner-issued source match when API credentials are absent", async () => {
        await expect(
            resolveAliExpressAffiliateLink(productUrl, null, fallback)
        ).resolves.toBe(ownerIssuedUrl)
        await expect(
            resolveAliExpressAffiliateLink(
                `${productUrl}?other=1`,
                null,
                fallback
            )
        ).rejects.toThrow("configuration is missing")
    })

    it("rejects owner-issued fallback destinations outside the official allowlist", async () => {
        const unsafe = [
            { sourceUrl: productUrl, affiliateUrl: "https://evil.example/" },
        ]
        await expect(
            resolveAliExpressAffiliateLink(productUrl, null, unsafe)
        ).rejects.toThrow("configuration is missing")
    })

    it("prefers the API over a configured fallback", async () => {
        const apiUrl = "https://a.aliexpress.com/_api"
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            response({
                promotion_links: [
                    { source_value: productUrl, promotion_link: apiUrl },
                ],
            })
        )
        await expect(
            resolveAliExpressAffiliateLink(
                productUrl,
                config,
                fallback,
                fetcher
            )
        ).resolves.toBe(apiUrl)
    })

    it("uses an exact owner-issued fallback after API failure", async () => {
        const fetcher = vi
            .fn<typeof fetch>()
            .mockRejectedValue(new Error("offline"))
        await expect(
            resolveAliExpressAffiliateLink(
                productUrl,
                config,
                fallback,
                fetcher
            )
        ).resolves.toBe(ownerIssuedUrl)
    })

    it("falls back to the exact owner-issued link when API tracking does not match", async () => {
        const fetcher = vi
            .fn<typeof fetch>()
            .mockResolvedValue(response({ tracking_id: "other" }))
        await expect(
            resolveAliExpressAffiliateLink(
                productUrl,
                config,
                fallback,
                fetcher
            )
        ).resolves.toBe(ownerIssuedUrl)
    })

    it("fails closed after API failure without a matching fallback", async () => {
        const fetcher = vi
            .fn<typeof fetch>()
            .mockRejectedValue(new Error("offline"))
        await expect(
            resolveAliExpressAffiliateLink(productUrl, config, [], fetcher)
        ).rejects.toThrow("service unavailable")
    })
})
