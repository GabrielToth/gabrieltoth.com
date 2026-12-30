import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from "@testing-library/react"
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const hook = vi.hoisted(() => ({
    state: { status: "idle" as const },
    submitRequest: vi.fn(async () => undefined),
    cancelRequest: vi.fn(),
}))

vi.mock("@/hooks/use-affiliate-request-status", () => ({
    useAffiliateRequestStatus: () => hook,
}))

vi.mock("@/hooks/use-locale", () => ({
    useLocale: () => ({ locale: "en" }),
}))

function jsonResponse(
    data: unknown,
    status = 200
): { ok: boolean; status: number; json: () => Promise<unknown> } {
    return { ok: status >= 200 && status < 300, status, json: async () => data }
}

async function renderPageWithResponse(
    response: ReturnType<typeof jsonResponse>,
    url: string
) {
    cleanup()
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response))
    const { default: Page } = await import("@/app/[locale]/affiliates/page")
    render(React.createElement(Page))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: url } })
    fireEvent.click(screen.getByRole("button", { name: /generate/i }))
}

describe("affiliate request fallback", () => {
    afterEach(() => {
        hook.submitRequest.mockClear()
        hook.cancelRequest.mockClear()
        vi.unstubAllGlobals()
    })

    it("submits a valid Mercado Livre miss to the optional request flow", async () => {
        const productUrl =
            "https://www.mercadolivre.com.br/MLB-1234567890-example"
        await renderPageWithResponse(
            jsonResponse({ available: false, code: "unavailable" }),
            productUrl
        )

        await waitFor(() =>
            expect(hook.submitRequest).toHaveBeenCalledWith({
                platform: "mercado-livre",
                url: productUrl,
            })
        )
    })

    it("routes a .com Mercado Livre product to the Mercado Livre lookup", async () => {
        const productUrl = "https://www.mercadolivre.com/MLB-1234567890-example"
        const affiliateUrl = "https://mercadolivre.com/sec/ABC12345"
        const fetchMock = vi
            .fn()
            .mockResolvedValue(jsonResponse({ available: true, affiliateUrl }))
        vi.stubGlobal("fetch", fetchMock)
        const { default: Page } = await import("@/app/[locale]/affiliates/page")
        render(React.createElement(Page))
        fireEvent.change(screen.getByRole("textbox"), {
            target: { value: productUrl },
        })
        fireEvent.click(screen.getByRole("button", { name: /generate/i }))

        await waitFor(() =>
            expect(screen.getByText(affiliateUrl)).toBeInTheDocument()
        )
        expect(fetchMock).toHaveBeenCalledWith(
            "/api/affiliates/mercado-livre",
            expect.objectContaining({
                body: JSON.stringify({ url: productUrl }),
            })
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it.each([
        {
            platform: "mercado-livre",
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            response: {
                available: true,
                affiliateUrl:
                    "https://www.mercadolivre.com.br/MLB-1234567890-example",
            },
        },
        {
            platform: "mercado-livre",
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            response: {
                available: true,
                affiliateUrl: "https://go.hotmart.com/WRONGPLATFORM",
            },
        },
        {
            platform: "mercado-livre",
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example?matt_tool=owner",
            response: {
                available: true,
                affiliateUrl:
                    "https://www.mercadolivre.com.br/MLB-1234567890-example?matt_tool=owner",
            },
        },
        {
            platform: "mercado-livre",
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            response: {
                available: true,
                affiliateUrl: "https://bit.ly/ABC12345",
            },
        },
        {
            platform: "shopee",
            url: "https://shopee.com.br/product/123/456",
            response: {
                success: true,
                shortLink: "https://shopee.com.br/product/123/456",
            },
        },
        {
            platform: "aliexpress",
            url: "https://www.aliexpress.com/item/1005001234567890.html",
            response: {
                success: true,
                affiliateUrl: "https://s.click.aliexpress.com/item/12345",
            },
        },
        {
            platform: "hotmart",
            url: "https://hotmart.com/pt-br/products/example-course",
            response: {
                success: true,
                data: { affiliateUrl: "https://go.hotmart.com/" },
            },
        },
    ])(
        "does not display an echoed, malformed, or wrong-platform $platform result",
        async ({ url, response }) => {
            await renderPageWithResponse(jsonResponse(response), url)

            await waitFor(() =>
                expect(screen.getByRole("alert")).toBeInTheDocument()
            )
            expect(hook.submitRequest).not.toHaveBeenCalled()
        }
    )

    it("accepts the official Shopee shortLink response shape", async () => {
        const shortLink = "https://s.shopee.com.br/Abc12345"
        await renderPageWithResponse(
            jsonResponse({ success: true, shortLink }),
            "https://shopee.com.br/product/123/456"
        )

        await waitFor(() =>
            expect(screen.getByText(shortLink)).toBeInTheDocument()
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("accepts the official AliExpress affiliateUrl response shape", async () => {
        const affiliateUrl = "https://s.click.aliexpress.com/e/_ABC12345"
        await renderPageWithResponse(
            jsonResponse({ success: true, affiliateUrl }),
            "https://www.aliexpress.com/item/1005001234567890.html"
        )

        await waitFor(() =>
            expect(screen.getByText(affiliateUrl)).toBeInTheDocument()
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("does not queue account URLs or rate-limited requests", async () => {
        await renderPageWithResponse(
            jsonResponse({ available: false, code: "unavailable" }),
            "https://www.mercadolivre.com.br/my-account/orders"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /No Mercado Livre affiliate link is configured/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()

        await renderPageWithResponse(
            jsonResponse({ available: false, code: "rate_limited" }, 429),
            "https://www.mercadolivre.com.br/MLB-1234567890-example"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /Too many requests/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("does not queue oversized product URLs", async () => {
        const productUrl =
            "https://www.mercadolivre.com.br/MLB-1234567890-example?ref=" +
            "x".repeat(2049)
        await renderPageWithResponse(
            jsonResponse({ available: false, code: "unavailable" }),
            productUrl
        )

        await waitFor(() =>
            expect(screen.getByRole("alert")).toBeInTheDocument()
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("does not queue product URLs that contain sensitive query values", async () => {
        const productUrl =
            "https://hotmart.com/pt-br/products/example-course?off=offer-basic&token=secret"
        await renderPageWithResponse(
            jsonResponse({ success: false, code: "not_found" }, 404),
            productUrl
        )

        await waitFor(() =>
            expect(screen.getByRole("alert")).toBeInTheDocument()
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("does not queue a request after a CSRF or permission rejection", async () => {
        const productUrl =
            "https://www.mercadolivre.com.br/MLB-1234567890-example"
        const fetchMock = vi
            .fn()
            .mockResolvedValue(jsonResponse({ error: "Forbidden" }, 403))
        vi.stubGlobal("fetch", fetchMock)
        const { default: Page } = await import("@/app/[locale]/affiliates/page")
        render(React.createElement(Page))
        fireEvent.change(screen.getByRole("textbox"), {
            target: { value: productUrl },
        })
        fireEvent.click(screen.getByRole("button", { name: /generate/i }))

        await waitFor(() =>
            expect(screen.getByRole("alert")).toBeInTheDocument()
        )
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("requires the expected Hotmart miss status before queueing", async () => {
        const productUrl = "https://hotmart.com/pt-br/products/example-course"
        await renderPageWithResponse(
            jsonResponse({ success: false, code: "not_found" }, 403),
            productUrl
        )

        await waitFor(() =>
            expect(screen.getByRole("alert")).toBeInTheDocument()
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("allows the catalog to recheck a recognized Hotmart product miss", async () => {
        const productUrl = "https://hotmart.com/pt-br/products/example-course"
        await renderPageWithResponse(
            jsonResponse({ success: false, code: "not_found" }, 404),
            productUrl
        )

        await waitFor(() =>
            expect(hook.submitRequest).toHaveBeenCalledWith({
                platform: "hotmart",
                url: productUrl,
            })
        )
    })

    it("allows an eligible Hotmart product miss when the legacy allowlist is not configured", async () => {
        const productUrl = "https://hotmart.com/pt-br/products/example-course"
        await renderPageWithResponse(
            jsonResponse({ success: false, code: "not_configured" }, 503),
            productUrl
        )

        await waitFor(() =>
            expect(hook.submitRequest).toHaveBeenCalledWith({
                platform: "hotmart",
                url: productUrl,
            })
        )
    })

    it("resolves a verified external Hotmart alias to the issued HotLink", async () => {
        const sourceUrl = "https://producer.example/course/sales"
        const hotLink = "https://go.hotmart.com/ISSUED-CATALOG"
        await renderPageWithResponse(
            jsonResponse({
                success: true,
                data: { affiliateUrl: hotLink },
            }),
            sourceUrl
        )

        await waitFor(() =>
            expect(screen.getByText(hotLink)).toBeInTheDocument()
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("does not queue unknown aliases or blocked Hotmart decisions", async () => {
        await renderPageWithResponse(
            jsonResponse({ success: false, code: "not_found" }, 404),
            "https://producer.example/course/not-approved"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /No saved Hotmart Hotlink matches this product/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()

        await renderPageWithResponse(
            jsonResponse({ success: false, code: "not_configured" }, 503),
            "https://producer.example/course/not-approved"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /No Hotmart Hotlinks are configured/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()

        await renderPageWithResponse(
            jsonResponse({ success: false, code: "inactive_offer" }, 409),
            "https://hotmart.com/pt-br/products/example-course?off=abc123"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /This Hotmart offer is inactive/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()

        await renderPageWithResponse(
            jsonResponse({ success: false, code: "ambiguous_offer" }, 409),
            "https://hotmart.com/pt-br/products/example-course"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /More than one Hotmart offer matches/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()

        await renderPageWithResponse(
            jsonResponse({ success: false, code: "enrollment_required" }, 409),
            "https://hotmart.com/pt-br/products/example-course"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /The owner is not approved to promote/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it("does not accept or queue an unrecognized Hotmart destination", async () => {
        await renderPageWithResponse(
            jsonResponse({
                success: true,
                data: { affiliateUrl: "https://evil.example/phish" },
            }),
            "https://producer.example/course/sales"
        )

        await waitFor(() =>
            expect(screen.getByRole("alert")).toBeInTheDocument()
        )
        expect(screen.queryByText("https://evil.example/phish")).toBeNull()
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })

    it.each([
        "https://pay.hotmart.com/en/example-course?off=offer-basic",
        "https://pay.hotmart.com/example-course?off=offer-basic",
    ])(
        "passes an exact Hotmart offer URL through unchanged: %s",
        async productUrl => {
            await renderPageWithResponse(
                jsonResponse({ success: false, code: "not_found" }, 404),
                productUrl
            )

            await waitFor(() =>
                expect(hook.submitRequest).toHaveBeenCalledWith({
                    platform: "hotmart",
                    url: productUrl,
                })
            )
        }
    )

    it("queues only explicit unavailable Shopee and missing AliExpress configuration results", async () => {
        const shopeeUrl = "https://shopee.com.br/product/123/456"
        await renderPageWithResponse(
            jsonResponse({
                success: false,
                available: false,
                error: "UNAVAILABLE",
            }),
            shopeeUrl
        )
        await waitFor(() =>
            expect(hook.submitRequest).toHaveBeenCalledWith({
                platform: "shopee",
                url: shopeeUrl,
            })
        )

        hook.submitRequest.mockClear()
        const aliexpressUrl =
            "https://www.aliexpress.com/item/1005001234567890.html"
        await renderPageWithResponse(
            jsonResponse(
                {
                    success: false,
                    error: "AliExpress affiliate configuration is missing",
                },
                502
            ),
            aliexpressUrl
        )
        await waitFor(() =>
            expect(hook.submitRequest).toHaveBeenCalledWith({
                platform: "aliexpress",
                url: aliexpressUrl,
            })
        )
    })

    it("does not queue invalid Hotmart configuration or generic AliExpress upstream failures", async () => {
        await renderPageWithResponse(
            jsonResponse({ success: false, code: "invalid_config" }, 503),
            "https://hotmart.com/pt-br/products/example-course"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /No Hotmart Hotlinks are configured/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()

        await renderPageWithResponse(
            jsonResponse(
                {
                    success: false,
                    error: "AliExpress affiliate service unavailable",
                },
                502
            ),
            "https://www.aliexpress.com/item/1005001234567890.html"
        )
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /AliExpress affiliate service is unavailable/i
            )
        )
        expect(hook.submitRequest).not.toHaveBeenCalled()
    })
})
