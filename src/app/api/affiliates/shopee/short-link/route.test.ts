import { beforeEach, describe, expect, it, vi } from "vitest"

const rateLimitByKey = vi.fn(async (..._args: unknown[]) => ({ success: true }))
const basicFirewall = vi.fn((..._args: unknown[]) => ({ ok: true }))
const generateShopeeShortLink = vi.fn(async (..._args: unknown[]) => ({
    ok: true as boolean,
    shortLink: "https://s.shopee.com.br/abc12",
}))

vi.mock("@/lib/firewall", () => ({
    basicFirewall: (...args: unknown[]) => basicFirewall(...args),
    getClientIp: () => "127.0.0.1",
}))
vi.mock("@/lib/rate-limit", () => ({
    buildClientKey: () => "test-key",
    rateLimitByKey: (...args: unknown[]) => rateLimitByKey(...args),
}))
vi.mock("@/lib/shopee-affiliate", () => ({
    generateShopeeShortLink: (...args: unknown[]) =>
        generateShopeeShortLink(...args),
}))

function request(
    raw: string,
    options: {
        contentType?: string | null
        method?: string
        contentLength?: string
    } = {}
) {
    const body = options.method === "GET" ? undefined : raw
    return new Request("http://localhost/api/affiliates/shopee/short-link", {
        method: options.method ?? "POST",
        headers: {
            ...(options.contentType === null
                ? {}
                : {
                      "Content-Type": options.contentType ?? "application/json",
                  }),
            "User-Agent": "vitest",
            ...(options.contentLength
                ? { "Content-Length": options.contentLength }
                : {}),
        },
        body,
    }) as never
}

const valid = JSON.stringify({ originUrl: "https://shopee.com.br/p/123" })

describe("POST /api/affiliates/shopee/short-link", () => {
    beforeEach(() => {
        rateLimitByKey.mockReset().mockResolvedValue({ success: true })
        basicFirewall.mockReset().mockReturnValue({ ok: true })
        generateShopeeShortLink.mockReset().mockResolvedValue({
            ok: true,
            shortLink: "https://s.shopee.com.br/abc12",
        })
    })

    it("returns a generated official short link", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        const response = await POST(request(valid))
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
            success: true,
            shortLink: "https://s.shopee.com.br/abc12",
        })
    })

    it("rejects wrong/missing content type, malformed JSON, empty/null/array bodies", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        for (const contentType of [
            "text/plain",
            "application/jsonp",
            "multipart/form-data; boundary=x",
            null,
        ]) {
            expect((await POST(request(valid, { contentType }))).status).toBe(
                415
            )
        }
        expect(
            (
                await POST(
                    request(valid, {
                        contentType: "application/json; charset=utf-8",
                    })
                )
            ).status
        ).toBe(200)
        expect((await POST(request("{bad"))).status).toBe(400)
        for (const raw of ["{}", "null", "[]"]) {
            expect((await POST(request(raw))).status).toBe(400)
        }
        // Web Request text decoding strips a leading UTF-8 BOM before route code sees it.
    })

    it("rejects type, value, extra-field, and pollution payloads before upstream", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        const values: unknown[] = [
            null,
            5,
            true,
            [],
            {},
            "",
            " ",
            "x".repeat(2049),
        ]
        for (const value of values) {
            expect(
                (await POST(request(JSON.stringify({ originUrl: value }))))
                    .status
            ).toBe(400)
        }
        expect(
            (
                await POST(
                    request(
                        JSON.stringify({
                            originUrl: "https://shopee.com.br/",
                            role: "admin",
                        })
                    )
                )
            ).status
        ).toBe(400)
        expect(
            (
                await POST(
                    request(
                        '{"originUrl":"https://shopee.com.br/","__proto__":{"admin":true}}'
                    )
                )
            ).status
        ).toBe(400)
        expect(generateShopeeShortLink).not.toHaveBeenCalled()
    })

    it("rejects duplicate keys including escaped-equivalent names", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        for (const raw of [
            '{"originUrl":"https://shopee.com.br/a","originUrl":"https://shopee.com.br/b"}',
            '{"originUrl":"https://shopee.com.br/a","\\u006friginUrl":"https://shopee.com.br/b"}',
        ]) {
            expect((await POST(request(raw))).status).toBe(400)
        }
        expect(generateShopeeShortLink).not.toHaveBeenCalled()
    })

    it("rejects deeply nested structures and byte-oversized UTF-8 bodies", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        const nested = `${"[".repeat(150)}null${"]".repeat(150)}`
        expect(
            (
                await POST(
                    request(
                        `{"originUrl":"https://shopee.com.br","x":${nested}}`
                    )
                )
            ).status
        ).toBe(400)
        const multibyte = JSON.stringify({
            originUrl: `https://shopee.com.br/${"界".repeat(2800)}`,
        })
        expect((await POST(request(multibyte))).status).toBe(413)
        expect(
            (await POST(request(valid, { contentLength: "1048577" }))).status
        ).toBe(413)
    })

    it("rejects unsafe schemes, host, port, credentials, and control characters", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        for (const originUrl of [
            "http://shopee.com.br/p/1",
            "https://evil.example/p/1",
            "https://user@shopee.com.br/p/1",
            "https://shopee.com.br:444/p/1",
            "https://shopee.com.br/\u202Eabc",
        ]) {
            expect(
                (await POST(request(JSON.stringify({ originUrl })))).status
            ).toBe(400)
        }
    })

    it("enforces application firewall, rate limit, and body size", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        basicFirewall.mockReturnValueOnce({ ok: false })
        expect((await POST(request(valid))).status).toBe(403)
        rateLimitByKey.mockResolvedValueOnce({ success: false })
        expect((await POST(request(valid))).status).toBe(429)
        expect(
            (await POST(request(valid, { contentLength: "9000" }))).status
        ).toBe(413)
    })

    it("maps missing credentials and Shopee failures without exposing secrets", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        generateShopeeShortLink.mockResolvedValueOnce({
            ok: false,
            reason: "unavailable",
        } as never)
        expect((await POST(request(valid))).status).toBe(200)
        generateShopeeShortLink.mockResolvedValueOnce({
            ok: false,
            reason: "rate_limited",
        } as never)
        expect((await POST(request(valid))).status).toBe(429)
        generateShopeeShortLink.mockResolvedValueOnce({
            ok: false,
            reason: "upstream",
        } as never)
        const response = await POST(request(valid))
        expect(response.status).toBe(502)
        expect(JSON.stringify(await response.json())).not.toContain("secret")
    })

    it("uses only an exact owner-issued server map when the API is unavailable", async () => {
        const { POST } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        const previousMap = process.env.SHOPEE_AFFILIATE_LINK_MAP
        process.env.SHOPEE_AFFILIATE_LINK_MAP = JSON.stringify({
            "https://shopee.com.br/p/123":
                "https://s.shopee.com.br/owner-issued",
        })
        generateShopeeShortLink.mockResolvedValueOnce({
            ok: false,
            reason: "unavailable",
        } as never)
        const response = await POST(request(valid))
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
            success: true,
            available: false,
            shortLink: "https://s.shopee.com.br/owner-issued",
            source: "owner_map",
        })
        if (previousMap === undefined) {
            delete process.env.SHOPEE_AFFILIATE_LINK_MAP
        } else {
            process.env.SHOPEE_AFFILIATE_LINK_MAP = previousMap
        }
    })

    it("rejects non-POST methods", async () => {
        const { GET } =
            await import("@/app/api/affiliates/shopee/short-link/route")
        expect((await GET()).status).toBe(405)
    })
})
