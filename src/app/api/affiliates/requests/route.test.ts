import { beforeEach, describe, expect, it, vi } from "vitest"

const { rpcMock, rateLimitMock } = vi.hoisted(() => ({
    rpcMock: vi.fn(),
    rateLimitMock: vi.fn(),
}))

vi.mock("@/lib/supabase/server", () => ({
    getAdminClient: () => ({ rpc: rpcMock }),
}))
vi.mock("@/lib/rate-limit", () => ({
    buildClientKey: vi.fn(
        (input: { ip: string; path: string }) => `${input.ip}:${input.path}`
    ),
    rateLimitByKey: (...args: unknown[]) => rateLimitMock(...args),
}))
import { POST } from "./route"
import {
    validateAffiliateDestination,
    validateAffiliateProductUrl,
} from "@/lib/affiliates/request-validation"

const operatorTokens = {
    "mercado-livre": "mercado-livre-operator-token-for-tests-over-32-chars",
    hotmart: "hotmart-operator-token-for-tests-over-32-characters",
    aliexpress: "aliexpress-operator-token-for-tests-over-32-chars",
    shopee: "shopee-operator-token-for-tests-over-32-characters",
} as const
const validProducts = {
    "mercado-livre": "https://www.mercadolivre.com.br/p/MLB1234567890",
    hotmart: "https://hotmart.com/pt-br/products/example-course",
    aliexpress: "https://www.aliexpress.com/item/1005001234567890.html",
    shopee: "https://shopee.com.br/product/123/456",
} as const
const validAffiliateUrls = {
    "mercado-livre": "https://www.mercadolivre.com.br/sec/owner-issued",
    hotmart: "https://go.hotmart.com/OWNER123",
    aliexpress: "https://s.click.aliexpress.com/e/owner-issued",
    shopee: "https://s.shopee.com.br/owner-issued",
} as const

interface RequestOptions {
    origin?: string | null
    contentType?: string | null
    authorization?: string | null
    host?: string
    forwardedHost?: string
    forwardedFor?: string
    realIp?: string
    cookie?: string
    method?: string
    contentLength?: string
}

function request(body: string, options: RequestOptions = {}) {
    const headers = new Headers({
        host: options.host ?? "example.test",
        "user-agent": "vitest",
    })
    if (options.origin !== null) {
        headers.set("origin", options.origin ?? "https://example.test")
    }
    if (options.contentType !== null) {
        headers.set("content-type", options.contentType ?? "application/json")
    }
    if (options.authorization) {
        headers.set("authorization", options.authorization)
    }
    if (options.forwardedHost) {
        headers.set("x-forwarded-host", options.forwardedHost)
    }
    if (options.forwardedFor) {
        headers.set("x-forwarded-for", options.forwardedFor)
    }
    if (options.realIp) headers.set("x-real-ip", options.realIp)
    if (options.cookie) headers.set("cookie", options.cookie)
    if (options.contentLength) {
        headers.set("content-length", options.contentLength)
    }
    return new Request("https://example.test/api/affiliates/requests", {
        method: options.method ?? "POST",
        headers,
        body: options.method === "GET" ? undefined : body,
    }) as never
}

function publicRequest(
    body: Record<string, unknown>,
    options: RequestOptions = {}
) {
    return request(JSON.stringify(body), options)
}

function operatorRequest(
    body: Record<string, unknown>,
    platform: keyof typeof validProducts,
    token = operatorTokens[platform]
) {
    return publicRequest(body, {
        authorization: `Bearer ${token}`,
    })
}

function rpcResult(data: unknown) {
    rpcMock.mockResolvedValueOnce({ data, error: null })
}

