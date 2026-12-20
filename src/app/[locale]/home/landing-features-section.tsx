"use client"

import { useTranslations } from "next-intl"

export default function LandingFeaturesSection() {
    const t = useTranslations("landing")
    const features = t.raw("features.items") as Array<{
        title: string
        description: string
    }>

    return (
        <section
            id="features"
            className="py-14 px-4 bg-card dark:bg-background"
        >
            <div className="max-w-6xl mx-auto">
                <h2 className="text-3xl sm:text-4xl font-bold text-center text-foreground mb-3">
                    {t("features.title")}
                </h2>
                <p className="text-center text-muted-foreground mb-10 text-base sm:text-lg">
                    {t("hero.description")}
                </p>

                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {features.map((feature, index) => (
                        <div
                            key={index}
                            className="p-5 bg-muted dark:bg-card rounded-lg border border-border hover:shadow-md transition-shadow"
                        >
                            <div className="w-9 h-9 bg-primary rounded-md flex items-center justify-center mb-3">
                                <span className="text-primary-foreground font-bold text-base">
                                    {index + 1}
                                </span>
                            </div>
                            <h3 className="text-lg font-semibold text-foreground mb-1.5">
                                {feature.title}
                            </h3>
                            <p className="text-muted-foreground dark:text-muted-foreground">
                                {feature.description}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    )
}
