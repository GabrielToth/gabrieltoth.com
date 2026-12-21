import { beforeEach, describe, expect, it, vi } from "vitest"

const rateLimitByKey = vi.fn(async (..._args: unknown[]) => ({ success: true }))
const basicFirewall = vi.fn(
    (..._args: unknown[]): { ok: boolean; reason?: string } => ({ ok: true })
)
const notifyJobApplication = vi.fn(async (..._args: unknown[]) => {})
const notifyError = vi.fn(async (..._args: unknown[]) => {})

vi.mock("@/lib/rate-limit", () => ({
    buildClientKey: vi.fn(() => "key"),
    rateLimitByKey: (key: string) => rateLimitByKey(key),
}))

vi.mock("@/lib/firewall", () => ({
    basicFirewall: (req: unknown, hosts: string[]) => basicFirewall(req, hosts),
    getClientIp: vi.fn(() => "127.0.0.1"),
}))

vi.mock("@/lib/discord", () => ({
    notifyJobApplication: (data: unknown) => notifyJobApplication(data),
    notifyError: (error: unknown) => notifyError(error),
}))

const validBody = {
    name: "Jane Doe",
    email: "jane@example.com",
    position: "short-video-editor",
    portfolio: "https://example.com/portfolio",
    rate: "$50/hour",
    message: "I have five years of editing experience.",
    locale: "en",
}

function makeRequest(
    body: unknown,
    init: { method?: string; contentType?: string; raw?: string } = {}
) {
    return new Request("http://localhost/api/work-with-us", {
        method: init.method ?? "POST",
        headers: { "content-type": init.contentType ?? "application/json" },
        body: init.raw ?? JSON.stringify(body),
    }) as never
}

describe("api/work-with-us route", () => {
    beforeEach(() => {
        rateLimitByKey.mockReset().mockResolvedValue({ success: true })
        basicFirewall.mockReset().mockReturnValue({ ok: true })
        basicFirewall.mockImplementation(() => ({ ok: true }))
        notifyJobApplication.mockReset().mockResolvedValue(undefined)
        notifyError.mockReset().mockResolvedValue(undefined)
    })

    it("accepts a valid application", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest(validBody))
        expect(res.status).toBe(200)
        const json = await res.json()
        expect(json.success).toBe(true)
        expect(notifyJobApplication).toHaveBeenCalledTimes(1)
    })

    it("rejects missing required fields", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(
            makeRequest({ ...validBody, name: "   ", message: "" })
        )
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("MISSING_FIELDS")
    })

    it("rejects an invalid email", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(
            makeRequest({ ...validBody, email: "not-an-email" })
        )
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("INVALID_EMAIL")
    })

    it("rejects a position outside the allowlist", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(
            makeRequest({ ...validBody, position: "ceo" })
        )
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("INVALID_POSITION")
    })

    it("rejects extra fields", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest({ ...validBody, role: "admin" }))
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("EXTRA_FIELDS")
    })

    it("rejects spam content", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(
            makeRequest({ ...validBody, message: "Win the crypto lottery now" })
        )
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("SPAM_DETECTED")
    })

    it("rejects oversized fields", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(
            makeRequest({ ...validBody, message: "a".repeat(2001) })
        )
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("FIELD_TOO_LONG")
    })

    it("rejects non-object bodies", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest(["not", "an", "object"]))
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("INVALID_BODY")
    })

    it("rejects invalid JSON", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest(null, { raw: "{broken" }))
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("INVALID_JSON")
    })

    it("rejects non-string field types", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest({ ...validBody, name: 123 }))
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe("MISSING_FIELDS")
    })

    it("rejects unsupported content types", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(
            makeRequest(validBody, { contentType: "text/plain" })
        )
        expect(res.status).toBe(415)
    })

    it("rejects GET requests", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.GET()
        expect(res.status).toBe(405)
    })

    it("blocks requests rejected by the firewall", async () => {
        basicFirewall.mockReturnValue({ ok: false, reason: "blocked" })
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest(validBody))
        expect(res.status).toBe(403)
        expect(notifyError).toHaveBeenCalled()
    })

    it("rate limits repeated requests", async () => {
        rateLimitByKey.mockResolvedValue({ success: false })
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest(validBody))
        expect(res.status).toBe(429)
    })

    it("still succeeds when the Discord notification fails", async () => {
        notifyJobApplication.mockRejectedValue(new Error("discord down"))
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest(validBody))
        expect(res.status).toBe(200)
    })

    it("localizes the success message", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(
            makeRequest({ ...validBody, locale: "pt-BR" })
        )
        const json = await res.json()
        expect(json.message).toContain("sucesso")
    })

    it("falls back to English for an unknown locale", async () => {
        const mod = await import("@/app/api/work-with-us/route")
        const res = await mod.POST(makeRequest({ ...validBody, locale: "xx" }))
        const json = await res.json()
        expect(json.message).toContain("successfully")
    })
})
