import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import React from "react"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/use-locale", () => ({
    useLocale: () => ({ locale: "en" }),
}))

const fakeProduct = "https://www.mercadolivre.com.br/item-fake-123"
const fakeAffiliate =
    "https://www.mercadolivre.com.br/item-fake-123?affiliate=fake-owner-link"

// These tests use fake URLs only. No owner account or affiliate credentials.
describe("affiliate page shared customer URL field", () => {
    it("uses one URL field to resolve Mercado Livre and displays the returned official URL", async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                available: true,
                affiliateUrl: fakeAffiliate,
            }),
        })
        vi.stubGlobal("fetch", fetchMock)
        const { default: Page } = await import("@/app/[locale]/affiliates/page")
        render(React.createElement(Page))
        const input = screen.getByLabelText(
            "Amazon, Mercado Livre, or Hotmart product URL"
        )
        expect(screen.getAllByRole("textbox")).toHaveLength(1)
        fireEvent.change(input, { target: { value: fakeProduct } })
        fireEvent.click(screen.getByRole("button", { name: /generate/i }))

        await waitFor(() =>
            expect(screen.getByText(fakeAffiliate)).toBeInTheDocument()
        )
        expect(fetchMock).toHaveBeenCalledWith(
            "/api/affiliates/mercado-livre",
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({ url: fakeProduct }),
            })
        )
        vi.unstubAllGlobals()
    })

    it("does not claim an affiliate URL when no owner mapping exists", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({ available: false, code: "unavailable" }),
            })
        )
        const { default: Page } = await import("@/app/[locale]/affiliates/page")
        render(React.createElement(Page))
        fireEvent.change(
            screen.getByLabelText(
                "Amazon, Mercado Livre, or Hotmart product URL"
            ),
            { target: { value: fakeProduct } }
        )
        fireEvent.click(screen.getByRole("button", { name: /generate/i }))
        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                /No Mercado Livre affiliate link is configured/i
            )
        )
        expect(screen.queryByRole("link", { name: /open link/i })).toBeNull()
        vi.unstubAllGlobals()
    })

    it("uses the same field for Hotmart and returns only its saved Hotlink", async () => {
        const hotmartLink = "https://go.hotmart.com/ISSUED"
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                success: true,
                data: { affiliateUrl: hotmartLink },
            }),
        })
        vi.stubGlobal("fetch", fetchMock)
        const { default: Page } = await import("@/app/[locale]/affiliates/page")
        render(React.createElement(Page))
        const input = screen.getByLabelText(
            "Amazon, Mercado Livre, or Hotmart product URL"
        )
        fireEvent.change(input, {
            target: {
                value: "https://hotmart.com/pt-br/products/example-course",
            },
        })
        fireEvent.click(screen.getByRole("button", { name: /generate/i }))

        await waitFor(() =>
            expect(screen.getByText(hotmartLink)).toBeInTheDocument()
        )
        expect(fetchMock).toHaveBeenCalledWith(
            "/api/affiliates/hotmart",
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({
                    url: "https://hotmart.com/pt-br/products/example-course",
                }),
            })
        )
        vi.unstubAllGlobals()
    })
})
