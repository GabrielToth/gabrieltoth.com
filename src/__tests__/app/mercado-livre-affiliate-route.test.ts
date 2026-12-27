import { describe, expect, it, vi } from "vitest"

const fakeRateLimit = vi.hoisted(() =>
    vi.fn(async () => ({ success: true, limit: 20, remaining: 19, reset: 0 }))
)

vi.mock("@/lib/rate-limit", () => ({
    buildClientKey: vi.fn(() => "fake-client-key"),
    rateLimitByKey: fakeRateLimit,
}))

vi.mock("@/lib/firewall", () => ({
    getClientIp: vi.fn(() => "192.0.2.1"),
}))

const fakeProduct = "https://www.mercadolivre.com.br/item-fake-123"
const fakeAffiliate =
    "https://www.mercadolivre.com.br/item-fake-123?affiliate=fake-owner-link"

function request(body: string, contentType = "application/json") {
    return new Request("http://localhost/api/affiliates/mercado-livre", {
        method: "POST",
        headers: {
            "content-type": contentType,
            "user-agent": "fake-test-agent",
        },
        body,
    }) as never
}

// Attack matrix: 2,3,4,5,6,7,8,9,10,13,14,15,16,18,19,20,21
// SKIP: 1 (public lookup), 11 (no session/state change), 12 (read-only),
//       17 (no user-owned resource identifier).
describe("POST /api/affiliates/mercado-livre", () => {
    it("returns unavailable by default without a real owner mapping", async () => {
        const original = process.env.MERCADO_LIVRE_AFFILIATE_MAP
        delete process.env.MERCADO_LIVRE_AFFILIATE_MAP
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        const response = await POST(
            request(JSON.stringify({ url: fakeProduct }))
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            available: false,
            code: "unavailable",
        })
        if (original === undefined) {
            delete process.env.MERCADO_LIVRE_AFFILIATE_MAP
        } else {
            process.env.MERCADO_LIVRE_AFFILIATE_MAP = original
        }
    })

    it("returns only the exact owner-configured affiliate URL", async () => {
        const original = process.env.MERCADO_LIVRE_AFFILIATE_MAP
        process.env.MERCADO_LIVRE_AFFILIATE_MAP = JSON.stringify({
            [fakeProduct]: fakeAffiliate,
        })
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        const response = await POST(
            request(JSON.stringify({ url: fakeProduct }))
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            available: true,
            affiliateUrl: fakeAffiliate,
        })
        if (original === undefined) {
            delete process.env.MERCADO_LIVRE_AFFILIATE_MAP
        } else {
            process.env.MERCADO_LIVRE_AFFILIATE_MAP = original
        }
    })

    it.each([
        ["missing field", "{}"],
        ["extra field", JSON.stringify({ url: fakeProduct, role: "admin" })],
        ["array body", "[]"],
        ["null body", "null"],
        ["string body", JSON.stringify("url")],
        ["number URL", JSON.stringify({ url: 42 })],
        ["null URL", JSON.stringify({ url: null })],
        ["array URL", JSON.stringify({ url: [fakeProduct] })],
        ["object URL", JSON.stringify({ url: { href: fakeProduct } })],
        ["empty URL", JSON.stringify({ url: "" })],
        ["whitespace URL", JSON.stringify({ url: "   " })],
        ["injection URL", JSON.stringify({ url: "javascript:alert(1)" })],
        [
            "unsupported host",
            JSON.stringify({ url: "https://evil.example/fake" }),
        ],
        [
            "prototype-like field",
            '{"url":"' + fakeProduct + '","__proto__":{}}',
        ],
        [
            "mass assignment",
            JSON.stringify({ url: fakeProduct, isAdmin: true }),
        ],
        ["HTML string", JSON.stringify({ url: "<script>fake</script>" })],
        ["unicode RTL", JSON.stringify({ url: "\u202e" + fakeProduct })],
        ["null byte", JSON.stringify({ url: fakeProduct + "\u0000" })],
        [
            "oversized URL",
            JSON.stringify({
                url: "https://www.mercadolivre.com.br/" + "x".repeat(2100),
            }),
        ],
    ])("rejects %s", async (_case, body) => {
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        const response = await POST(request(body))
        expect(response.status).toBeGreaterThanOrEqual(400)
        expect((await response.json()).affiliateUrl).toBeUndefined()
    })

    it("does not treat SQL-like path text as a configured affiliate link", async () => {
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        const response = await POST(
            request(
                JSON.stringify({
                    url: "https://www.mercadolivre.com.br/' OR 1=1--",
                })
            )
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            available: false,
            code: "unavailable",
        })
    })

    it("rejects malformed JSON", async () => {
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        expect((await POST(request("{"))).status).toBe(400)
    })

    it("rejects non-JSON and missing content type", async () => {
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        expect(
            (
                await POST(
                    request(JSON.stringify({ url: fakeProduct }), "text/plain")
                )
            ).status
        ).toBe(415)
        expect(
            (
                await POST(
                    new Request(
                        "http://localhost/api/affiliates/mercado-livre",
                        {
                            method: "POST",
                            headers: { "user-agent": "fake-test-agent" },
                            body: JSON.stringify({ url: fakeProduct }),
                        }
                    ) as never
                )
            ).status
        ).toBe(415)
    })

    it("rejects oversized request bodies", async () => {
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        const response = await POST(
            request(JSON.stringify({ url: "x".repeat(9000) }))
        )
        expect(response.status).toBe(413)
    })

    it("returns rate limited without leaking a link", async () => {
        fakeRateLimit.mockResolvedValueOnce({
            success: false,
            limit: 20,
            remaining: 0,
            reset: 1,
        })
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        const response = await POST(
            request(JSON.stringify({ url: fakeProduct }))
        )
        expect(response.status).toBe(429)
        expect((await response.json()).affiliateUrl).toBeUndefined()
    })

    it("does not expose cacheable or stack-trace data", async () => {
        const { POST } =
            await import("@/app/api/affiliates/mercado-livre/route")
        const response = await POST(request("{"))
        const body = await response.json()
        expect(response.headers.get("cache-control")).toBe("no-store")
        expect(body.error).toBeUndefined()
        expect(body.stack).toBeUndefined()
        expect(body.details).toBeUndefined()
    })
})
