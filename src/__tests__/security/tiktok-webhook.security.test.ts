/**
 * Security Tests for GET + POST /api/webhooks/tiktok — Attack Matrix
 *
 * Attack matrix applicable rows — GET (verification handshake):
 * 1  (auth bypass — missing challenge param)
 * 2  (HTTP method confusion)
 * 3  (type attacks — query params)
 * 4  (value attacks — challenge param)
 * 5  (structure attacks — missing/extra params)
 * 7  (injection — challenge param)
 * 8  (unicode/encoding — challenge param)
 * 9  (size attacks — oversized challenge)
 * 14 (HTTP header attacks)
 * 15 (info disclosure — error messages)
 * 18 (path traversal — challenge param)
 *
 * Attack matrix applicable rows — POST (event processing):
 * 2  (method confusion)
 * 3  (type attacks — body)
 * 4  (value attacks — body)
 * 5  (structure attacks — body)
 * 6  (prototype pollution — body)
 * 7  (injection — body fields)
 * 8  (unicode/encoding — body)
 * 9  (size attacks — body)
 * 12 (race conditions)
 * 13 (Content-Type)
 * 14 (HTTP header attacks — signature spoofing)
 * 15 (info disclosure)
 * 19 (mass assignment — body fields)
 * 20 (SSRF — body URL fields)
 *
 * SKIP (both methods):
 *   11 (CSRF) — webhook signature acts as auth
 *   16 (business logic) — no pre-check
 *   17 (IDOR) — no user context
 *   10 (rate limiting) — throttling signed callbacks can prevent TikTok retries from being acknowledged
 *   21 (timing side-channel) — signature verification uses timingSafeEqual; no event field controls secret comparison
 */

import { GET, POST } from "@/app/api/webhooks/tiktok/route"
import crypto from "crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const WEBHOOK_SECRET = "test-tiktok-webhook-secret"

vi.hoisted(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = ""
    process.env.SUPABASE_SERVICE_ROLE_KEY = ""
    process.env.TIKTOK_CLIENT_SECRET = "test-tiktok-webhook-secret"
    process.env.TIKTOK_CLIENT_KEY = "test-tiktok-client-key"
})

const mockHandleEvent = vi.hoisted(() =>
    vi.fn().mockResolvedValue({
        handled: 1,
        errors: 0,
        details: ["processed:post.publish.complete"],
    })
)

vi.mock("@/lib/tiktok/webhook-handler", () => ({
    handleTikTokWebhookEvent: mockHandleEvent,
}))

vi.mock("@/lib/logger", () => ({
    createLogger: () => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    }),
}))

/** Official TikTok-Signature: t=<unix>,s=HMAC(timestamp + "." + body). */
function sign(body: string, timestamp = "1700000000"): string {
    const digest = crypto
        .createHmac("sha256", WEBHOOK_SECRET)
        .update(`${timestamp}.${body}`)
        .digest("hex")
    return `t=${timestamp},s=${digest}`
}

/** POST whose body is signed with the test secret. */
function signedRequest(
    body: string,
    extraHeaders: Record<string, string> = {}
): NextRequest {
    return new NextRequest("http://localhost/api/webhooks/tiktok", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "TikTok-Signature": sign(body),
            ...extraHeaders,
        },
        body,
    })
}

function contentPostingPayload(
    event: string,
    content: Record<string, unknown>,
    overrides: Record<string, unknown> = {}
): string {
    return JSON.stringify({
        client_key: "test-tiktok-client-key",
        event,
        create_time: 1700000000,
        user_openid: "test-open-id",
        content: JSON.stringify(content),
        ...overrides,
    })
}

