"use client"

import { useTranslations } from "next-intl"
import { Check } from "lucide-react"

export default function LandingBenefitsSection() {
    const t = useTranslations("landing")
    const benefits = t.raw("benefits.items") as Array<{
        title: string
        description: string
    }>

    return (
        <section className="py-14 px-4 bg-card dark:bg-background">
            <div className="max-w-6xl mx-auto">
                <h2 className="text-3xl sm:text-4xl font-bold text-center text-foreground mb-10">
                    {t("benefits.title")}
                </h2>

                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {benefits.map((benefit, index) => (
                        <div
                            key={index}
                            className="p-5 bg-muted dark:bg-card rounded-lg border-border border"
                        >
                            <div className="w-9 h-9 bg-primary rounded-full flex items-center justify-center mb-3">
                                <Check
                                    className="w-4 h-4 text-primary-foreground"
                                    aria-hidden="true"
                                />
                            </div>
                            <h3 className="text-lg font-semibold text-foreground mb-1.5">
                                {benefit.title}
                            </h3>
                            <p className="text-muted-foreground dark:text-muted-foreground">
                                {benefit.description}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    )
}
