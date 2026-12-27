import { beforeEach, describe, expect, it, vi } from "vitest"

const { configMock, generateMock, rateLimitMock } = vi.hoisted(() => ({
    configMock: vi.fn(),
    generateMock: vi.fn(),
    rateLimitMock: vi.fn(),
}))
vi.mock("@/lib/aliexpress-affiliate", () => ({
    AliExpressAffiliateError: class AliExpressAffiliateError extends Error {},
    getAliExpressAffiliateConfig: configMock,
    generateAliExpressAffiliateLink: generateMock,
    validateAliExpressProductUrl: vi.fn(),
}))
vi.mock("@/lib/rate-limit", () => ({
    buildClientKey: vi.fn(() => "key"),
    rateLimitByKey: rateLimitMock,
}))
vi.mock("@/lib/firewall", () => ({ getClientIp: vi.fn(() => "127.0.0.1") }))

import { POST } from "./route"

function request(body: string, headers: Record<string, string> = {}) {
    return new Request("https://example.test/api/affiliates/aliexpress", {
        method: "POST",
        headers: {
            host: "example.test",
            origin: "https://example.test",
            "content-type": "application/json",
            ...headers,
        },
        body,
    }) as never
}

describe("POST /api/affiliates/aliexpress", () => {
    beforeEach(() => {
        configMock.mockReturnValue({
            appKey: "key",
            appSecret: "secret",
            trackingId: "owner",
        })
        generateMock.mockResolvedValue("https://s.click.aliexpress.com/e/owner")
        rateLimitMock.mockResolvedValue({ success: true })
    })

    it("returns a verified affiliate link", async () => {
        const result = await POST(
            request(
                JSON.stringify({ url: "https://www.aliexpress.com/item/1" })
            )
        )
        expect(result.status).toBe(200)
        expect(await result.json()).toMatchObject({
            success: true,
            affiliateUrl: "https://s.click.aliexpress.com/e/owner",
        })
    })

    it("is unavailable without owner configuration", async () => {
        configMock.mockReturnValue(null)
        const result = await POST(
            request(
                JSON.stringify({ url: "https://www.aliexpress.com/item/1" })
            )
        )
        expect(result.status).toBe(503)
    })

    it("rejects cross-origin requests, invalid content types, and extra fields", async () => {
        expect(
            (await POST(request("{}", { origin: "https://evil.example" })))
                .status
        ).toBe(403)
        expect(
            (await POST(request("{}", { "content-type": "text/plain" }))).status
        ).toBe(415)
        expect(
            (
                await POST(
                    request(
                        JSON.stringify({
                            url: "https://www.aliexpress.com/item/1",
                            trackingId: "attacker",
                        })
                    )
                )
            ).status
        ).toBe(400)
    })

    it("rejects malformed origins, oversized bodies, and malformed JSON", async () => {
        expect(
            (await POST(request("{}", { origin: "not-a-url" }))).status
        ).toBe(403)
        expect(
            (await POST(request("{}", { "content-length": "not-a-number" })))
                .status
        ).toBe(413)
        const malformed = request("{bad json")
        expect((await POST(malformed)).status).toBe(400)
    })

    it("applies rate limiting", async () => {
        rateLimitMock.mockResolvedValue({ success: false })
        expect(
            (
                await POST(
                    request(
                        JSON.stringify({
                            url: "https://www.aliexpress.com/item/1",
                        })
                    )
                )
            ).status
        ).toBe(429)
    })

    it("does not expose unexpected exception messages", async () => {
        generateMock.mockRejectedValue(new Error("secret leaked"))
        const result = await POST(
            request(
                JSON.stringify({ url: "https://www.aliexpress.com/item/1" })
            )
        )
        expect(result.status).toBe(502)
        expect(await result.text()).not.toContain("secret leaked")
    })
})
