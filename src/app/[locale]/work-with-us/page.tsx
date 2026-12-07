import { PageProps } from "@/app/[locale]/work-with-us/work-with-us-types"
import Footer from "@/components/layout/footer"
import StructuredData from "@/components/seo/structured-data"
import Breadcrumbs from "@/components/ui/breadcrumbs"
import { generateMetadata } from "./work-with-us-metadata"
import WorkWithUsView from "./work-with-us-view"

import { buildWorkWithUsStructured } from "./work-with-us-structured"

export { generateMetadata }

export default async function WorkWithUsPage({ params }: PageProps) {
    const { locale } = await params
    const { jobStructuredData, faqs, breadcrumbs } =
        await buildWorkWithUsStructured(locale)

    return (
        <>
            <StructuredData
                locale={locale}
                type="all"
                customData={jobStructuredData}
                breadcrumbs={breadcrumbs}
                faqs={faqs}
            />

            <main className="min-h-screen bg-card dark:bg-background">
                <div className="container mx-auto px-4 py-8">
                    <Breadcrumbs
                        items={breadcrumbs.map((item, index) => ({
                            name: item.name,
                            href: item.url,
                            current: index === breadcrumbs.length - 1,
                        }))}
                        hideHome={true}
                        className="mb-6"
                    />
                </div>
                <WorkWithUsView locale={locale} />
                <Footer locale={locale} />
            </main>
        </>
    )
}

export const revalidate = 3600
