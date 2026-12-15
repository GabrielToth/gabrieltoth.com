"use client"

import { useTranslations } from "next-intl"
import { useState } from "react"
import { ChevronDown } from "lucide-react"

export default function LandingFaqSection() {
    const t = useTranslations("landing")
    const faqs = t.raw("faq.items") as Array<{
        question: string
        answer: string
    }>
    const [openIndex, setOpenIndex] = useState<number | null>(0)

    return (
        <section className="py-14 px-4 bg-card dark:bg-background">
            <div className="max-w-3xl mx-auto">
                <h2 className="text-3xl sm:text-4xl font-bold text-center text-foreground mb-10">
                    {t("faq.title")}
                </h2>

                <div className="space-y-3">
                    {faqs.map((faq, index) => (
                        <div
                            key={index}
                            className="border border-border dark:border-border rounded-lg overflow-hidden"
                        >
                            <button
                                onClick={() =>
                                    setOpenIndex(
                                        openIndex === index ? null : index
                                    )
                                }
                                className="w-full px-4 py-3 bg-muted dark:bg-card hover:bg-accent flex items-center justify-between gap-4 text-left transition-colors"
                                aria-expanded={openIndex === index}
                            >
                                <span className="font-semibold text-foreground dark:text-foreground text-left">
                                    {faq.question}
                                </span>
                                <ChevronDown
                                    aria-hidden="true"
                                    className={`h-4 w-4 shrink-0 text-primary transition-transform ${
                                        openIndex === index ? "rotate-180" : ""
                                    }`}
                                />
                            </button>
                            {openIndex === index && (
                                <div className="px-4 py-3 bg-card dark:bg-background border-t border-border">
                                    <p className="text-sm text-muted-foreground">
                                        {faq.answer}
                                    </p>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </section>
    )
}