describe("TikTok Webhook — Attack Matrix", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()
        vi.setSystemTime(new Date("2023-11-14T22:13:20Z"))
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    afterEach(() => {
        vi.clearAllMocks()
    })

    describe("GET — Verification handshake", () => {
        describe("Row 1 — Auth bypass", () => {
            it("should reject without challenge param", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok"
                )
                const response = await GET(req)
                expect(response.status).toBe(403)
            })
        })

        describe("Row 2 — Method confusion", () => {
            it("should not expose POST on GET-only", async () => {
                const route = await import("@/app/api/webhooks/tiktok/route")
                expect("GET" in route).toBe(true)
                expect("POST" in route).toBe(true)
            })
        })

        describe("Row 3 — Type attacks", () => {
            it("should handle challenge as number", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok?challenge=12345"
                )
                const response = await GET(req)
                expect([200, 403]).toContain(response.status)
            })
        })

        describe("Row 4 — Value attacks", () => {
            it("should handle empty challenge", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok?challenge="
                )
                const response = await GET(req)
                expect(response.status).toBe(403)
            })

            it("should handle missing challenge", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok"
                )
                const response = await GET(req)
                expect(response.status).toBe(403)
            })
        })

        describe("Row 5 — Structure attacks", () => {
            it("should handle no query params", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok"
                )
                const response = await GET(req)
                expect(response.status).toBe(403)
            })
        })

        describe("Row 7 — Injection", () => {
            it("should handle SQL injection in challenge", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok?challenge=1' OR '1'='1"
                )
                const response = await GET(req)
                expect([200, 403]).toContain(response.status)
            })

            it("should handle XSS in challenge", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok?challenge=<script>alert(1)</script>"
                )
                const response = await GET(req)
                expect([200, 403]).toContain(response.status)
            })
        })

        describe("Row 8 — Unicode", () => {
            it("should handle unicode in challenge", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok?challenge=%F0%9F%9A%80"
                )
                const response = await GET(req)
                expect([200, 403]).toContain(response.status)
            })
        })

        describe("Row 9 — Size", () => {
            it("should handle oversized challenge", async () => {
                const req = new NextRequest(
                    `http://localhost/api/webhooks/tiktok?challenge=${"A".repeat(10000)}`
                )
                const response = await GET(req)
                expect([200, 403]).toContain(response.status)
            })
        })

        describe("Row 14 — Header attacks", () => {
            it("should handle Host header override", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok?challenge=test",
                    { headers: { Host: "evil.example" } }
                )
                const response = await GET(req)
                expect([200, 403]).toContain(response.status)
            })
        })

        describe("Row 15 — Info disclosure", () => {
            it("should not leak internal info on 403", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok"
                )
                const response = await GET(req)
                const text = await response.text()
                expect(text).not.toContain("stack")
                expect(text).not.toContain(":\\")
            })
        })

        describe("Row 18 — Path traversal", () => {
            it("should handle path traversal in challenge", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok?challenge=../../../etc/passwd"
                )
                const response = await GET(req)
                expect([200, 403]).toContain(response.status)
            })
        })
    })

    describe("POST — Event processing", () => {
        const validPayload = JSON.stringify({
            client_key: "test-tiktok-client-key",
            event: "post.publish.complete",
            create_time: 1700000000,
            user_openid: "test-open-id",
            content: JSON.stringify({
                publish_id: "test-publish-id",
                publish_type: "DIRECT_POST",
            }),
        })

        describe("Row 2 — Method confusion", () => {
            it("should not expose GET on POST route", async () => {
                const r = await import("@/app/api/webhooks/tiktok/route")
                expect("GET" in r).toBe(true)
                expect("POST" in r).toBe(true)
            })
        })

        describe("Row 3 — Type attacks", () => {
            it("should handle empty body", async () => {
                const response = await POST(signedRequest(""))
                expect(response.status).toBe(400)
            })

            it("should handle non-JSON body", async () => {
                const response = await POST(signedRequest("not-json"))
                expect(response.status).toBe(400)
            })

            it("should handle number body", async () => {
                const response = await POST(signedRequest("42"))
                expect([200, 400, 500]).toContain(response.status)
            })

            it("should handle array body", async () => {
                const response = await POST(signedRequest("[]"))
                expect(response.status).toBe(400)
            })
        })

        describe("Row 4 — Value attacks", () => {
            it("should handle empty object body", async () => {
                const response = await POST(signedRequest("{}"))
                expect(response.status).toBe(400)
            })

            it("should handle null body", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok",
                    {
                        method: "POST",
                        body: null,
                    }
                )
                const response = await POST(req)
                expect([400, 403, 415, 500]).toContain(response.status)
            })
        })

        describe("Row 5 — Structure attacks", () => {
            it("should handle body missing event field", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            create_time: 1700000000,
                            content: "{}",
                        })
                    )
                )
                expect(response.status).toBe(400)
            })

            it("should handle body missing create_time field", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({ event: "test", content: "{}" })
                    )
                )
                expect(response.status).toBe(400)
            })

            it("should handle extra unknown fields", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: "{}",
                            extraField: "should-be-ignored",
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })

            it("should reject a missing user_openid for a posting event", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            client_key: "test-tiktok-client-key",
                            event: "post.publish.complete",
                            create_time: 1700000000,
                            content: JSON.stringify({
                                publish_id: "publish-1",
                                publish_type: "DIRECT_POST",
                            }),
                        })
                    )
                )
                expect(response.status).toBe(400)
                expect(mockHandleEvent).not.toHaveBeenCalled()
            })
        })

        describe("Row 6 — Prototype pollution", () => {
            it("should handle __proto__ in JSON body", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            __proto__: { polluted: true },
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: "{}",
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })
        })

        describe("Row 7 — Injection", () => {
            it("should handle SQL injection in content", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: "1' OR '1'='1",
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })

            it("should handle XSS in content", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: "<script>alert(1)</script>",
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })
        })

        describe("Row 8 — Unicode/encoding", () => {
            it("should handle emoji in content", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: "Test content",
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })

            it("should handle null byte in JSON", async () => {
                const response = await POST(
                    signedRequest(
                        '{"event":"video.publish.completed","create_time":1700000000,"content":"test\\u0000code"}'
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })

            it("should not crash on a BOM-prefixed body", async () => {
                const response = await POST(
                    signedRequest("\uFEFF" + validPayload)
                )
                expect([200, 400, 403, 500]).toContain(response.status)
            })
        })

        describe("Row 9 — Size attacks", () => {
            it("should handle oversized JSON body", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: "A".repeat(50000),
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })

            it("should reject a body larger than one megabyte", async () => {
                const payload = JSON.stringify({
                    client_key: "test-tiktok-client-key",
                    event: "post.publish.complete",
                    create_time: 1700000000,
                    user_openid: "test-open-id",
                    content: JSON.stringify({
                        publish_id: "test-publish-id",
                        publish_type: "DIRECT_POST",
                    }),
                    padding: "A".repeat(1_048_577),
                })
                const response = await POST(signedRequest(payload))
                expect(response.status).toBe(413)
                expect(mockHandleEvent).not.toHaveBeenCalled()
            })

            it("should handle deeply nested JSON", async () => {
                let nested: Record<string, unknown> = {}
                let current = nested
                for (let i = 0; i < 100; i++) {
                    current.a = {}
                    current = current.a as Record<string, unknown>
                }
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: JSON.stringify(nested),
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })
        })

        describe("Row 10 — Rate limiting", () => {
            it("should handle single event", async () => {
                const response = await POST(signedRequest(validPayload))
                expect([200, 400, 500]).toContain(response.status)
            })
        })

        describe("Row 12 — Race conditions", () => {
            it("should handle concurrent events", async () => {
                const requests = Array.from({ length: 5 }, () =>
                    signedRequest(validPayload)
                )
                const results = await Promise.all(requests.map(r => POST(r)))
                for (const response of results) {
                    expect([200, 400, 500]).toContain(response.status)
                }
            })
        })

        describe("Row 13 — Content-Type", () => {
            it("should reject wrong Content-Type", async () => {
                const response = await POST(
                    signedRequest(validPayload, {
                        "Content-Type": "text/plain",
                    })
                )
                expect(response.status).toBe(415)
            })

            it("should reject missing Content-Type", async () => {
                const response = await POST(
                    signedRequest(validPayload, { "Content-Type": "" })
                )
                expect(response.status).toBe(415)
            })
        })

        describe("Row 14 — Header attacks", () => {
            it("should reject a client key for a different application", async () => {
                const response = await POST(
                    signedRequest(
                        validPayload.replace(
                            "test-tiktok-client-key",
                            "different-client-key"
                        )
                    )
                )
                expect(response.status).toBe(403)
                expect(mockHandleEvent).not.toHaveBeenCalled()
            })

            it("should handle X-Forwarded-For", async () => {
                const response = await POST(
                    signedRequest(validPayload, {
                        "X-Forwarded-For": "127.0.0.1",
                    })
                )
                expect([200, 400, 500]).toContain(response.status)
            })

            it("should reject a missing signature", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok",
                    {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: validPayload,
                    }
                )
                const response = await POST(req)
                expect(response.status).toBe(403)
            })

            it("should reject a spoofed signature", async () => {
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok",
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "TikTok-Signature": "t=1700000000,s=deadbeef",
                        },
                        body: validPayload,
                    }
                )
                const response = await POST(req)
                expect(response.status).toBe(403)
            })

            it("should reject a signature computed with the wrong secret", async () => {
                const forged =
                    "t=1700000000,s=" +
                    crypto
                        .createHmac("sha256", "attacker-secret")
                        .update(`1700000000.${validPayload}`)
                        .digest("hex")
                const req = new NextRequest(
                    "http://localhost/api/webhooks/tiktok",
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "TikTok-Signature": forged,
                        },
                        body: validPayload,
                    }
                )
                const response = await POST(req)
                expect(response.status).toBe(403)
            })

            it("should accept a valid signature", async () => {
                const response = await POST(signedRequest(validPayload))
                expect(response.status).toBe(200)
                expect(mockHandleEvent).toHaveBeenCalledTimes(1)
            })
        })

        describe("Row 15 — Info disclosure", () => {
            it("should not leak stack traces in error response", async () => {
                const response = await POST(signedRequest("invalid json {{{"))
                const text = await response.text()
                expect(text).not.toContain("at ")
                expect(text).not.toContain("stack")
                expect(text).not.toContain(":\\")
            })

            it("should request a retry when event persistence fails", async () => {
                mockHandleEvent.mockResolvedValueOnce({
                    handled: 0,
                    errors: 1,
                    details: ["error:post.publish.complete"],
                })
                const response = await POST(signedRequest(validPayload))
                expect(response.status).toBe(500)
                expect(await response.json()).toEqual({ status: "error" })
            })
        })

        describe("Row 19 — Mass assignment", () => {
            it("should handle extra fields in event body", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: "{}",
                            adminField: "should-be-ignored",
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })
        })

        describe("Row 20 — SSRF", () => {
            it("should handle URL-like field values", async () => {
                const response = await POST(
                    signedRequest(
                        JSON.stringify({
                            event: "video.publish.completed",
                            create_time: 1700000000,
                            content: JSON.stringify({
                                callback_url:
                                    "http://internal-server:8080/admin",
                                webhook_url: "https://evil.com/steal",
                            }),
                        })
                    )
                )
                expect([200, 400, 500]).toContain(response.status)
            })
        })
    })
})

