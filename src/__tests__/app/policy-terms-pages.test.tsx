import enTerms from "@/i18n/en/termsOfService.json"
import enPrivacy from "@/i18n/en/privacyPolicy.json"
import { describe, expect, it } from "vitest"

describe("policy and terms app pages imports", () => {
    it("imports privacy-policy and modules", async () => {
        const mods = await Promise.all([
            import("@/app/[locale]/privacy-policy/page"),
            import("@/app/[locale]/privacy-policy/privacy-policy-metadata"),
            import("@/app/[locale]/privacy-policy/privacy-policy-structured"),
        ])
        expect(mods.length).toBe(3)
    })

    it("imports terms-of-service and modules", async () => {
        const mods = await Promise.all([
            import("@/app/[locale]/terms-of-service/page"),
            import("@/app/[locale]/terms-of-service/terms-of-service-metadata"),
            import("@/app/[locale]/terms-of-service/terms-of-service-structured"),
            import("@/app/[locale]/terms-of-service/terms-of-service-types"),
        ])
        expect(mods.length).toBe(4)
    })

    it("exposes the X (Twitter) API legal sections", () => {
        expect(enTerms.sections.xApi.title).toContain("X (Twitter)")
        expect(enTerms.sections.xApi.text).toContain(
            "https://x.com/settings/connected_apps"
        )

        const privacySections = enPrivacy.sections as Array<{
            title: string
            content: string
        }>
        const xSection = privacySections.find(section =>
            section.title.includes("X (Twitter)")
        )
        expect(xSection?.content).toContain(
            "https://x.com/settings/connected_apps"
        )
    })
})
