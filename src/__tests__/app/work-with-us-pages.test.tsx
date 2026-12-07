import { describe, expect, it, vi } from "vitest"

vi.mock("next-intl/server", () => ({
    getTranslations: vi.fn(async () => {
        const t = ((key: string) => key) as ((key: string) => string) & {
            raw: (key: string) => unknown
        }
        t.raw = (key: string) => {
            if (key === "faqs") return []
            return {}
        }
        return t
    }),
}))

vi.mock("@/lib/seo", () => ({
    generateSeoConfig: vi.fn(() => ({ title: "Work With Us" })),
}))

describe("work-with-us pages", () => {
    it("imports the canonical page and its helpers", async () => {
        const modules = await Promise.all([
            import("@/app/[locale]/work-with-us/page"),
            import("@/app/[locale]/work-with-us/work-with-us-metadata"),
            import("@/app/[locale]/work-with-us/work-with-us-structured"),
            import("@/app/[locale]/work-with-us/work-with-us-breadcrumbs"),
            import("@/app/[locale]/work-with-us/work-with-us-types"),
        ])
        modules.forEach(mod => expect(mod).toBeTruthy())
    })

    it("builds structured data with breadcrumbs", async () => {
        const { buildWorkWithUsStructured } =
            await import("@/app/[locale]/work-with-us/work-with-us-structured")
        const result = await buildWorkWithUsStructured("en")
        expect(result.breadcrumbs).toHaveLength(2)
        expect(result.breadcrumbs[1]?.url).toContain("/en/work-with-us")
        expect(result.faqs).toEqual([])
    })

    it("localizes breadcrumb urls per locale", async () => {
        const { getWorkWithUsBreadcrumbs } =
            await import("@/app/[locale]/work-with-us/work-with-us-breadcrumbs")
        const breadcrumbs = await getWorkWithUsBreadcrumbs("pt-BR")
        expect(breadcrumbs[1]?.url).toContain("/pt-BR/trabalhe-conosco")
    })

    it("re-exports the canonical page from localized slug routes", async () => {
        const aliases = await Promise.all([
            import("@/app/[locale]/trabalhe-conosco/page"),
            import("@/app/[locale]/trabaja-con-nosotros/page"),
            import("@/app/[locale]/arbeite-mit-uns/page"),
            import("@/app/[locale]/travaillez-avec-nous/page"),
        ])
        aliases.forEach(mod => {
            expect(mod.default).toBeTypeOf("function")
            expect(mod.generateMetadata).toBeTypeOf("function")
        })
    })

    it("generates metadata for the page", async () => {
        const { generateMetadata } =
            await import("@/app/[locale]/work-with-us/work-with-us-metadata")
        const metadata = await generateMetadata({
            params: Promise.resolve({ locale: "en" }),
        })
        expect(metadata).toBeTruthy()
    })
})
