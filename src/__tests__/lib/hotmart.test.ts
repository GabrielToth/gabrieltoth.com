import {
    HotmartLookupError,
    loadHotmartAllowlist,
    lookupHotmartAffiliateLink,
    normalizeHotmartProductUrl,
} from "@/lib/hotmart"
import { describe, expect, it } from "vitest"

const MAP = JSON.stringify({
    "https://www.hotmart.com/pt-br/products/Example-Course/?off=old":
        "https://go.hotmart.com/ISSUED",
    "slug:other-course": "https://hotmart.com/products/other-course?src=issued",
})

describe("hotmart allowlist lookup", () => {
    it("normalizes locale, host, and query to the canonical product", () => {
        expect(
            normalizeHotmartProductUrl(
                "https://www.hotmart.com/pt-br/products/Example-Course/?off=abc"
            )
        ).toEqual({
            canonicalUrl: "https://hotmart.com/products/example-course",
            productSlug: "example-course",
        })
    })

    it("returns the stored Hotlink unchanged", () => {
        const result = lookupHotmartAffiliateLink(
            "https://pay.hotmart.com/en/example-course?off=zzz",
            MAP
        )
        expect(result).toEqual({
            affiliateUrl: "https://go.hotmart.com/ISSUED",
            productSlug: "example-course",
            source: "operator_allowlist",
        })
    })

    it("matches a slug key", () => {
        const result = lookupHotmartAffiliateLink(
            "https://hotmart.com/products/other-course",
            MAP
        )
        expect(result.affiliateUrl).toBe(
            "https://hotmart.com/products/other-course?src=issued"
        )
    })

    it("returns not_found for a product outside the map", () => {
        expect(() =>
            lookupHotmartAffiliateLink(
                "https://hotmart.com/pt-br/products/unknown-course",
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "not_found" }))
    })

    it("fails closed when the map is missing or empty", () => {
        expect(() => loadHotmartAllowlist(undefined)).toThrow(
            expect.objectContaining({ code: "not_configured" })
        )
        expect(() => loadHotmartAllowlist("   ")).toThrow(
            expect.objectContaining({ code: "not_configured" })
        )
        expect(() => loadHotmartAllowlist("{}")).toThrow(
            expect.objectContaining({ code: "not_configured" })
        )
    })

    it("rejects a map that is not issued Hotmart URLs", () => {
        expect(() =>
            loadHotmartAllowlist(
                JSON.stringify({
                    "slug:course": "https://evil.example/go",
                })
            )
        ).toThrow(expect.objectContaining({ code: "invalid_config" }))
        expect(() => loadHotmartAllowlist("[]")).toThrow(HotmartLookupError)
        expect(() =>
            loadHotmartAllowlist('{"__proto__":"https://go.hotmart.com/X"}')
        ).toThrow(HotmartLookupError)
    })

    it.each([
        "not a url",
        "https://evil.example/products/course",
        "https://hotmart.com.evil.example/products/course",
        "https://user:pass@hotmart.com/products/course",
        "https://hotmart.com/blog/not-a-product",
        "https://hotmart.com/products/../admin",
        "ftp://hotmart.com/products/course",
    ])("rejects %s", url => {
        expect(() => normalizeHotmartProductUrl(url)).toThrow(
            HotmartLookupError
        )
    })
})
