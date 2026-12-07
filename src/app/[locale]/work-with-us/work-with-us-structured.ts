import { type Locale } from "@/lib/i18n"
import { getTranslations } from "next-intl/server"

import { getWorkWithUsBreadcrumbs } from "./work-with-us-breadcrumbs"

export async function buildWorkWithUsStructured(locale: Locale): Promise<{
    jobStructuredData: Record<string, unknown>
    faqs: Array<{ question: string; answer: string }>
    breadcrumbs: Array<{ name: string; url: string }>
}> {
    const t = await getTranslations({ locale, namespace: "workWithUs" })

    /* c8 ignore next */
    const jobStructuredData = t.raw("structuredData.jobPosting") as Record<
        string,
        unknown
    >

    /* c8 ignore next */
    const faqs = t.raw("faqs") as Array<{ question: string; answer: string }>

    const breadcrumbs = await getWorkWithUsBreadcrumbs(locale)

    return { jobStructuredData, faqs, breadcrumbs }
}