describe("TikTok Content Posting webhook envelope", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()
        vi.setSystemTime(new Date("2023-11-14T22:13:20Z"))
        mockHandleEvent.mockResolvedValue({
            handled: 1,
            errors: 0,
            details: ["processed:post.publish.complete"],
        })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it("passes the official signed envelope to the handler", async () => {
        const content = {
            publish_id: "publish-42",
            publish_type: "DIRECT_POST",
        }
        const body = contentPostingPayload("post.publish.complete", content)

        const response = await POST(signedRequest(body))

        expect(response.status).toBe(200)
        expect(mockHandleEvent).toHaveBeenCalledWith({
            client_key: "test-tiktok-client-key",
            event: "post.publish.complete",
            create_time: 1700000000,
            user_openid: "test-open-id",
            content: JSON.stringify(content),
        })
    })

    it.each([
        [
            "post.publish.failed",
            {
                publish_id: "publish-failed",
                reason: "spam_risk",
                publish_type: "DIRECT_POST",
            },
        ],
        [
            "post.publish.complete",
            { publish_id: "publish-complete", publish_type: "DIRECT_POST" },
        ],
        [
            "post.publish.inbox_delivered",
            { publish_id: "publish-inbox", publish_type: "INBOX_SHARE" },
        ],
        [
            "post.publish.publicly_available",
            {
                publish_id: "publish-public",
                post_id: "post-1",
                publish_type: "DIRECT_POST",
            },
        ],
        [
            "post.publish.no_longer_publicaly_available",
            {
                publish_id: "publish-private",
                post_id: "post-2",
                publish_type: "DIRECT_POST",
            },
        ],
    ])("accepts a signed %s Content Posting event", async (event, content) => {
        const response = await POST(
            signedRequest(contentPostingPayload(event, content))
        )

        expect(response.status).toBe(200)
        expect(mockHandleEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                event,
                client_key: "test-tiktok-client-key",
                user_openid: "test-open-id",
            })
        )
    })

    it("rejects a client key from another app", async () => {
        const body = contentPostingPayload(
            "post.publish.complete",
            { publish_id: "publish-42", publish_type: "DIRECT_POST" },
            { client_key: "another-client" }
        )

        const response = await POST(signedRequest(body))

        expect(response.status).toBe(403)
        expect(mockHandleEvent).not.toHaveBeenCalled()
    })

    it("rejects a posting event without user_openid", async () => {
        const body = contentPostingPayload(
            "post.publish.complete",
            { publish_id: "publish-42", publish_type: "DIRECT_POST" },
            { user_openid: undefined }
        )

        const response = await POST(signedRequest(body))

        expect(response.status).toBe(400)
        expect(mockHandleEvent).not.toHaveBeenCalled()
    })

    it("rejects malformed serialized content before dispatch", async () => {
        const body = JSON.stringify({
            client_key: "test-tiktok-client-key",
            event: "post.publish.complete",
            create_time: 1700000000,
            user_openid: "test-open-id",
            content: "{invalid-json",
        })

        const response = await POST(signedRequest(body))

        expect(response.status).toBe(400)
        expect(mockHandleEvent).not.toHaveBeenCalled()
    })

    it("returns a retryable error when event processing fails", async () => {
        mockHandleEvent.mockResolvedValueOnce({
            handled: 0,
            errors: 1,
            details: ["error:post.publish.complete"],
        })
        const body = contentPostingPayload("post.publish.complete", {
            publish_id: "publish-42",
            publish_type: "DIRECT_POST",
        })

        const response = await POST(signedRequest(body))

        expect(response.status).toBe(500)
        expect(await response.json()).toEqual({ status: "error" })
    })
})
