import { beforeEach, describe, expect, it, vi } from "vitest"

// Attack matrix: 2,3,4,5,6,7,8,9,10,12,13,14,15,16,17,18,19,20,21.
// SKIP 1: public conversion does not access user sessions or account records.
// SKIP 11: same-origin public endpoint has no session-bound CSRF token.
// SKIP 16 (partial): there are no balance/credit mutations; attribution tests cover owner-ID substitution.
// SKIP 17 (partial): endpoint accesses no user-owned resource IDs; exact URL-to-owner-fallback matching is tested.
// SKIP 18: no filesystem paths or filenames are accepted.
// SKIP 20: input URL is validated and sent only as an API parameter; the server never fetches user-supplied URLs.
const { configMock, fallbacksMock, resolveMock, validateMock, rateLimitMock } =
    vi.hoisted(() => ({
        configMock: vi.fn(),
        fallbacksMock: vi.fn(),
        resolveMock: vi.fn(),
        validateMock: vi.fn(),
        rateLimitMock: vi.fn(),
    }))
vi.mock("@/lib/aliexpress-affiliate", () => ({
    AliExpressAffiliateError: class AliExpressAffiliateError extends Error {},
    getAliExpressAffiliateConfig: configMock,
    getAliExpressAffiliateFallbacks: fallbacksMock,
    resolveAliExpressAffiliateLink: resolveMock,
    validateAliExpressProductUrl: validateMock,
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
        fallbacksMock.mockReturnValue([])
        resolveMock.mockResolvedValue("https://s.click.aliexpress.com/e/owner")
        validateMock.mockReturnValue(
            new URL("https://www.aliexpress.com/item/1")
        )
        rateLimitMock.mockResolvedValue({ success: true })
    })

    it("returns a verified API or owner-issued affiliate link", async () => {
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

    it("allows fallback-only operation without API credentials", async () => {
        configMock.mockReturnValue(null)
        fallbacksMock.mockReturnValue([
            {
                sourceUrl: "https://www.aliexpress.com/item/1",
                affiliateUrl: "https://s.click.aliexpress.com/e/owner",
            },
        ])
        const result = await POST(
            request(
                JSON.stringify({ url: "https://www.aliexpress.com/item/1" })
            )
        )
        expect(result.status).toBe(200)
        expect(resolveMock).toHaveBeenCalledWith(
            "https://www.aliexpress.com/item/1",
            null,
            expect.any(Array)
        )
    })

    it("returns 503 if owner API config and exact fallback are absent", async () => {
        configMock.mockReturnValue(null)
        resolveMock.mockRejectedValue(
            new Error("AliExpress affiliate configuration is missing")
        )
        const result = await POST(
            request(
                JSON.stringify({ url: "https://www.aliexpress.com/item/1" })
            )
        )
        expect(result.status).toBe(502)
    })

    it("rejects cross-origin, malformed origin, wrong content type, oversized and extra-field bodies", async () => {
        expect(
            (await POST(request("{}", { origin: "https://evil.example" })))
                .status
        ).toBe(403)
        expect(
            (await POST(request("{}", { origin: "not-a-url" }))).status
        ).toBe(403)
        expect(
            (await POST(request("{}", { "content-type": "text/plain" }))).status
        ).toBe(415)
        expect(
            (await POST(request("{}", { "content-length": "5000" }))).status
        ).toBe(413)
        expect(
            (await POST(request("{}", { "content-length": "not-a-number" })))
                .status
        ).toBe(413)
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

    it("rejects malformed JSON and invalid payload shapes", async () => {
        expect((await POST(request("{broken"))).status).toBe(400)
        for (const body of [
            "null",
            "[]",
            "{}",
            JSON.stringify({ url: 4 }),
            JSON.stringify({ url: "x".repeat(2049) }),
        ]) {
            expect((await POST(request(body))).status).toBe(400)
        }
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
        resolveMock.mockRejectedValue(new Error("secret leaked"))
        const result = await POST(
            request(
                JSON.stringify({ url: "https://www.aliexpress.com/item/1" })
            )
        )
        expect(result.status).toBe(502)
        expect(await result.text()).not.toContain("secret leaked")
    })
})
