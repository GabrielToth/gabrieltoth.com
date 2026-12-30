import { GET, HEAD } from "@/app/api/oauth/callback/aliexpress/route"
import { describe, expect, it } from "vitest"

const createCallbackRequest = () =>
    new Request("https://www.gabrieltoth.com/api/oauth/callback/aliexpress/")

/**
 * Attack matrix applicable rows:
 * 1 (auth bypass: this registration callback is public and ignores session cookies)
 * 2 (HTTP method confusion: only GET and HEAD are exported)
 * 4 (value attacks: empty and arbitrary callback query values are ignored)
 * 7 (injection: SQL, XSS, command, and NoSQL query payloads are never reflected)
 * 8 (Unicode/encoding: Unicode and control-character query payloads are ignored)
 * 9 (size attacks: large query values do not enter application processing)
 * 14 (HTTP headers: host and forwarding headers cannot affect the response)
 * 15 (information disclosure: response is fixed and contains no request data)
 *
 * SKIP:
 * 3 (type attacks): URL query values are strings and no body is parsed.
 * 5 (structure attacks): no request body or required query structure exists.
 * 6 (prototype pollution): no JSON or object input is parsed.
 * 11 (CSRF): the endpoint has no state-changing operation.
 * 12 (race conditions): requests do not share or mutate state.
 * 13 (Content-Type): the endpoint does not consume a request body.
 * 16 (business logic): the response does not perform business operations.
 * 17 (IDOR): no user or resource identifier is used.
 * 18 (path traversal): no path parameter or file access is used.
 * 19 (mass assignment): no request body is parsed or persisted.
 * 20 (SSRF): no user-supplied URL is fetched.
 * 21 (timing side-channel): no secret-dependent branch or lookup exists.
 *
 * SKIP subcases: this route has no rate-limited operation; request smuggling is
 * handled before the handler; JSON body size and JSON bombs are not parsed.
 */
describe("GET /api/oauth/callback/aliexpress/", () => {
    it("returns a locale-independent neutral response without a redirect", async () => {
        const response = GET(createCallbackRequest())

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
        await expect(response.json()).resolves.toEqual({
            status: "not_supported",
            message: "This endpoint does not process OAuth callbacks.",
        })
    })

    it("does not accept or reflect ordinary, success, or error callback parameters", async () => {
        const request = new Request(
            "https://www.gabrieltoth.com/api/oauth/callback/aliexpress/?code=secret-code&state=secret-state&error=access_denied&error_description=private&next=https%3A%2F%2Fevil.example"
        )
        const response = GET(request)
        const body = await response.text()

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
        expect(body).not.toContain("secret-code")
        expect(body).not.toContain("secret-state")
        expect(body).not.toContain("access_denied")
        expect(body).not.toContain("evil.example")
    })

    it.each(["", "-1", "0", "1.5", "9007199254740992", "   "])(
        "ignores invalid callback values: %s",
        async value => {
            const response = GET(
                new Request(
                    `https://www.gabrieltoth.com/api/oauth/callback/aliexpress/?code=${encodeURIComponent(value)}&state=${encodeURIComponent(value)}`
                )
            )

            expect(response.status).toBe(200)
            await expect(response.json()).resolves.toEqual({
                status: "not_supported",
                message: "This endpoint does not process OAuth callbacks.",
            })
        }
    )

    it("ignores missing, malformed, expired, and unrelated session cookies", async () => {
        for (const cookie of [
            "",
            "auth_session=malformed",
            "auth_session=expired",
            "auth_session=nonexistent-user",
        ]) {
            const response = GET(
                new Request(
                    "https://www.gabrieltoth.com/api/oauth/callback/aliexpress/",
                    {
                        headers: { Cookie: cookie },
                    }
                )
            )

            expect(response.status).toBe(200)
            expect(response.headers.get("location")).toBeNull()
        }
    })

    it("returns an empty HEAD response with the same privacy headers", async () => {
        const response = HEAD(createCallbackRequest())

        expect(response.status).toBe(200)
        expect(await response.text()).toBe("")
        expect(response.headers.get("cache-control")).toContain("no-store")
        expect(response.headers.get("referrer-policy")).toBe("no-referrer")
    })

    it.each([
        "1' OR '1'='1",
        "<script>alert(1)</script>",
        "$(whoami)",
        '{"$ne":null}',
    ])("does not reflect injection payloads: %s", async payload => {
        const request = new Request(
            `https://www.gabrieltoth.com/api/oauth/callback/aliexpress/?code=${encodeURIComponent(payload)}`
        )
        const response = GET(request)
        const body = await response.text()

        expect(response.status).toBe(200)
        expect(body).not.toContain(payload)
        expect(response.headers.get("location")).toBeNull()
    })

    it.each(["😀", "\0", "\u0001", "e\u0301", "\u202e", "𝄞"])(
        "does not reflect encoded Unicode and control characters: %s",
        async payload => {
            const request = new Request(
                `https://www.gabrieltoth.com/api/oauth/callback/aliexpress/?state=${encodeURIComponent(payload)}`
            )
            const response = GET(request)

            expect(response.status).toBe(200)
            expect(await response.text()).not.toContain(payload)
        }
    )

    it("does not process oversized query values", async () => {
        const request = new Request(
            `https://www.gabrieltoth.com/api/oauth/callback/aliexpress/?code=${"x".repeat(12_000)}`
        )
        const response = GET(request)

        expect(response.status).toBe(200)
        expect((await response.text()).length).toBeLessThan(200)
    })

    it("ignores a query value larger than one megabyte", async () => {
        const request = new Request(
            `https://www.gabrieltoth.com/api/oauth/callback/aliexpress/?code=${"x".repeat(1_048_577)}`
        )
        const response = GET(request)

        expect(response.status).toBe(200)
        expect((await response.text()).length).toBeLessThan(200)
    })

    it("ignores duplicate and deeply nested JSON-like query values", async () => {
        const request = new Request(
            `https://www.gabrieltoth.com/api/oauth/callback/aliexpress/?code=first&code=second&state=${encodeURIComponent(`${"[".repeat(120)}null${"]".repeat(120)}`)}`
        )
        const response = GET(request)
        const body = await response.text()

        expect(response.status).toBe(200)
        expect(body).not.toContain("first")
        expect(body).not.toContain("second")
    })

    it("keeps its response independent from host and forwarded headers", async () => {
        const response = GET(
            new Request(
                "https://www.gabrieltoth.com/api/oauth/callback/aliexpress/",
                {
                    headers: {
                        Host: "evil.example",
                        "X-Forwarded-Host": "evil.example",
                        "X-Forwarded-For": "127.0.0.1",
                    },
                }
            )
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("location")).toBeNull()
        expect(response.headers.get("cache-control")).toContain("no-store")
    })

    it("stays constant under concurrent requests", async () => {
        const responses = await Promise.all(
            Array.from({ length: 25 }, () => GET(createCallbackRequest()))
        )

        expect(responses.every(response => response.status === 200)).toBe(true)
    })

    it("exports no mutating HTTP methods", async () => {
        const route = await import("@/app/api/oauth/callback/aliexpress/route")

        expect(Object.keys(route).sort()).toEqual(["GET", "HEAD"])
    })

    it("marks the fixed response as non-cacheable and non-referring", () => {
        const response = GET(createCallbackRequest())

        expect(response.headers.get("cache-control")).toContain("no-store")
        expect(response.headers.get("referrer-policy")).toBe("no-referrer")
        expect(response.headers.get("x-content-type-options")).toBe("nosniff")
        expect(response.headers.get("content-security-policy")).toContain(
            "default-src 'none'"
        )
    })
})
