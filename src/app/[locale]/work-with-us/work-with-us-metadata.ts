import { defaultLocale, locales, type Locale } from "@/lib/i18n"
import { generateSeoConfig } from "@/lib/seo"
import { type Metadata } from "next"
import { getTranslations } from "next-intl/server"

interface PageProps {
    params: Promise<{ locale: string }>
}

export async function generateMetadata({
    params,
}: PageProps): Promise<Metadata> {
    const { locale: localeParam } = await params

    let locale: Locale = defaultLocale
    if (
        localeParam &&
        typeof localeParam === "string" &&
        locales.includes(localeParam as Locale)
    ) {
        locale = localeParam as Locale
    }

    const t = await getTranslations({ locale, namespace: "workWithUs" })

    return generateSeoConfig({
        locale,
        path: "/work-with-us",
        title: t("seo.title"),
        description: t("seo.description"),
        keywords: t("seo.keywords")
            .split(",")
            .map(keyword => keyword.trim()),
        ogImage: "https://www.gabrieltoth.com/og-image-work-with-us.jpg",
    })
}
