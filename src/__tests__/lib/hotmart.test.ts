import {
    HotmartLookupError,
    loadHotmartAllowlist,
    loadHotmartOfferCatalog,
    lookupHotmartAffiliateLink,
    lookupHotmartRuntimeAffiliateLink,
    normalizeHotmartProductUrl,
    resolveHotmartOffer,
} from "@/lib/hotmart"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const MAP = JSON.stringify({
    "https://www.hotmart.com/pt-br/products/Example-Course/?off=old":
        "https://go.hotmart.com/B12345678A",
    "slug:other-course": "https://go.hotmart.com/O23456789B",
})

const CATALOG = JSON.stringify({
    version: 1,
    externalHosts: ["producer.example"],
    products: [
        {
            productId: "product-1",
            slug: "example-course",
            aliases: [
                {
                    value: "slug:example-course",
                    ownerVerified: true,
                },
                {
                    value: "https://hotmart.com/pt-br/products/example-course",
                    ownerVerified: true,
                },
                {
                    value: "https://producer.example/course/sales",
                    ownerVerified: true,
                },
            ],
            affiliationStatus: "approved",
            offers: [
                {
                    offerId: "offer-basic",
                    aliases: [{ value: "abc123", ownerVerified: true }],
                    status: "active",
                    links: [
                        {
                            url: "https://go.hotmart.com/B12345678A",
                            aliases: [],
                            kind: "standard",
                            status: "active",
                            ownerVerified: true,
                        },
                        {
                            url: "https://producer.example/course/sales",
                            aliases: [],
                            kind: "sales_page",
                            status: "active",
                            ownerVerified: true,
                            issuedHotlinkUrl:
                                "https://go.hotmart.com/B12345678A",
                        },
                    ],
                },
                {
                    offerId: "offer-premium",
                    aliases: [{ value: "premium", ownerVerified: true }],
                    status: "active",
                    links: [
                        {
                            url: "https://producer.example/course/premium?price=199",
                            aliases: [
                                {
                                    value: "https://producer.example/course/premium?price=199&campaign=approved",
                                    ownerVerified: true,
                                },
                            ],
                            kind: "dynamic_destination",
                            status: "active",
                            ownerVerified: true,
                            dynamicDestinationAuthorized: true,
                            issuedHotlinkUrl:
                                "https://go.hotmart.com/P23456789B",
                        },
                        {
                            url: "https://go.hotmart.com/P23456789B",
                            aliases: [],
                            kind: "standard",
                            status: "active",
                            ownerVerified: true,
                        },
                    ],
                },
            ],
        },
    ],
})