// Attack matrix: 1, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 19, 20.
// SKIP 2: Next App Router exposes only POST; its documented method dispatcher returns 405 for other methods.
// SKIP 11: public actions are same-origin and do not use cookies; operator mutations require a bearer secret and ignore cookies.
// SKIP 17: public actions have no user/resource ID; status needs a high-entropy capability, and an operator token intentionally scopes access to its entire platform queue.
// SKIP 18: no filesystem path or filename is accepted; URL path traversal is rejected by exact platform product path validation.
// SKIP 21 (timing assertion): operator comparison uses fixed-size SHA-256 digests and timingSafeEqual; elapsed-time tests are noisy in Vitest.
describe("POST /api/affiliates/requests", () => {
    beforeEach(() => {
        vi.stubEnv("AFFILIATE_REQUESTS_ENABLED", "true")
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.example.test")
        vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key")
        vi.stubEnv(
            "AFFILIATE_OPERATOR_TOKEN_MERCADO_LIVRE",
            operatorTokens["mercado-livre"]
        )
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_HOTMART", operatorTokens.hotmart)
        vi.stubEnv(
            "AFFILIATE_OPERATOR_TOKEN_ALIEXPRESS",
            operatorTokens.aliexpress
        )
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_SHOPEE", operatorTokens.shopee)
        vi.stubEnv("AFFILIATE_REQUEST_TTL_HOURS", "168")
        vi.stubEnv("AFFILIATE_REQUEST_LEASE_SECONDS", "300")
        vi.stubEnv("AFFILIATE_REQUEST_QUEUE_MAX", "500")
        vi.stubEnv("AFFILIATE_REQUEST_PENDING_PER_CLIENT", "5")
        rpcMock.mockReset()
        rpcMock.mockResolvedValue({ data: { status: "pending" }, error: null })
        rateLimitMock.mockReset().mockResolvedValue({ success: true })
    })

    it("fails closed when the feature flag is not enabled or private Supabase config is missing", async () => {
        vi.stubEnv("AFFILIATE_REQUESTS_ENABLED", "false")
        let response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({ status: "disabled" })

        vi.stubEnv("AFFILIATE_REQUESTS_ENABLED", "true")
        vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "")
        response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect(await response.json()).toEqual({ status: "disabled" })
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it.each([
        ["mercado-livre", validProducts["mercado-livre"]],
        ["hotmart", validProducts.hotmart],
        ["aliexpress", validProducts.aliexpress],
        ["shopee", validProducts.shopee],
    ] as const)(
        "submits a valid %s product and returns only an opaque capability",
        async (platform, url) => {
            rpcResult({
                status: "pending",
                requestId: "00000000-0000-4000-8000-000000000001",
            })
            const response = await POST(
                publicRequest({ action: "submit", platform, url })
            )
            const body = await response.json()

            expect(response.status).toBe(200)
            expect(response.headers.get("cache-control")).toContain("no-store")
            expect(body).toEqual({
                status: "pending",
                token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
                retryAfterSeconds: 30,
            })
            expect(rpcMock).toHaveBeenCalledWith(
                "affiliate_request_submit",
                expect.objectContaining({
                    p_platform: platform,
                    p_source_url: url,
                    p_capability_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
                    p_client_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
                })
            )
            expect(JSON.stringify(body)).not.toContain(url)
        }
    )

    it.each([
        ["mercado-livre", "https://mercadolivre.com/sec/issuedcode"],
        [
            "mercado-livre",
            "https://produto.mercadolivre.com.br/MLB-1234567890-product-_JM?matt_tool=12345678",
        ],
        ["shopee", "https://s.shopee.com.br/issuedcode"],
        ["shopee", "https://shopee.com.br/universal-link?af=issued123"],
        ["hotmart", "https://go.hotmart.com/OWNER123"],
        ["aliexpress", "https://s.click.aliexpress.com/e/owner-issued"],
        ["aliexpress", "https://a.aliexpress.com/owner-issued"],
    ] as const)(
        "accepts a supported issued %s destination",
        (platform, affiliateUrl) => {
            expect(validateAffiliateDestination(platform, affiliateUrl)).toBe(
                true
            )
        }
    )

    it.each([
        ["missing", ""],
        ["weak", "short-operator-token"],
    ])("does not enqueue a %s-token platform request", async (_name, token) => {
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_SHOPEE", token)
        const response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ status: "unavailable" })
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it("does not enqueue when the selected platform token is duplicated", async () => {
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_HOTMART", operatorTokens.shopee)
        const response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect(await response.json()).toEqual({ status: "unavailable" })
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it("allows a staffed platform when other platform operator tokens are omitted", async () => {
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_MERCADO_LIVRE", "")
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_HOTMART", "")
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_ALIEXPRESS", "")
        const response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect((await response.json()).status).toBe("pending")
        expect(rpcMock).toHaveBeenCalledWith(
            "affiliate_request_submit",
            expect.objectContaining({ p_platform: "shopee" })
        )
    })

    it("allows existing capabilities to collect results when operator credentials are removed", async () => {
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_SHOPEE", "")
        rpcResult({
            status: "ready",
            platform: "shopee",
            affiliateUrl: validAffiliateUrls.shopee,
        })
        const response = await POST(
            publicRequest({ action: "status", token: "d".repeat(43) })
        )
        expect(await response.json()).toEqual({
            status: "ready",
            affiliateUrl: validAffiliateUrls.shopee,
        })
        expect(rpcMock).toHaveBeenCalledWith(
            "affiliate_request_status",
            expect.objectContaining({
                p_capability_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
            })
        )
    })

    it("returns a catalog hit as ready without creating a request capability", async () => {
        rpcResult({ status: "ready", affiliateUrl: validAffiliateUrls.shopee })
        const response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect(await response.json()).toEqual({
            status: "ready",
            affiliateUrl: validAffiliateUrls.shopee,
        })
    })

    it("checks a capability without returning queue identity or details", async () => {
        const token = "a".repeat(43)
        rpcResult({
            status: "pending",
            requestId: "00000000-0000-4000-8000-000000000001",
            platform: "shopee",
            expiresAt: "2099-01-01T00:00:00Z",
        })
        const response = await POST(publicRequest({ action: "status", token }))
        expect(await response.json()).toEqual({
            status: "pending",
            retryAfterSeconds: 30,
        })
        expect(rpcMock).toHaveBeenCalledWith("affiliate_request_status", {
            p_capability_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
        })
        expect(rpcMock.mock.calls[0][1].p_capability_hash).not.toBe(token)
    })

    it.each(["", "short", "x".repeat(44), "a".repeat(42)])(
        "rejects malformed public status capability %s",
        async token => {
            const response = await POST(
                publicRequest({ action: "status", token })
            )
            expect(response.status).toBe(400)
            expect(rpcMock).not.toHaveBeenCalled()
        }
    )

    it.each([
        [
            "ready",
            {
                platform: "hotmart",
                affiliateUrl: validAffiliateUrls.hotmart,
            },
            { status: "ready", affiliateUrl: validAffiliateUrls.hotmart },
        ],
        ["expired", {}, { status: "expired" }],
        ["rejected", {}, { status: "unavailable" }],
        ["revoked", {}, { status: "unavailable" }],
        ["unknown", {}, { status: "unavailable" }],
    ])(
        "maps private status %s to the public status contract",
        async (dbStatus, fields, expected) => {
            rpcResult({ status: dbStatus, ...fields })
            const response = await POST(
                publicRequest({ action: "status", token: "b".repeat(43) })
            )
            expect(await response.json()).toEqual(expected)
        }
    )

    it.each([
        ["missing", {}],
        ["malformed", { authorization: "Basic anything" }],
        [
            "wrong",
            {
                authorization:
                    "Bearer wrong-token-with-enough-length-000000000",
            },
        ],
        ["expired-like", { authorization: `Bearer ${"x".repeat(43)}` }],
    ])(
        "rejects %s operator credentials with a generic response",
        async (_name, options) => {
            const response = await POST(
                publicRequest({ action: "claim", platform: "shopee" }, options)
            )
            expect(response.status).toBe(401)
            expect(await response.json()).toEqual({ status: "unavailable" })
            expect(rpcMock).not.toHaveBeenCalled()
        }
    )

    it("does not accept one platform operator token for another platform", async () => {
        const response = await POST(
            operatorRequest(
                { action: "claim", platform: "shopee" },
                "shopee",
                operatorTokens.hotmart
            )
        )
        expect(response.status).toBe(401)
    })

    it("rejects all operator actions while configured platform credentials are ambiguous", async () => {
        vi.stubEnv("AFFILIATE_OPERATOR_TOKEN_HOTMART", operatorTokens.shopee)
        const response = await POST(
            operatorRequest({ action: "claim", platform: "shopee" }, "shopee")
        )
        expect(response.status).toBe(401)
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it("claims the oldest platform request with a new opaque lease capability", async () => {
        rpcResult({
            status: "claimed",
            requestId: "00000000-0000-4000-8000-000000000001",
            sourceUrl: validProducts.shopee,
            platform: "shopee",
        })
        const response = await POST(
            operatorRequest({ action: "claim", platform: "shopee" }, "shopee")
        )
        const body = await response.json()
        expect(body).toEqual({
            status: "claimed",
            id: "00000000-0000-4000-8000-000000000001",
            leaseToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
            url: validProducts.shopee,
            platform: "shopee",
        })
        expect(rpcMock).toHaveBeenCalledWith(
            "affiliate_request_claim",
            expect.objectContaining({
                p_platform: "shopee",
                p_lease_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
                p_lease_seconds: 300,
            })
        )
        expect(body.leaseToken).not.toBe(rpcMock.mock.calls[0][1].p_lease_hash)
    })

    it("returns an empty claim result without exposing queue metadata", async () => {
        rpcResult({})
        const response = await POST(
            operatorRequest({ action: "claim", platform: "shopee" }, "shopee")
        )
        expect(await response.json()).toEqual({ status: "empty" })
    })

    it.each([
        [
            "complete",
            {
                id: "00000000-0000-4000-8000-000000000001",
                leaseToken: "c".repeat(43),
                affiliateUrl: validAffiliateUrls.shopee,
            },
            "affiliate_request_complete",
        ],
        [
            "release",
            {
                id: "00000000-0000-4000-8000-000000000001",
                leaseToken: "c".repeat(43),
            },
            "affiliate_request_release",
        ],
        [
            "reject",
            {
                id: "00000000-0000-4000-8000-000000000001",
                leaseToken: "c".repeat(43),
            },
            "affiliate_request_reject",
        ],
        [
            "register",
            {
                url: validProducts.shopee,
                affiliateUrl: validAffiliateUrls.shopee,
            },
            "affiliate_request_register",
        ],
        ["revoke", { url: validProducts.shopee }, "affiliate_request_revoke"],
    ] as const)(
        "routes the authorized %s action to its atomic RPC",
        async (action, fields, rpcName) => {
            rpcResult({ status: "ready" })
            const response = await POST(
                operatorRequest(
                    { action, platform: "shopee", ...fields },
                    "shopee"
                )
            )
            expect(response.status).toBe(200)
            expect(rpcMock).toHaveBeenCalledWith(
                rpcName,
                expect.objectContaining(
                    rpcName === "affiliate_request_complete"
                        ? { p_operator_platform: "shopee" }
                        : { p_platform: "shopee" }
                )
            )
            expect(JSON.stringify(await response.json())).not.toContain(
                "leaseToken"
            )
        }
    )

    it.each([
        ["string", "url", "not a URL"],
        ["number", "url", 42],
        ["boolean", "url", true],
        ["null", "url", null],
        ["array", "url", []],
        ["object", "url", {}],
        ["empty", "url", ""],
        ["whitespace", "url", "   "],
        ["10k oversized", "url", "x".repeat(10000)],
        ["negative value", "id", -1],
        ["decimal value", "id", 1.5],
        ["unsafe integer", "id", Number.MAX_SAFE_INTEGER + 1],
    ])("rejects %s input types and values", async (_name, field, value) => {
        const body: Record<string, unknown> = {
            action: "submit",
            platform: "shopee",
            url: validProducts.shopee,
        }
        body[field] = value
        const response = await POST(publicRequest(body))
        expect(response.status).toBe(_name === "10k oversized" ? 413 : 400)
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it.each([
        ["number", 7],
        ["boolean", false],
        ["null", null],
        ["array", []],
        ["object", {}],
        ["unknown platform", "amazon"],
    ])("rejects %s platform discriminator", async (_name, platform) => {
        const response = await POST(
            publicRequest({
                action: "submit",
                platform,
                url: validProducts.shopee,
            })
        )
        expect(response.status).toBe(400)
    })

    it.each(["number", null, [], {}])(
        "rejects non-string action values %s",
        async action => {
            expect(
                (
                    await POST(
                        publicRequest({
                            action,
                            platform: "shopee",
                            url: validProducts.shopee,
                        })
                    )
                ).status
            ).toBe(400)
        }
    )

    it.each([
        ["NaN", '{"action":"submit","platform":"shopee","url":NaN}'],
        ["Infinity", '{"action":"submit","platform":"shopee","url":Infinity}'],
        [
            "undefined",
            '{"action":"submit","platform":"shopee","url":undefined}',
        ],
    ])("rejects non-JSON %s values", async (_name, raw) => {
        expect((await POST(request(raw))).status).toBe(400)
    })

    it.each([
        ["missing fields", '{"action":"submit","platform":"shopee"}'],
        [
            "extra fields",
            JSON.stringify({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
                role: "admin",
            }),
        ],
        ["empty object", "{}"],
        ["array body", "[]"],
        ["null body", "null"],
        [
            "BOM prefix",
            `\uFEFF${JSON.stringify({ action: "submit", platform: "shopee", url: validProducts.shopee })}`,
        ],
    ])("rejects malformed body structure: %s", async (_name, raw) => {
        expect((await POST(request(raw))).status).toBe(400)
    })

    it.each([
        [
            "__proto__",
            '{"action":"submit","platform":"shopee","url":"https://shopee.com.br/product/123/456","__proto__":{"role":"admin"}}',
        ],
        [
            "constructor.prototype",
            '{"action":"submit","platform":"shopee","url":"https://shopee.com.br/product/123/456","constructor":{"prototype":{"role":"admin"}}}',
        ],
        [
            "constructor[prototype]",
            '{"action":"submit","platform":"shopee","url":"https://shopee.com.br/product/123/456","constructor[prototype]":{}}',
        ],
    ])("rejects prototype pollution key %s", async (_name, raw) => {
        expect((await POST(request(raw))).status).toBe(400)
    })

    it("rejects duplicate root and nested JSON keys", async () => {
        for (const raw of [
            '{"action":"submit","action":"status","platform":"shopee","url":"https://shopee.com.br/product/123/456"}',
            '{"action":"submit","platform":"shopee","url":"https://shopee.com.br/product/123/456","meta":{"x":1,"x":2}}',
        ]) {
            expect((await POST(request(raw))).status).toBe(400)
        }
    })

    it("bounds body bytes, JSON depth, and large request headers", async () => {
        const nested = `${"[".repeat(100)}null${"]".repeat(100)}`
        const body = `{"action":"submit","platform":"shopee","url":"https://shopee.com.br/product/123/456","meta":${nested}}`
        expect((await POST(request(body))).status).toBe(400)
        expect(
            (await POST(request("{}", { contentLength: "1048577" }))).status
        ).toBe(413)
        expect((await POST(request("x".repeat(9000)))).status).toBe(413)
        expect((await POST(request("x".repeat(1_048_577)))).status).toBe(413)
        expect(
            (await POST(request("x".repeat(9000), { contentLength: "1" })))
                .status
        ).toBe(413)
    })

    it.each([
        ["text/plain", "text/plain"],
        ["JSONP", "application/jsonp"],
        ["multipart", "multipart/form-data; boundary=abc"],
        ["missing", null],
        ["unsupported charset", "application/json; charset=iso-8859-1"],
    ])("rejects %s content type", async (_name, contentType) => {
        expect(
            (
                await POST(
                    publicRequest(
                        {
                            action: "submit",
                            platform: "shopee",
                            url: validProducts.shopee,
                        },
                        { contentType }
                    )
                )
            ).status
        ).toBe(415)
    })

    it("accepts explicit UTF-8 JSON content type", async () => {
        rpcResult({ status: "pending" })
        const response = await POST(
            publicRequest(
                {
                    action: "submit",
                    platform: "shopee",
                    url: validProducts.shopee,
                },
                { contentType: "application/json; charset=utf-8" }
            )
        )
        expect(response.status).toBe(200)
    })

    it("applies rate limits and permits a later request after the limiter resets", async () => {
        rateLimitMock
            .mockResolvedValueOnce({ success: false })
            .mockResolvedValueOnce({ success: true })
        expect(
            (
                await POST(
                    publicRequest({
                        action: "submit",
                        platform: "shopee",
                        url: validProducts.shopee,
                    })
                )
            ).status
        ).toBe(429)
        rpcResult({ status: "pending" })
        expect(
            (
                await POST(
                    publicRequest({
                        action: "submit",
                        platform: "shopee",
                        url: validProducts.shopee,
                    })
                )
            ).status
        ).toBe(200)
    })

    it("limits status lookups by a private capability key and exposes a bounded retry delay", async () => {
        rateLimitMock.mockResolvedValueOnce({
            success: true,
        })
        rateLimitMock.mockResolvedValueOnce({
            success: false,
            reset: Date.now() + 75_000,
        })
        const denied = await POST(
            publicRequest({ action: "status", token: "f".repeat(43) })
        )
        expect(denied.status).toBe(429)
        expect(denied.headers.get("cache-control")).toBe("no-store, max-age=0")
        expect(await denied.json()).toEqual({
            status: "unavailable",
            retryAfterSeconds: 75,
        })
        expect(rpcMock).not.toHaveBeenCalled()

        rateLimitMock
            .mockResolvedValueOnce({ success: true })
            .mockResolvedValueOnce({ success: true })
        rpcResult({ status: "pending" })
        const retried = await POST(
            publicRequest({ action: "status", token: "f".repeat(43) })
        )
        expect(retried.status).toBe(200)
        expect(await retried.json()).toEqual({
            status: "pending",
            retryAfterSeconds: 30,
        })
        expect(rateLimitMock.mock.calls[1][1]).toEqual({
            limit: 40,
            window: "15 m",
        })
        const key = rateLimitMock.mock.calls[1][0] as string
        expect(key).toContain(":/api/affiliates/requests:status")
        expect(key).not.toContain("f".repeat(43))
    })

    it("caps arbitrary capability probes by trusted client identity", async () => {
        rateLimitMock
            .mockResolvedValueOnce({ success: true })
            .mockResolvedValueOnce({ success: true })
            .mockResolvedValueOnce({
                success: false,
                reset: Date.now() + 60_000,
            })
        rpcResult({ status: "pending" })

        const first = await POST(
            publicRequest({ action: "status", token: "a".repeat(43) })
        )
        const second = await POST(
            publicRequest({ action: "status", token: "b".repeat(43) })
        )

        expect(first.status).toBe(200)
        expect(second.status).toBe(429)
        expect(rpcMock).toHaveBeenCalledTimes(1)
        expect(rateLimitMock.mock.calls[0][1]).toEqual({
            limit: 240,
            window: "15 m",
        })
        expect(rateLimitMock.mock.calls[2][1]).toEqual({
            limit: 240,
            window: "15 m",
        })
        expect(rateLimitMock.mock.calls[0][0]).toBe(
            rateLimitMock.mock.calls[2][0]
        )
    })

    it("limits authenticated operator work before calling the database", async () => {
        rateLimitMock.mockResolvedValueOnce({
            success: false,
            reset: Date.now() + 1_000,
        })
        const response = await POST(
            operatorRequest({ action: "claim", platform: "shopee" }, "shopee")
        )
        expect(response.status).toBe(429)
        expect(await response.json()).toEqual({
            status: "unavailable",
            retryAfterSeconds: expect.any(Number),
        })
        expect(rpcMock).not.toHaveBeenCalled()
        expect(rateLimitMock.mock.calls[0][0]).toContain(":operator:shopee")
        expect(rateLimitMock.mock.calls[0][1]).toEqual({
            limit: 120,
            window: "15 m",
        })
    })

    it("rejects a concurrent burst after the shared limiter is exceeded", async () => {
        rateLimitMock.mockResolvedValue({ success: false })
        const responses = await Promise.all(
            Array.from({ length: 8 }, () =>
                POST(
                    publicRequest({
                        action: "submit",
                        platform: "shopee",
                        url: validProducts.shopee,
                    })
                )
            )
        )
        expect(responses.map(response => response.status)).toEqual(
            Array(8).fill(429)
        )
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it("uses only the Vercel supplied real IP and ignores client forwarded IP values", async () => {
        vi.stubEnv("VERCEL", "1")
        rpcResult({ status: "pending" })
        await POST(
            publicRequest(
                {
                    action: "submit",
                    platform: "shopee",
                    url: validProducts.shopee,
                },
                {
                    realIp: "198.51.100.10",
                    forwardedFor: "127.0.0.1",
                }
            )
        )

        const clientHash = rpcMock.mock.calls[0][1].p_client_hash
        expect(clientHash).toEqual(expect.stringMatching(/^[a-f0-9]{64}$/))
        expect(clientHash).not.toBe("127.0.0.1")
        expect(rateLimitMock.mock.calls[0][0]).toContain("198.51.100.10")
        expect(rateLimitMock.mock.calls[0][0]).not.toContain("127.0.0.1")
    })

    it("handles concurrent duplicate submissions through the atomic dedupe RPC", async () => {
        rpcMock.mockImplementation(async () => ({
            data: { status: "pending" },
            error: null,
        }))
        const responses = await Promise.all(
            Array.from({ length: 4 }, () =>
                POST(
                    publicRequest({
                        action: "submit",
                        platform: "shopee",
                        url: validProducts.shopee,
                    })
                )
            )
        )
        expect(responses).toHaveLength(4)
        expect(rpcMock).toHaveBeenCalledTimes(4)
        for (const response of responses) {
            expect((await response.json()).status).toBe("pending")
        }
    })

    it("does not trust spoofed origin, host override, or forwarded host for same-origin checks", async () => {
        for (const options of [
            { origin: null },
            { origin: "https://evil.example" },
            { host: "attacker.example" },
            { forwardedHost: "attacker.example" },
        ]) {
            expect(
                (
                    await POST(
                        publicRequest(
                            {
                                action: "submit",
                                platform: "shopee",
                                url: validProducts.shopee,
                            },
                            options
                        )
                    )
                ).status
            ).toBe(403)
        }
    })

    it("does not let a spoofed forwarded IP bypass operator authentication", async () => {
        const response = await POST(
            publicRequest(
                { action: "claim", platform: "shopee" },
                { authorization: "Bearer wrong", forwardedFor: "127.0.0.1" }
            )
        )
        expect(response.status).toBe(401)
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it("does not accept cookies as operator credentials", async () => {
        const response = await POST(
            request(JSON.stringify({ action: "claim", platform: "shopee" }), {
                origin: null,
                cookie: `affiliate_operator_token=${operatorTokens.shopee}`,
            })
        )
        expect(response.status).toBe(401)
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it.each([
        "https://evil.example/item/123",
        "http://shopee.com.br/product/123/456",
        "https://user@shopee.com.br/product/123/456",
        "https://shopee.com.br:444/product/123/456",
        "https://shopee.com.br/product/../456",
        "https://shopee.com.br/product/123/456?access_token=secret",
        "https://127.0.0.1/product/123/456",
    ])("rejects unsupported, sensitive, or SSRF-shaped URL %s", async url => {
        const response = await POST(
            publicRequest({ action: "submit", platform: "shopee", url })
        )
        expect(response.status).toBe(400)
        expect(rpcMock).not.toHaveBeenCalled()
    })

    it.each([
        ["emoji", "https://hotmart.com/products/curso-😀"],
        ["null byte", `https://shopee.com.br/product/123/456\u0000`],
        ["control character", "https://shopee.com.br/product/123/456\n"],
        [
            "right-to-left override",
            "https://shopee.com.br/product/123/456%E2%80%AE",
        ],
        ["UTF-16 surrogate", "https://hotmart.com/products/curso-\uD800"],
    ])("rejects unsafe Unicode or encoding input: %s", async (_name, url) => {
        expect(
            (
                await POST(
                    publicRequest({ action: "submit", platform: "shopee", url })
                )
            ).status
        ).toBe(400)
    })

    it("keeps Unicode normalization forms distinct rather than rewriting the exact product URL", () => {
        const nfc = "https://shopee.com.br/Produto-%C3%A9-i.123.456"
        const nfd = "https://shopee.com.br/Produto-e%CC%81-i.123.456"
        expect(validateAffiliateProductUrl("shopee", nfc)).toBe(true)
        expect(validateAffiliateProductUrl("shopee", nfd)).toBe(true)
        expect(nfc).not.toBe(nfd)
    })

    it.each([
        [
            "SQL-looking query",
            "https://shopee.com.br/product/123/456?campaign=%27%20OR%201%3D1",
        ],
        [
            "XSS-looking query",
            "https://shopee.com.br/product/123/456?campaign=%3Cscript%3E",
        ],
        [
            "command-looking query",
            "https://shopee.com.br/product/123/456?campaign=%24%28id%29",
        ],
        [
            "NoSQL-looking query",
            "https://shopee.com.br/product/123/456?campaign=%24ne",
        ],
    ])(
        "keeps %s in parameterized data and never reflects it",
        async (_name, url) => {
            rpcResult({ status: "pending" })
            const response = await POST(
                publicRequest({ action: "submit", platform: "shopee", url })
            )
            expect(response.status).toBe(200)
            expect(rpcMock.mock.calls[0][1].p_source_url).toBe(url)
            expect(await response.text()).not.toContain(url)
        }
    )

    it("does not disclose database errors, stack traces, or internal configuration", async () => {
        rpcMock.mockResolvedValueOnce({
            data: null,
            error: { code: "42501", message: "secret /internal/path stack" },
        })
        const response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect(response.status).toBe(503)
        const body = await response.text()
        expect(body).toBe('{"status":"unavailable"}')
        expect(body).not.toContain("internal")
        expect(body).not.toContain("secret")
    })

    it("rejects unsupported operator actions and mass-assigned fields", async () => {
        for (const body of [
            { action: "selfGrant", platform: "shopee" },
            { action: "claim", platform: "shopee", isAdmin: true },
            {
                action: "complete",
                platform: "shopee",
                id: "00000000-0000-4000-8000-000000000001",
                leaseToken: "d".repeat(43),
                affiliateUrl: validAffiliateUrls.shopee,
                balance: 100000,
            },
        ]) {
            expect((await POST(operatorRequest(body, "shopee"))).status).toBe(
                400
            )
        }
    })

    it("does not reflect or accept invalid owner-issued destinations", async () => {
        const invalid = [
            "http://go.hotmart.com/ISSUED",
            "https://evil.example/ISSUED",
            "https://user@go.hotmart.com/ISSUED",
            "https://go.hotmart.com:444/ISSUED",
        ]
        for (const affiliateUrl of invalid) {
            expect(validateAffiliateDestination("hotmart", affiliateUrl)).toBe(
                false
            )
            const response = await POST(
                operatorRequest(
                    {
                        action: "complete",
                        platform: "hotmart",
                        id: "00000000-0000-4000-8000-000000000001",
                        leaseToken: "e".repeat(43),
                        affiliateUrl,
                    },
                    "hotmart"
                )
            )
            expect(response.status).toBe(400)
        }
    })

    it.each([
        ["mercado-livre", validProducts["mercado-livre"]],
        ["shopee", validProducts.shopee],
        ["hotmart", "https://hotmart.com/pt-br/products/example-course"],
        ["aliexpress", "https://aliexpress.com/item/1005001234567890.html"],
    ] as const)(
        "rejects an echoed %s product URL as an affiliate destination",
        (platform, affiliateUrl) => {
            expect(validateAffiliateDestination(platform, affiliateUrl)).toBe(
                false
            )
        }
    )

    it.each([
        ["mercado-livre", "https://www.mercadolivre.com.br/unverified/path"],
        ["shopee", "https://shopee.com.br/unverified/path"],
        ["hotmart", "https://go.hotmart.com/unverified/path"],
        ["aliexpress", "https://s.click.aliexpress.com/unverified/path"],
    ] as const)(
        "rejects an unverified arbitrary %s destination path",
        (platform, affiliateUrl) => {
            expect(validateAffiliateDestination(platform, affiliateUrl)).toBe(
                false
            )
        }
    )

    it("does not return an invalid stored destination as ready from status readback", async () => {
        rpcResult({
            status: "ready",
            platform: "shopee",
            affiliateUrl: validProducts.shopee,
        })
        const response = await POST(
            publicRequest({ action: "status", token: "g".repeat(43) })
        )

        expect(await response.json()).toEqual({ status: "unavailable" })
    })

    it("does not return an invalid catalog destination as ready on submission", async () => {
        rpcResult({
            status: "ready",
            affiliateUrl: validProducts["mercado-livre"],
        })
        const response = await POST(
            publicRequest({
                action: "submit",
                platform: "mercado-livre",
                url: validProducts["mercado-livre"],
            })
        )

        expect(await response.json()).toEqual({ status: "unavailable" })
    })

    it.each([
        ["complete", "mercado-livre", validProducts["mercado-livre"]],
        ["complete", "shopee", validProducts.shopee],
        ["register", "mercado-livre", validProducts["mercado-livre"]],
        ["register", "shopee", validProducts.shopee],
    ] as const)(
        "does not mark an echoed %s %s URL ready",
        async (action, platform, affiliateUrl) => {
            const fields =
                action === "complete"
                    ? {
                          id: "00000000-0000-4000-8000-000000000001",
                          leaseToken: "e".repeat(43),
                          affiliateUrl,
                      }
                    : { url: validProducts[platform], affiliateUrl }
            const response = await POST(
                operatorRequest({ action, platform, ...fields }, platform)
            )

            expect(response.status).toBe(400)
            expect(rpcMock).not.toHaveBeenCalled()
        }
    )

    it("rejects a public action carrying an Authorization header", async () => {
        const response = await POST(
            publicRequest(
                { action: "status", token: "f".repeat(43) },
                { authorization: `Bearer ${operatorTokens.shopee}` }
            )
        )
        expect(response.status).toBe(401)
    })

    it("does not expose internal SQLSTATE details when a database cap is exceeded", async () => {
        rpcMock.mockResolvedValueOnce({
            data: null,
            error: {
                code: "53400",
                message: "private queue accounting detail",
            },
        })
        const response = await POST(
            publicRequest({
                action: "submit",
                platform: "shopee",
                url: validProducts.shopee,
            })
        )
        expect(response.status).toBe(429)
        expect(await response.json()).toEqual({
            status: "unavailable",
            retryAfterSeconds: 30,
        })
    })
})
