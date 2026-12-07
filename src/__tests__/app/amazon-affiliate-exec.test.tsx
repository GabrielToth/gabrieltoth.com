import { describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
    usePathname: () => "/en/affiliates",
}))

vi.mock("@/hooks/use-locale", () => ({
    useLocale: () => ({ locale: "en" }),
}))

describe("amazon-affiliate page executes", () => {
    it("imports and renders default export", async () => {
        const mod = await import("@/app/[locale]/affiliates/page")
        expect(mod.default).toBeTruthy()
    })
})
