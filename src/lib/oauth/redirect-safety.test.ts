import { describe, expect, it } from "vitest"
import {
    DEFAULT_OAUTH_LOCALE,
    resolveOAuthLocale,
    sanitizeRedirectPath,
} from "./redirect-safety"

describe("OAuth redirect safety helpers", () => {
    describe("resolveOAuthLocale", () => {
        it("accepts every shipped locale", () => {
            for (const locale of ["en", "pt-BR", "es", "de", "fr"]) {
                expect(resolveOAuthLocale(locale)).toBe(locale)
            }
        })

        it("falls back to pt-BR for unknown, non-string or malformed values", () => {
            for (const value of [
                undefined,
                null,
                42,
                true,
                {},
                [],
                "",
                "en-US",
                "PT-br",
                "../en",
                "en\n",
                "<script>",
            ]) {
                expect(resolveOAuthLocale(value)).toBe(DEFAULT_OAUTH_LOCALE)
            }
        })
    })

    describe("sanitizeRedirectPath", () => {
        it("accepts same-origin absolute paths", () => {
            expect(sanitizeRedirectPath("/dashboard")).toBe("/dashboard")
            expect(sanitizeRedirectPath("/pt-BR/dashboard/posts?x=1")).toBe(
                "/pt-BR/dashboard/posts?x=1"
            )
            expect(sanitizeRedirectPath(" /en/dashboard ")).toBe(
                "/en/dashboard"
            )
        })

        it("rejects external, protocol-relative and encoded redirects", () => {
            for (const value of [
                "https://evil.example",
                "http://evil.example",
                "javascript:alert(1)",
                "data:text/html,hi",
                "//evil.example",
                "/%2F%2Fevil.example",
                "/%2f/evil.example",
                "\\\\evil.example",
                "/\\evil.example",
                "evil.example",
                "/dashboard\r\nX-Injected: 1",
                "/dashboard\u0000",
                "/dashboard with spaces",
            ]) {
                expect(sanitizeRedirectPath(value)).toBeNull()
            }
        })

        it("rejects empty, oversized and non-string values", () => {
            for (const value of [
                undefined,
                null,
                42,
                {},
                [],
                "",
                "   ",
                "/" + "a".repeat(2049),
            ]) {
                expect(sanitizeRedirectPath(value)).toBeNull()
            }
        })
    })
})
