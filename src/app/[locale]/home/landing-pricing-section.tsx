"use client"

import { useTranslations } from "next-intl"
import Link from "next/link"
import { Check } from "lucide-react"

interface LandingPricingSectionProps {
    locale: string
}

export default function LandingPricingSection({
    locale,
}: LandingPricingSectionProps) {
    const t = useTranslations("landing")
    const plans = t.raw("pricing.plans") as Array<{
        name: string
        price: string
        description: string
        features: string[]
        popular?: boolean
    }>

    return (
        <section className="py-14 px-4 bg-muted dark:bg-card">
            <div className="max-w-6xl mx-auto">
                <h2 className="text-3xl sm:text-4xl font-bold text-center text-foreground mb-3">
                    {t("pricing.title")}
                </h2>
                <p className="text-center text-muted-foreground mb-10 text-base sm:text-lg">
                    {t("pricing.description")}
                </p>

                <div className="grid md:grid-cols-3 gap-4">
                    {plans.map((plan, index) => (
                        <div
                            key={index}
                            className={`rounded-lg overflow-hidden transition-shadow hover:shadow-md ${
                                plan.popular
                                    ? "ring-2 ring-ring"
                                    : "border border-border dark:border-border"
                            } ${
                                plan.popular
                                    ? "bg-card dark:bg-background"
                                    : "bg-card dark:bg-background"
                            }`}
                        >
                            {plan.popular && (
                                <div className="bg-primary text-primary-foreground text-center py-2 font-semibold">
                                    {t("pricing.popularTag")}
                                </div>
                            )}
                            <div className="p-5 sm:p-6">
                                <h3 className="text-xl font-bold text-foreground mb-2">
                                    {plan.name}
                                </h3>
                                <p className="text-muted-foreground mb-3">
                                    {plan.description}
                                </p>
                                <div className="mb-4">
                                    <span className="text-3xl font-bold text-foreground">
                                        {plan.price}
                                    </span>
                                </div>
                                <ul className="space-y-2 mb-6">
                                    {plan.features.map((feature, fIndex) => (
                                        <li
                                            key={fIndex}
                                            className="flex items-start text-sm text-muted-foreground"
                                        >
                                            <Check
                                                className="mt-0.5 mr-2 h-4 w-4 shrink-0 text-primary"
                                                aria-hidden="true"
                                            />
                                            {feature}
                                        </li>
                                    ))}
                                </ul>
                                <Link
                                    href={`/${locale}/login`}
                                    className={`w-full py-3 rounded-full font-semibold transition-colors text-center block ${
                                        plan.popular
                                            ? "bg-primary hover:bg-primary text-primary-foreground"
                                            : "bg-muted hover:bg-accent dark:bg-card dark:hover:bg-accent text-foreground dark:text-foreground"
                                    }`}
                                >
                                    {t("hero.cta")}
                                </Link>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    )
}
