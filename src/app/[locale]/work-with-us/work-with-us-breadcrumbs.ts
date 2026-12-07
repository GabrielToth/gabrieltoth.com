import { getTranslations } from "next-intl/server"
import { getLocalizedPath } from "@/lib/url-mapping"
import { type Locale } from "@/lib/i18n"

export async function getWorkWithUsBreadcrumbs(locale: Locale) {
    const base = "https://www.gabrieltoth.com"
    const t = await getTranslations({ locale, namespace: "workWithUs" })

    return [
        {
            name: t("breadcrumbs.services"),
            url: `${base}${getLocalizedPath("services", locale)}`,
        },
        {
            name: t("breadcrumbs.workWithUs"),
            url: `${base}${getLocalizedPath("work-with-us", locale)}`,
        },
    ]
}
