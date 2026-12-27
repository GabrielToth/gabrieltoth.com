import { describe, expect, it } from "vitest"
import { findShopeeAffiliateLink } from "@/lib/shopee"

describe("Shopee preissued affiliate link map", () => {
    const source = "https://shopee.com.br/product/123/456"
    const destination = "https://shopee.com.br/universal-link?affiliate=issued"

    it("returns the exact owner-provided destination for a normalized exact source match", () => {
        const map = JSON.stringify({
            "https://SHOPEE.com.br/product/123/456#product": destination,
        })
        expect(findShopeeAffiliateLink(source, map)).toBe(destination)
    })

    it("returns no link for an unmatched or malformed source", () => {
        expect(findShopeeAffiliateLink(source, "{}")).toBeNull()
        expect(
            findShopeeAffiliateLink(
                "not-a-url",
                JSON.stringify({ [source]: destination })
            )
        ).toBeNull()
    })

    it("returns no link for a malformed map", () => {
        expect(findShopeeAffiliateLink(source, "{not-json")).toBeNull()
        expect(findShopeeAffiliateLink(source, "[]")).toBeNull()
    })

    it("rejects non-Shopee source and destination hosts", () => {
        expect(
            findShopeeAffiliateLink(
                "https://evil.example/item",
                JSON.stringify({ [source]: destination })
            )
        ).toBeNull()
        expect(
            findShopeeAffiliateLink(
                source,
                JSON.stringify({ [source]: "https://evil.example/track" })
            )
        ).toBeNull()
    })

    it("rejects userinfo and nondefault ports", () => {
        expect(
            findShopeeAffiliateLink("https://user@shopee.com.br/item", "{}")
        ).toBeNull()
        expect(
            findShopeeAffiliateLink(
                source,
                JSON.stringify({ [source]: "https://shopee.com.br:444/x" })
            )
        ).toBeNull()
    })
})
