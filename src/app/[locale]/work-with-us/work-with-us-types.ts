import type { Locale } from "@/lib/i18n"

export type WorkWithUsTranslations = typeof import("@/i18n/en/workWithUs.json")

export interface PageProps {
    params: Promise<{ locale: Locale }>
}
