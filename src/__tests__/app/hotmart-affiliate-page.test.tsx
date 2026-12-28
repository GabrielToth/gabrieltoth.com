import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/use-locale", () => ({
    useLocale: () => ({ locale: "en" }),
}))

describe("hotmart lookup on the affiliates page", () => {
    beforeEach(() => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    success: true,
                    data: {
                        affiliateUrl: "https://go.hotmart.com/ISSUED",
                        source: "operator_allowlist",
                    },
                }),
            })
        )
    })

    it("posts only the product url and shows the stored Hotlink", async () => {
        const mod = await import("@/app/[locale]/affiliates/page")
        render(React.createElement(mod.default))

        fireEvent.change(screen.getByRole("textbox"), {
            target: {
                value: "https://hotmart.com/pt-br/products/example-course",
            },
        })
        fireEvent.click(screen.getByRole("button", { name: "Generate" }))

        await waitFor(() => {
            expect(
                screen.getByText("https://go.hotmart.com/ISSUED")
            ).toBeInTheDocument()
        })
        expect(fetch).toHaveBeenCalledWith(
            "/api/affiliates/hotmart",
            expect.objectContaining({
                method: "POST",
                body: JSON.stringify({
                    url: "https://hotmart.com/pt-br/products/example-course",
                }),
            })
        )
    })

    it("shows not-found and not-configured states", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: false,
                status: 404,
                json: async () => ({ success: false, code: "not_found" }),
            })
        )
        const mod = await import("@/app/[locale]/affiliates/page")
        const view = render(React.createElement(mod.default))
        fireEvent.change(screen.getByRole("textbox"), {
            target: {
                value: "https://hotmart.com/pt-br/products/example-course",
            },
        })
        fireEvent.click(screen.getByRole("button", { name: "Generate" }))
        expect(
            await screen.findByText(/No saved Hotmart Hotlink/i)
        ).toBeInTheDocument()

        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({
                ok: false,
                status: 503,
                json: async () => ({
                    success: false,
                    code: "not_configured",
                }),
            })
        )
        view.unmount()
        render(React.createElement(mod.default))
        fireEvent.change(screen.getByRole("textbox"), {
            target: {
                value: "https://hotmart.com/pt-br/products/example-course",
            },
        })
        fireEvent.click(screen.getByRole("button", { name: "Generate" }))
        expect(
            await screen.findByText(/No Hotmart Hotlinks are configured/i)
        ).toBeInTheDocument()
    })
})
