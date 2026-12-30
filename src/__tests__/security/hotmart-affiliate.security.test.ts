/**
 * POST /api/affiliates/hotmart — attack matrix
 *
 * Applicable: 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 18, 19, 20
 * SKIP: 1 auth bypass — public endpoint; values are already-public Hotlinks
 * SKIP: 11 CSRF — idempotent, no cookie session and no stored state to forge
 * SKIP: 12 race conditions — no stored resource or balance to mutate
 * SKIP: 16 business logic — no credits, grants, or replayed purchases
 * SKIP: 17 IDOR — no per-user resource id; one operator allowlist
 * SKIP: 21 timing side-channel — exact map read, no secret comparison
 */

import { POST } from "@/app/api/affiliates/hotmart/route"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const rateLimit = vi.hoisted(() =>
    vi.fn().mockResolvedValue({
        success: true,
        limit: 5,
        remaining: 4,
        reset: 0,
    })
)

vi.mock("@/lib/rate-limit", () => ({
    rateLimitByKey: rateLimit,
    buildClientKey: vi.fn(
        (params: { ip: string; path: string }) => `${params.ip}:${params.path}`
    ),
}))

const PRODUCT = "https://hotmart.com/pt-br/products/example-course?off=abc123"
const ALLOWLIST = JSON.stringify({
    "slug:example-course": "https://go.hotmart.com/B12345678A",
})
const CATALOG = JSON.stringify({
    version: 1,
    externalHosts: [],
    products: [
        {
            productId: "product-1",
            slug: "example-course",
            aliases: [
                { value: "slug:example-course", ownerVerified: true },
                {
                    value: "https://hotmart.com/products/example-course",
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
                            url: "https://go.hotmart.com/B23456789B",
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

function call(
    body: unknown,
    init?: {
        method?: string
        headers?: Record<string, string>
        raw?: string
    }
) {
    const headers = {
        "content-type": "application/json",
        "user-agent": "vitest",
        origin: "https://www.gabrieltoth.com",
        ...(init?.headers ?? {}),
    }
    const request = new NextRequest("http://localhost/api/affiliates/hotmart", {
        method: init?.method ?? "POST",
        headers,
        body:
            init?.raw ??
            (body === undefined ? undefined : JSON.stringify(body)),
    })
    return POST(request)
}

describe("POST /api/affiliates/hotmart", () => {
    beforeEach(() => {
        process.env.HOTMART_AFFILIATE_LINKS = ALLOWLIST
        delete process.env.HOTMART_AFFILIATE_CATALOG
        rateLimit.mockResolvedValue({
            success: true,
            limit: 5,
            remaining: 4,
            reset: 0,
        })
    })

    it("returns the stored Hotlink and does not fetch the product", async () => {
        const fetchSpy = vi.spyOn(globalThis, "fetch")
        const response = await call({ url: PRODUCT })
        const body = await response.json()

        expect(response.status).toBe(200)
        expect(body.data.affiliateUrl).toBe("https://go.hotmart.com/B12345678A")
        expect(body.data.source).toBe("operator_allowlist")
        expect(body.data.affiliateUrl).not.toContain("owner")
        expect(fetchSpy).not.toHaveBeenCalled()
        fetchSpy.mockRestore()
    })

    it("serves an exact catalog offer while retaining the successful envelope", async () => {
        process.env.HOTMART_AFFILIATE_CATALOG = CATALOG
        const response = await call({ url: PRODUCT })
        const body = await response.json()

        expect(response.status).toBe(200)
        expect(body).toMatchObject({
            success: true,
            data: {
                affiliateUrl: "https://go.hotmart.com/B23456789B",
                productSlug: "example-course",
                source: "operator_allowlist",
            },
        })
    })

    it("maps an exact external sales page to its same-offer issued Hotlink", async () => {
        const catalog = JSON.parse(CATALOG)
        catalog.externalHosts = ["producer.example"]
        catalog.products[0].offers[0].links = [
            {
                url: "https://producer.example/course/sales",
                aliases: [],
                kind: "sales_page",
                status: "active",
                ownerVerified: true,
                issuedHotlinkUrl: "https://go.hotmart.com/B12345678A",
            },
            {
                url: "https://go.hotmart.com/B12345678A",
                aliases: [],
                kind: "standard",
                status: "active",
                ownerVerified: true,
            },
        ]
        process.env.HOTMART_AFFILIATE_CATALOG = JSON.stringify(catalog)
        const fetchSpy = vi.spyOn(globalThis, "fetch")

        const response = await call({
            url: "https://producer.example/course/sales",
        })

        expect(response.status).toBe(200)
        expect((await response.json()).data.affiliateUrl).toBe(
            "https://go.hotmart.com/B12345678A"
        )
        expect(fetchSpy).not.toHaveBeenCalled()
        fetchSpy.mockRestore()
    })

    it.each([
        ["sales_page", "https://producer.example/course/sales"],
        ["marketplace", "https://producer.example/course/marketplace"],
        ["checkout", "https://producer.example/course/checkout"],
    ])(
        "does not return a raw %s link without an issued Hotlink mapping",
        async (_kind, url) => {
            const catalog = JSON.parse(CATALOG)
            catalog.externalHosts = ["producer.example"]
            catalog.products[0].offers[0].links = [
                {
                    url,
                    aliases: [],
                    kind: _kind,
                    status: "active",
                    ownerVerified: true,
                },
            ]
            process.env.HOTMART_AFFILIATE_CATALOG = JSON.stringify(catalog)

            const response = await call({ url })

            expect(response.status).toBe(404)
            expect((await response.json()).code).toBe("not_found")
        }
    )

    it("rejects a mapped Hotlink that belongs to no link in the exact offer", async () => {
        const catalog = JSON.parse(CATALOG)
        catalog.products[0].offers[0].links[0].issuedHotlinkUrl =
            "https://go.hotmart.com/B12345678A"
        process.env.HOTMART_AFFILIATE_CATALOG = JSON.stringify(catalog)

        const response = await call({ url: PRODUCT })

        expect(response.status).toBe(503)
        expect((await response.json()).code).toBe("invalid_config")
    })

    it("returns 404 for an exact approved source with no issued Hotlink", async () => {
        const catalog = JSON.parse(CATALOG)
        catalog.externalHosts = ["producer.example"]
        catalog.products[0].offers[0].links = [
            {
                url: "https://producer.example/course/sales",
                aliases: [],
                kind: "sales_page",
                status: "active",
                ownerVerified: true,
            },
        ]
        process.env.HOTMART_AFFILIATE_CATALOG = JSON.stringify(catalog)

        const response = await call({
            url: "https://producer.example/course/sales",
        })

        expect(response.status).toBe(404)
        expect((await response.json()).code).toBe("not_found")
    })

    it("returns 409 when the mapped same-offer Hotlink is inactive", async () => {
        const catalog = JSON.parse(CATALOG)
        catalog.products[0].offers[0].links.find(
            (link: { url: string; status: string }) =>
                link.url === "https://go.hotmart.com/B23456789B"
        ).status = "inactive"
        process.env.HOTMART_AFFILIATE_CATALOG = JSON.stringify(catalog)

        const response = await call({
            url: "https://hotmart.com/products/example-course?off=abc123",
        })

        expect(response.status).toBe(409)
        expect((await response.json()).code).toBe("inactive_offer")
    })

    it("rejects a forged go.hotmart.com host", async () => {
        const catalog = JSON.parse(CATALOG)
        catalog.products[0].offers[0].links[0].url =
            "https://go.hotmart.com.evil.example/ISSUED"
        process.env.HOTMART_AFFILIATE_CATALOG = JSON.stringify(catalog)

        const response = await call({ url: PRODUCT })

        expect(response.status).toBe(503)
        expect((await response.json()).code).toBe("invalid_config")
    })

    it("blocks ambiguous catalog destinations through the public route", async () => {
        const catalog = JSON.parse(CATALOG)
        catalog.externalHosts = ["producer.example"]
        catalog.products[0].offers[0].links.push({
            url: "https://go.hotmart.com/A23456789B",
            aliases: [],
            kind: "producer_alternative",
            status: "active",
            ownerVerified: true,
            producerAlternativeAuthorized: true,
        })
        process.env.HOTMART_AFFILIATE_CATALOG = JSON.stringify(catalog)

        const response = await call({ url: PRODUCT })

        expect(response.status).toBe(409)
        expect((await response.json()).code).toBe("ambiguous_offer")
    })

    it("does not resolve an unlisted external destination", async () => {
        process.env.HOTMART_AFFILIATE_CATALOG = CATALOG
        const fetchSpy = vi.spyOn(globalThis, "fetch")

        const response = await call({
            url: "https://unlisted.example/course/long-destination",
        })

        expect(response.status).toBe(404)
        expect((await response.json()).code).toBe("not_found")
        expect(fetchSpy).not.toHaveBeenCalled()
        fetchSpy.mockRestore()
    })

    it("does not use the legacy default when a catalog variant is unconfigured", async () => {
        process.env.HOTMART_AFFILIATE_CATALOG = CATALOG
        const response = await call({
            url: "https://hotmart.com/products/example-course?off=unknown",
        })

        expect(response.status).toBe(404)
        expect((await response.json()).code).toBe("not_found")
    })

    it("returns a blocked response for a product without approved affiliation", async () => {
        process.env.HOTMART_AFFILIATE_CATALOG = CATALOG.replace(
            '"affiliationStatus":"approved"',
            '"affiliationStatus":"not_affiliated"'
        )
        const response = await call({ url: PRODUCT })

        expect(response.status).toBe(409)
        expect((await response.json()).code).toBe("enrollment_required")
    })

    it("fails closed when no allowlist is configured", async () => {
        delete process.env.HOTMART_AFFILIATE_LINKS
        const response = await call({ url: PRODUCT })
        expect(response.status).toBe(503)
        const body = await response.json()
        expect(body.code).toBe("not_configured")
        expect(body.error).not.toContain("/src/")
        expect(JSON.stringify(body)).not.toContain("stack")
    })

    it("fails closed when the allowlist is invalid", async () => {
        process.env.HOTMART_AFFILIATE_LINKS = "{not-json"
        const response = await call({ url: PRODUCT })
        expect(response.status).toBe(503)
        expect((await response.json()).code).toBe("invalid_config")
    })

    it.each([
        "https://hotmart.com/products/other-course?src=issued",
        "https://hotmart.com/marketplace/other-course",
        "https://pay.hotmart.com/checkout/other-course",
    ])("does not return a raw legacy destination as success: %s", async url => {
        process.env.HOTMART_AFFILIATE_LINKS = JSON.stringify({
            "slug:example-course": url,
        })
        const fetchSpy = vi.spyOn(globalThis, "fetch")

        const response = await call({ url: PRODUCT })
        const body = await response.json()

        expect(response.status).toBe(503)
        expect(body).toMatchObject({ success: false, code: "invalid_config" })
        expect(body.data?.affiliateUrl).toBeUndefined()
        expect(fetchSpy).not.toHaveBeenCalled()
        fetchSpy.mockRestore()
    })

    it("returns 404 when the product is not in the allowlist", async () => {
        const response = await call({
            url: "https://hotmart.com/products/unknown-course",
        })
        expect(response.status).toBe(404)
        expect((await response.json()).code).toBe("not_found")
    })

    // 2 — Next.js only exports POST. A direct call still only reads the body.
    it("does not invent a link when the method label differs", async () => {
        const response = await call({ url: PRODUCT }, { method: "PUT" })
        expect(response.status).toBe(200)
        expect((await response.json()).data.affiliateUrl).toBe(
            "https://go.hotmart.com/B12345678A"
        )
    })

    // 3 — type attacks
    it.each([1, true, null, ["https://hotmart.com"], { href: PRODUCT }])(
        "rejects non-string url %j",
        async url => {
            const response = await call({ url })
            expect(response.status).toBe(400)
            expect((await response.json()).code).toBe("url_type")
        }
    )

    // 4 — value attacks
    it.each(["", "   ", "not-a-url", "0", "-1"])(
        "rejects empty or non-url value %j",
        async url => {
            const response = await call({ url })
            expect(response.status).toBe(400)
            expect((await response.json()).field).toBe("url")
        }
    )

    // 5 — structure attacks
    it("rejects an empty object", async () => {
        expect((await call({})).status).toBe(400)
    })

    it("rejects an array body", async () => {
        const response = await call([PRODUCT])
        expect(response.status).toBe(400)
        expect((await response.json()).code).toBe("invalid_body")
    })

    it("rejects a null body", async () => {
        expect((await call(null)).status).toBe(400)
    })

    it("rejects invalid JSON", async () => {
        const response = await call(undefined, { raw: "{not json" })
        expect(response.status).toBe(400)
        expect((await response.json()).code).toBe("invalid_json")
    })

    // 6 — prototype pollution
    it("does not treat __proto__ as an allowed field", async () => {
        const response = await call(undefined, {
            raw: '{"url":"https://hotmart.com/products/example-course","__proto__":{"admin":true}}',
        })
        expect(response.status).toBe(400)
        const body = await response.json()
        expect(body.code).toBe("unexpected_field")
        expect(body.error).toContain("__proto__")
    })

    // 7 — injection is not fetched and cannot replace the stored Hotlink
    it.each([
        "https://hotmart.com/products/curso' OR 1=1--",
        "https://hotmart.com/products/<script>alert(1)</script>",
        "https://hotmart.com/products/curso;id",
        "https://hotmart.com/products/example-course?off[$ne]=1",
    ])("does not fetch injection payload %s", async url => {
        const fetchSpy = vi.spyOn(globalThis, "fetch")
        const response = await call({ url })
        expect(fetchSpy).not.toHaveBeenCalled()
        if (response.status === 200) {
            expect((await response.json()).data.affiliateUrl).toBe(
                "https://go.hotmart.com/B12345678A"
            )
        } else {
            expect(response.status).toBe(400)
        }
        fetchSpy.mockRestore()
    })

    // 8 — unicode / control characters
    it("rejects a null byte in the url", async () => {
        const response = await call({
            url: "https://hotmart.com/products/example-course\u0000",
        })
        expect(response.status).toBe(400)
    })

    it("rejects an emoji slug", async () => {
        const response = await call({
            url: "https://hotmart.com/products/curso-😀",
        })
        expect(response.status).toBe(400)
    })

    // 9 — size
    it("rejects a url longer than 2048 characters", async () => {
        const response = await call({
            url: `https://hotmart.com/products/${"a".repeat(2100)}`,
        })
        expect(response.status).toBe(400)
    })

    // 10 — rate limit
    it("returns 429 when the shared limiter denies the request", async () => {
        rateLimit.mockResolvedValueOnce({
            success: false,
            limit: 5,
            remaining: 0,
            reset: 1,
        })
        const response = await call({ url: PRODUCT })
        expect(response.status).toBe(429)
        expect((await response.json()).code).toBe("rate_limited")
    })

    // 13 — content type
    it("rejects a missing content type", async () => {
        const response = await call(
            { url: PRODUCT },
            { headers: { "content-type": "" } }
        )
        expect(response.status).toBe(400)
        expect((await response.json()).code).toBe("invalid_content_type")
    })

    it("accepts application/json with a charset", async () => {
        const response = await call(
            { url: PRODUCT },
            { headers: { "content-type": "application/json; charset=utf-8" } }
        )
        expect(response.status).toBe(200)
    })

    // 14 — spoofed forwarding headers do not change the stored link
    it("ignores X-Forwarded-Host", async () => {
        const response = await call(
            { url: PRODUCT },
            { headers: { "x-forwarded-host": "evil.example" } }
        )
        expect((await response.json()).data.affiliateUrl).toBe(
            "https://go.hotmart.com/B12345678A"
        )
    })

    // 15 — generic errors
    it("does not disclose internals for a rejected host", async () => {
        const response = await call({ url: "https://evil.example/phish" })
        const text = JSON.stringify(await response.json())
        expect(response.status).toBe(400)
        expect(text).not.toContain("node_modules")
        expect(text).not.toContain("at ")
    })

    // 18 — path traversal
    it("rejects dot-segment product slugs", async () => {
        const response = await call({
            url: "https://hotmart.com/products/../../etc/passwd",
        })
        expect(response.status).toBe(400)
    })

    // 19 — mass assignment cannot select another hotlink
    it("rejects extra fields", async () => {
        const response = await call({
            url: PRODUCT,
            role: "admin",
            affiliateUrl: "https://evil.example/phish",
        })
        expect(response.status).toBe(400)
        expect((await response.json()).code).toBe("unexpected_field")
    })

    // 20 — SSRF
    it.each([
        "https://127.0.0.1/latest/meta-data",
        "https://169.254.169.254/latest/meta-data",
        "http://localhost:3000/api/auth/me",
        "https://user:pass@hotmart.com/products/example-course",
        "https://hotmart.com.attacker.example/products/example-course",
    ])("does not fetch SSRF candidate %s", async url => {
        const fetchSpy = vi.spyOn(globalThis, "fetch")
        const response = await call({ url })
        expect(response.status).toBe(400)
        expect(fetchSpy).not.toHaveBeenCalled()
        fetchSpy.mockRestore()
    })

    it("returns 403 when the user agent is empty", async () => {
        const response = await call(
            { url: PRODUCT },
            { headers: { "user-agent": " " } }
        )
        expect(response.status).toBe(403)
    })
})
