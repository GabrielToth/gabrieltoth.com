import { describe, expect, it } from "vitest"
import {
    canonicalMercadoLivreProductUrl,
    parseMercadoLivreAffiliateMap,
    resolveMercadoLivreAffiliateLink,
} from "@/lib/affiliates/mercado-livre-mapping"

const fakeProduct = "https://www.mercadolivre.com.br/item-fake-123"
const fakeAffiliate = "https://mercadolivre.com/sec/fakeownerlink"

// All test URLs and affiliate parameters in this file are fake and nonfunctional.
describe("Mercado Livre owner mapping", () => {
    it("is unavailable when owner configuration is empty", () => {
        expect(parseMercadoLivreAffiliateMap("").entries.size).toBe(0)
        expect(
            resolveMercadoLivreAffiliateLink(fakeProduct, new Map())
        ).toEqual({
            available: false,
            affiliateUrl: null,
            code: "unavailable",
        })
    })

    it("returns the exact configured official affiliate URL on exact match", () => {
        const map = parseMercadoLivreAffiliateMap(
            JSON.stringify({ [fakeProduct]: fakeAffiliate })
        ).entries
        expect(resolveMercadoLivreAffiliateLink(fakeProduct, map)).toEqual({
            available: true,
            affiliateUrl: fakeAffiliate,
            code: null,
        })
    })

    it("canonicalizes only query ordering and a trailing slash", () => {
        const canonical = canonicalMercadoLivreProductUrl(
            "https://www.mercadolivre.com.br/item-fake-123/?b=2&a=1"
        )
        expect(canonical).toBe(
            "https://www.mercadolivre.com.br/item-fake-123?a=1&b=2"
        )
    })

    it("does not match a different path or extra query parameter", () => {
        const map = parseMercadoLivreAffiliateMap(
            JSON.stringify({ [fakeProduct]: fakeAffiliate })
        ).entries
        expect(
            resolveMercadoLivreAffiliateLink(`${fakeProduct}?variant=fake`, map)
                .code
        ).toBe("unavailable")
        expect(
            resolveMercadoLivreAffiliateLink(
                "https://www.mercadolivre.com.br/other-fake-123",
                map
            ).code
        ).toBe("unavailable")
    })

    it.each([
        "http://www.mercadolivre.com.br/item-fake-123",
        "https://mercadolivre.com.br.evil.example/item-fake-123",
        "https://user:pass@www.mercadolivre.com.br/item-fake-123",
        "https://www.mercadolivre.com.br/item-fake-123#fragment",
        "javascript:alert(1)",
        "https://www.mercadolivre.com.br/item-fake-123\u0000",
        "https://www.mercadolivre.com.br/" + "x".repeat(2050),
    ])("rejects unsafe product URL: %s", value => {
        expect(canonicalMercadoLivreProductUrl(value)).toBeNull()
    })

    it("drops malformed, non-HTTPS, non-Mercado-Livre, and polluted entries", () => {
        const map = parseMercadoLivreAffiliateMap(
            JSON.stringify({
                [fakeProduct]: fakeAffiliate,
                "http://www.mercadolivre.com.br/item-fake-124": fakeAffiliate,
                "https://evil.example/item-fake-125": fakeAffiliate,
                "https://www.mercadolivre.com.br/item-fake-126":
                    "javascript:alert(1)",
            })
        )
        expect(map.entries.size).toBe(1)
        expect(map.dropped).toBe(3)
    })

    it("rejects invalid JSON and non-object JSON without failing", () => {
        expect(parseMercadoLivreAffiliateMap("{").entries.size).toBe(0)
        expect(parseMercadoLivreAffiliateMap("[]").entries.size).toBe(0)
        expect(parseMercadoLivreAffiliateMap("null").entries.size).toBe(0)
    })

    it("does not accept alternate URLs or query rewriting as a match", () => {
        const map = parseMercadoLivreAffiliateMap(
            JSON.stringify({ [fakeProduct]: fakeAffiliate })
        ).entries
        expect(
            resolveMercadoLivreAffiliateLink(
                "https://www.mercadolivre.com.br/item-fake-123?affiliate=fake-owner-link",
                map
            ).code
        ).toBe("unavailable")
    })

    it("does not treat a plain product URL as an affiliate destination", () => {
        expect(
            parseMercadoLivreAffiliateMap(
                JSON.stringify({ [fakeProduct]: fakeProduct })
            ).entries.size
        ).toBe(0)
    })

    it("rejects sensitive parameters on affiliate destinations", () => {
        expect(
            parseMercadoLivreAffiliateMap(
                JSON.stringify({
                    [fakeProduct]:
                        "https://mercadolivre.com/sec/fakeownerlink?token=secret",
                })
            ).entries.size
        ).toBe(0)
    })

    it("accepts a full tracked product URL as an issued affiliate destination", () => {
        const affiliateUrl =
            "https://produto.mercadolivre.com.br/MLB-1234567890-produto-fake-_JM?matt_tool=12345678&matt_word=owner"
        const parsed = parseMercadoLivreAffiliateMap(
            JSON.stringify({ [fakeProduct]: affiliateUrl })
        )

        expect(parsed.entries.get(fakeProduct)).toBe(affiliateUrl)
        expect(parsed.dropped).toBe(0)
    })
})
