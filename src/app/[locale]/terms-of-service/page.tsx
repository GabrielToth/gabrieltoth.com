import Footer from "@/components/layout/footer"
import LegalContent from "@/components/legal/legal-content"
import PageHeader from "@/components/layout/page-header"
import StructuredData from "@/components/seo/structured-data"
import Breadcrumbs from "@/components/ui/breadcrumbs"
import { locales, type Locale } from "@/lib/i18n"
import { getTranslations } from "next-intl/server"
import { buildTermsOfServiceStructured } from "./terms-of-service-structured"
import { type TermsContent, type TermsSection } from "./terms-of-service-types"

interface TermsOfServicePageProps {
    params: Promise<{ locale: Locale }>
}

export { generateMetadata } from "./terms-of-service-metadata"

export function generateStaticParams() {
    return locales.map(locale => ({ locale }))
}

/**
 * Sections rendered in the legal order defined by TermsContent.
 * Optional sections (youtubeApi, tiktokApi) are skipped when absent from the locale file.
 */
const SECTION_ORDER: Array<keyof TermsContent> = [
    "acceptance",
    "services",
    "responsibilities",
    "intellectualProperty",
    "paymentTerms",
    "limitations",
    "privacy",
    "modifications",
    "termination",
    "governing",
    "contact",
    "youtubeApi",
    "tiktokApi",
]

export default async function TermsOfServicePage({
    params,
}: TermsOfServicePageProps) {
    const { locale } = await params
    const { breadcrumbs, webPageStructuredData, content } =
        await buildTermsOfServiceStructured(locale)
    const tHero = await getTranslations({
        locale,
        namespace: "termsOfServicePageHero",
    })
    const typed: TermsContent = content

    const sections = SECTION_ORDER.map(key => typed[key]).filter(
        (section): section is TermsSection =>
            typeof section === "object" &&
            section !== null &&
            typeof section.title === "string" &&
            typeof section.text === "string"
    )

    return (
        <>
            <StructuredData
                locale={locale}
                type="all"
                customData={webPageStructuredData}
                breadcrumbs={breadcrumbs}
            />

            <main className="min-h-screen bg-muted dark:bg-background">
                <PageHeader
                    eyebrow={tHero("hero.badge")}
                    title={tHero("hero.title")}
                    subtitle={tHero("hero.subtitle")}
                />

                <div className="py-12">
                    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
                        <Breadcrumbs
                            items={breadcrumbs.map(item => ({
                                name: item.name,
                                href: item.url.replace(
                                    "https://www.gabrieltoth.com",
                                    ""
                                ),
                            }))}
                            className="mb-6"
                        />

                        <div className="bg-card rounded-lg shadow-lg p-8">
                            <div className="space-y-8">
                                {sections.map((section, index) => (
                                    <section key={index}>
                                        <h2 className="text-xl font-semibold text-foreground dark:text-foreground mb-3">
                                            {section.title}
                                        </h2>
                                        <LegalContent text={section.text} />
                                    </section>
                                ))}
                            </div>

                            <div className="mt-12 pt-8 border-t border-border dark:border-border">
                                <p className="text-sm text-muted-foreground dark:text-muted-foreground text-center">
                                    {typed.lastUpdated}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </main>

            <Footer locale={locale} />
        </>
    )
}

export const revalidate = 3600
