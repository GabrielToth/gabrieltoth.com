import { describe, expect, it } from "vitest"
import enPrivacy from "@/i18n/en/privacyPolicy.json"
import ptPrivacy from "@/i18n/pt-BR/privacyPolicy.json"
import esPrivacy from "@/i18n/es/privacyPolicy.json"
import dePrivacy from "@/i18n/de/privacyPolicy.json"
import frPrivacy from "@/i18n/fr/privacyPolicy.json"
import enTerms from "@/i18n/en/termsOfService.json"
import ptTerms from "@/i18n/pt-BR/termsOfService.json"
import esTerms from "@/i18n/es/termsOfService.json"
import deTerms from "@/i18n/de/termsOfService.json"
import frTerms from "@/i18n/fr/termsOfService.json"

const requestedScopes = [
    "user.info.basic",
    "user.info.profile",
    "user.info.stats",
    "video.list",
    "video.publish",
    "video.upload",
]

describe("TikTok API compliance policies", () => {
    const locales = [
        { locale: "en", privacy: enPrivacy, terms: enTerms },
        { locale: "pt-BR", privacy: ptPrivacy, terms: ptTerms },
        { locale: "es", privacy: esPrivacy, terms: esTerms },
        { locale: "de", privacy: dePrivacy, terms: deTerms },
        { locale: "fr", privacy: frPrivacy, terms: frTerms },
    ]

    for (const { locale, privacy, terms } of locales) {
        describe(`Locale: ${locale}`, () => {
            it("discloses TikTok scopes and data handling in the Privacy Policy", () => {
                const sections = privacy.sections as Array<{
                    title: string
                    content: string
                }>
                const tiktokSection = sections.find(section =>
                    section.title.includes("TikTok")
                )

                expect(tiktokSection).toBeDefined()
                for (const scope of requestedScopes) {
                    expect(tiktokSection?.content).toContain(scope)
                }
                expect(tiktokSection?.content).toContain(
                    "contato@gabrieltoth.com"
                )
            })

            it("discloses TikTok terms and user publishing responsibilities", () => {
                const tiktokSection = terms.sections.tiktokApi

                expect(tiktokSection).toBeDefined()
                expect(tiktokSection?.text).toContain(
                    "https://www.tiktok.com/legal/page/global/terms-of-service/en"
                )
                expect(tiktokSection?.text).toContain(
                    "https://www.tiktok.com/legal/page/global/developer-terms-of-service/en"
                )
                for (const scope of requestedScopes) {
                    expect(tiktokSection?.text).toContain(scope)
                }
            })
        })
    }
})