const createTwoDestinationCatalog = (secondLinkStatus = "active") => {
    const catalog = JSON.parse(CATALOG)
    catalog.products[0].offers[0].links = [
        {
            url: "https://producer.example/course/standard",
            aliases: [
                {
                    value: "https://producer.example/course/standard-alias",
                    ownerVerified: true,
                },
            ],
            kind: "standard",
            status: "active",
            ownerVerified: true,
            issuedHotlinkUrl: "https://go.hotmart.com/S23456789D",
        },
        {
            url: "https://go.hotmart.com/S23456789D",
            aliases: [],
            kind: "standard",
            status: "active",
            ownerVerified: true,
        },
        {
            url: "https://producer.example/course/long-destination?campaign=approved",
            aliases: [],
            kind: "dynamic_destination",
            status: secondLinkStatus,
            ownerVerified: true,
            dynamicDestinationAuthorized: true,
            issuedHotlinkUrl: "https://go.hotmart.com/D23456789C",
        },
        {
            url: "https://go.hotmart.com/D23456789C",
            aliases: [],
            kind: "standard",
            status: "active",
            ownerVerified: true,
        },
    ]
    return JSON.stringify(catalog)
}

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
            affiliateUrl: "https://go.hotmart.com/B12345678A",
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
            "https://go.hotmart.com/O23456789B"
        )
    })

    it("fails closed for conflicting Hotlinks that normalize to the same slug", () => {
        const allowlist = JSON.stringify({
            "https://hotmart.com/products/shared-course?off=first":
                "https://go.hotmart.com/F12345678A",
            "https://pay.hotmart.com/shared-course?off=second":
                "https://go.hotmart.com/S12345678B",
            "https://hotmart.com/products/unique-course":
                "https://go.hotmart.com/U12345678C",
        })

        expect(() =>
            lookupHotmartAffiliateLink(
                "https://hotmart.com/products/shared-course?off=first",
                allowlist
            )
        ).toThrow(expect.objectContaining({ code: "ambiguous_offer" }))
        expect(() =>
            lookupHotmartAffiliateLink(
                "https://pay.hotmart.com/shared-course?off=second",
                allowlist
            )
        ).toThrow(expect.objectContaining({ code: "ambiguous_offer" }))
        expect(
            lookupHotmartAffiliateLink(
                "https://hotmart.com/products/unique-course",
                allowlist
            ).affiliateUrl
        ).toBe("https://go.hotmart.com/U12345678C")
    })

    it("keeps normalized aliases when they resolve to the same Hotlink", () => {
        const allowlist = JSON.stringify({
            "https://www.hotmart.com/pt-br/products/shared-course?off=first":
                "https://go.hotmart.com/S12345678B",
            "https://pay.hotmart.com/en/shared-course?off=second":
                "https://go.hotmart.com/S12345678B",
            "slug:shared-course": "https://go.hotmart.com/S12345678B",
        })

        expect(
            lookupHotmartAffiliateLink(
                "https://hotmart.com/products/shared-course",
                allowlist
            ).affiliateUrl
        ).toBe("https://go.hotmart.com/S12345678B")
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
        "https://hotmart.com/products/other-course?src=issued",
        "https://hotmart.com/marketplace/other-course",
        "https://pay.hotmart.com/checkout/other-course",
    ])("rejects a raw Hotmart page as a legacy destination: %s", url => {
        expect(() =>
            loadHotmartAllowlist(JSON.stringify({ "slug:other-course": url }))
        ).toThrow(expect.objectContaining({ code: "invalid_config" }))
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

describe("Hotmart verified offer catalog", () => {
    it("serves the exact active catalog offer through the runtime resolver", () => {
        expect(
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course?off=abc123",
                CATALOG,
                MAP
            )
        ).toEqual({
            affiliateUrl: "https://go.hotmart.com/B12345678A",
            productSlug: "example-course",
            source: "operator_allowlist",
        })
    })

    it("does not let an unconfigured variant fall through to the legacy default", () => {
        expect(() =>
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course?off=unknown",
                CATALOG,
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "not_found" }))
    })

    it("does not fall back to legacy links when the configured catalog is invalid", () => {
        expect(() =>
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course?off=abc123",
                "{invalid-json",
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "invalid_config" }))
    })

    it("keeps valid missing products queueable without a legacy fallback", () => {
        expect(() =>
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/not-in-catalog",
                CATALOG,
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "not_found" }))
    })

    it("blocks an inactive offer without using the legacy mapping", () => {
        const input = JSON.parse(CATALOG)
        input.products[0].offers[0].status = "inactive"
        expect(() =>
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course?off=abc123",
                JSON.stringify(input),
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "inactive_offer" }))
    })

    it("keeps unapproved affiliation blocked instead of queueable", () => {
        const input = JSON.parse(CATALOG)
        input.products[0].affiliationStatus = "not_affiliated"
        expect(() =>
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course?off=abc123",
                JSON.stringify(input),
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "enrollment_required" }))
    })

    it("blocks an inactive link without using the legacy mapping", () => {
        const input = JSON.parse(CATALOG)
        input.products[0].offers[0].links[0].status = "inactive"
        expect(() =>
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course?off=abc123",
                JSON.stringify(input),
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "inactive_offer" }))
    })

    it("blocks an ambiguous product without using the legacy mapping", () => {
        expect(() =>
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course",
                CATALOG,
                MAP
            )
        ).toThrow(expect.objectContaining({ code: "ambiguous_offer" }))
    })

    it("preserves legacy response behavior when catalog mode is not enabled", () => {
        expect(
            lookupHotmartRuntimeAffiliateLink(
                "https://hotmart.com/products/example-course?off=abc123",
                undefined,
                MAP
            )
        ).toEqual({
            affiliateUrl: "https://go.hotmart.com/B12345678A",
            productSlug: "example-course",
            source: "operator_allowlist",
        })
    })

    it("consumes JSON printed by the normalize CLI command", () => {
        const directory = mkdtempSync(join(tmpdir(), "hotmart-catalog-"))
        const inputPath = join(directory, "catalog.json")
        try {
            writeFileSync(inputPath, CATALOG)
            const normalized = execFileSync(
                process.execPath,
                ["scripts/hotmart-catalog.mjs", "normalize", inputPath],
                { encoding: "utf8" }
            )
            expect(
                lookupHotmartRuntimeAffiliateLink(
                    "https://hotmart.com/products/example-course?off=premium",
                    normalized,
                    MAP
                ).affiliateUrl
            ).toBe("https://go.hotmart.com/P23456789B")
        } finally {
            rmSync(directory, { recursive: true, force: true })
        }
    })

    it("matches a specific product and offer without changing the issued Hotlink", () => {
        expect(
            resolveHotmartOffer(
                "https://hotmart.com/products/example-course?off=abc123",
                CATALOG
            )
        ).toEqual({
            status: "matched",
            affiliateUrl: "https://go.hotmart.com/B12345678A",
            productId: "product-1",
            productSlug: "example-course",
            offerId: "offer-basic",
            linkKind: "standard",
        })
    })

    it("accepts an explicitly authorized owner-verified alternative Hotlink", () => {
        const catalog = JSON.parse(CATALOG)
        catalog.products[0].offers[0].links[0].kind = "producer_alternative"
        catalog.products[0].offers[0].links[0].producerAlternativeAuthorized = true

        expect(
            resolveHotmartOffer(
                "https://hotmart.com/products/example-course?off=abc123",
                JSON.stringify(catalog)
            )
        ).toMatchObject({
            status: "matched",
            affiliateUrl: "https://go.hotmart.com/B12345678A",
            linkKind: "producer_alternative",
        })
    })

    it("does not discard non-offer query parameters while matching a product", () => {
        expect(
            resolveHotmartOffer(
                "https://hotmart.com/products/example-course?off=abc123&src=other",
                CATALOG
            )
        ).toEqual({ status: "no_match", productSlug: "example-course" })
    })

    it("matches an exact allowlisted producer sales page to its offer", () => {
        expect(
            resolveHotmartOffer(
                "https://producer.example/course/sales",
                CATALOG
            )
        ).toMatchObject({
            status: "matched",
            affiliateUrl: "https://go.hotmart.com/B12345678A",
            offerId: "offer-basic",
        })
    })

    it("selects an exact approved destination URL when an offer has multiple active links", () => {
        expect(
            resolveHotmartOffer(
                "https://producer.example/course/long-destination?campaign=approved",
                createTwoDestinationCatalog()
            )
        ).toMatchObject({
            status: "matched",
            affiliateUrl: "https://go.hotmart.com/D23456789C",
            linkKind: "standard",
        })
    })

    it("selects a registered alias when an offer has multiple active links", () => {
        expect(
            resolveHotmartOffer(
                "https://producer.example/course/standard-alias",
                createTwoDestinationCatalog()
            )
        ).toMatchObject({
            status: "matched",
            affiliateUrl: "https://go.hotmart.com/S23456789D",
            linkKind: "standard",
        })
    })

    it("does not fall through from an exact inactive destination URL to another active link", () => {
        expect(
            resolveHotmartOffer(
                "https://producer.example/course/long-destination?campaign=approved",
                createTwoDestinationCatalog("inactive")
            )
        ).toMatchObject({ status: "inactive", offerId: "offer-basic" })
    })

    it("blocks an inactive mapped Hotlink without selecting another offer link", () => {
        const catalog = JSON.parse(CATALOG)
        catalog.products[0].offers[0].links.find(
            (link: { url: string; status: string }) =>
                link.url === "https://go.hotmart.com/B12345678A"
        ).status = "inactive"
        expect(
            resolveHotmartOffer(
                "https://producer.example/course/sales",
                JSON.stringify(catalog)
            )
        ).toMatchObject({ status: "inactive", offerId: "offer-basic" })
    })

    it("rejects duplicate issued Hotlink destinations for a source mapping", () => {
        const catalog = JSON.parse(CATALOG)
        catalog.products[0].offers[0].links.push({
            url: "https://go.hotmart.com/B12345678A",
            aliases: [],
            kind: "standard",
            status: "active",
            ownerVerified: true,
        })
        expect(() => loadHotmartOfferCatalog(JSON.stringify(catalog))).toThrow(
            expect.objectContaining({ code: "invalid_config" })
        )
    })

    it("blocks an offer with multiple active links when no exact link or alias is selected", () => {
        expect(
            resolveHotmartOffer(
                "https://hotmart.com/products/example-course?off=abc123",
                createTwoDestinationCatalog()
            )
        ).toEqual({ status: "ambiguous", productSlug: "example-course" })
    })

    it("maps an explicitly authorized dynamic destination to its issued Hotlink", () => {
        expect(
            lookupHotmartRuntimeAffiliateLink(
                "https://producer.example/course/premium?price=199",
                CATALOG,
                MAP
            )
        ).toEqual({
            affiliateUrl: "https://go.hotmart.com/P23456789B",
            productSlug: "example-course",
            source: "operator_allowlist",
        })
    })

    it("matches a separately authorized exact dynamic destination alias", () => {
        expect(
            lookupHotmartRuntimeAffiliateLink(
                "https://producer.example/course/premium?price=199&campaign=approved",
                CATALOG,
                MAP
            ).affiliateUrl
        ).toBe("https://go.hotmart.com/P23456789B")
    })

    it("keeps multiple offers distinct and refuses a product-only ambiguous request", () => {
        expect(
            resolveHotmartOffer(
                "https://hotmart.com/products/example-course",
                CATALOG
            )
        ).toEqual({ status: "ambiguous", productSlug: "example-course" })
        expect(
            resolveHotmartOffer(
                "https://hotmart.com/products/example-course?off=premium",
                CATALOG
            )
        ).toMatchObject({
            offerId: "offer-premium",
            linkKind: "standard",
        })
    })

    it.each([
        ["pending affiliation", "pending", "pending"],
        ["missing offer", "approved", "pending"],
        ["not affiliated", "not_affiliated", "enrollment_required"],
    ])(
        "retains %s as an operator state",
        (_label, affiliationStatus, expected) => {
            const input = JSON.parse(CATALOG)
            input.products[0].affiliationStatus = affiliationStatus
            const result = resolveHotmartOffer(
                "https://hotmart.com/products/example-course?off=absent",
                JSON.stringify(input)
            )
            expect(result.status).toBe(expected)
        }
    )

    it("returns inactive for an inactive offer", () => {
        const input = JSON.parse(CATALOG)
        input.products[0].offers[0].status = "inactive"
        expect(
            resolveHotmartOffer(
                "https://hotmart.com/products/example-course?off=abc123",
                JSON.stringify(input)
            )
        ).toMatchObject({ status: "inactive", offerId: "offer-basic" })
    })

    it.each([
        ["unverified link", { ownerVerified: false }],
        ["unapproved dynamic destination", { kind: "dynamic_destination" }],
        ["unapproved producer alternative", { kind: "producer_alternative" }],
        ["invalid Hotlink path", { url: "https://go.hotmart.com/checkout" }],
        ["unallowlisted external link", { url: "https://evil.example/link" }],
        ["ambiguous aliases", { aliases: ["abc123"] }],
    ])("rejects catalog configuration with %s", (_label, patch) => {
        const input = JSON.parse(CATALOG)
        Object.assign(input.products[0].offers[0].links[0], patch)
        expect(() => loadHotmartOfferCatalog(JSON.stringify(input))).toThrow(
            expect.objectContaining({ code: "invalid_config" })
        )
    })

    it("rejects unverified product aliases", () => {
        const input = JSON.parse(CATALOG)
        input.products[0].aliases[0].ownerVerified = false
        expect(() => loadHotmartOfferCatalog(JSON.stringify(input))).toThrow(
            expect.objectContaining({ code: "invalid_config" })
        )
    })

    it("rejects unverified offer aliases", () => {
        const input = JSON.parse(CATALOG)
        input.products[0].offers[0].aliases[0].ownerVerified = false
        expect(() => loadHotmartOfferCatalog(JSON.stringify(input))).toThrow(
            expect.objectContaining({ code: "invalid_config" })
        )
    })

    it("rejects HTTP product aliases", () => {
        const input = JSON.parse(CATALOG)
        input.products[0].aliases[0].value =
            "http://hotmart.com/products/example-course"
        expect(() => loadHotmartOfferCatalog(JSON.stringify(input))).toThrow(
            expect.objectContaining({ code: "invalid_config" })
        )
    })

    it.each([
        "http://hotmart.com/products/example-course?off=abc123",
        "https://user:pass@hotmart.com/products/example-course?off=abc123",
    ])("rejects unsafe input URL %s", url => {
        expect(() => resolveHotmartOffer(url, CATALOG)).toThrow(
            HotmartLookupError
        )
    })

    it("returns a queueable no-match for a safe external host that is not allowlisted", () => {
        expect(
            resolveHotmartOffer(
                "https://producer.example.evil.example/course/sales",
                CATALOG
            )
        ).toEqual({ status: "no_match", productSlug: "" })
    })
})
