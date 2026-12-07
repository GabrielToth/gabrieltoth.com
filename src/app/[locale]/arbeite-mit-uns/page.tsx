import { locales } from "@/lib/i18n"
import { LocalePageProps } from "../lib/locale-page-props"
import { generateMetadata as generateWorkWithUsMetadata } from "../work-with-us/page"

export const revalidate = 3600

export { default } from "../work-with-us/page"

export async function generateMetadata(props: LocalePageProps) {
    return generateWorkWithUsMetadata(props)
}

export function generateStaticParams() {
    return locales.map(locale => ({ locale }))
}
