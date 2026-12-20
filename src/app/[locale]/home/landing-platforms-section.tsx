"use client"

import { useTranslations } from "next-intl"

export default function LandingPlatformsSection() {
    const t = useTranslations("landing")
    const platforms = t.raw("platforms.items") as Array<{
        name: string
        description: string
    }>

    return (
        <section className="py-14 px-4 bg-muted dark:bg-card">
            <div className="max-w-6xl mx-auto">
                <h2 className="text-3xl sm:text-4xl font-bold text-center text-foreground mb-3">
                    {t("platforms.title")}
                </h2>
                <p className="text-center text-muted-foreground mb-10 text-base sm:text-lg">
                    {t("platforms.description")}
                </p>

                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {platforms.map((platform, index) => (
                        <div
                            key={index}
                            className="p-5 bg-card dark:bg-background rounded-lg border border-border hover:border-primary transition-colors"
                        >
                            <h3 className="text-lg font-semibold text-foreground mb-1.5">
                                {platform.name}
                            </h3>
                            <p className="text-muted-foreground dark:text-muted-foreground">
                                {platform.description}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    )
}
