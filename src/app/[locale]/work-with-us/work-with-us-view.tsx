"use client"

import { useTranslations } from "next-intl"
import {
    ArrowRight,
    Check,
    Clock,
    CreditCard,
    Globe,
    TrendingUp,
    Users,
    Wrench,
} from "lucide-react"
import WhatsAppButton from "@/components/ui/whatsapp-button"
import { WorkWithUsForm } from "./work-with-us-form"
import type { Locale } from "@/lib/i18n"

const WHATSAPP_PHONE = "5511993313606"

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
    Globe,
    Clock,
    CreditCard,
    TrendingUp,
    Wrench,
    Users,
}

interface WorkWithUsViewProps {
    locale: Locale
}

const HeroSection = ({ locale }: { locale: Locale }) => {
    const t = useTranslations("workWithUs")
    const stats = t.raw("hero.stats") as Array<{
        number: string
        label: string
    }>

    return (
        <section className="relative overflow-hidden pt-28 pb-16 md:pt-36 md:pb-24">
            <div className="from-primary/10 absolute inset-0 bg-gradient-to-b to-transparent" />
            <div className="relative container mx-auto px-4 text-center">
                <span className="bg-primary/10 text-primary mb-6 inline-block rounded-full px-4 py-1.5 text-sm font-medium">
                    {t("hero.badge")}
                </span>
                <h1 className="mb-4 text-4xl font-bold tracking-tight md:text-6xl">
                    {t("hero.title")}
                </h1>
                <p className="text-muted-foreground mx-auto mb-8 max-w-2xl text-lg">
                    {t("hero.subtitle")}
                </p>
                <a
                    href={`/${locale}/work-with-us#positions`}
                    className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-6 py-3 font-medium transition-opacity hover:opacity-90"
                >
                    {t("hero.cta")}
                    <ArrowRight className="h-4 w-4" />
                </a>
                <div className="mx-auto mt-12 grid max-w-3xl grid-cols-3 gap-6">
                    {stats.map(stat => (
                        <div key={stat.label}>
                            <div className="text-2xl font-bold md:text-3xl">
                                {stat.number}
                            </div>
                            <div className="text-muted-foreground text-sm">
                                {stat.label}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    )
}

const PositionsSection = () => {
    const t = useTranslations("workWithUs")
    const items = t.raw("positions.items") as Array<{
        id: string
        title: string
        type: string
        description: string
        requirements: string[]
    }>

    return (
        <section id="positions" className="container mx-auto px-4 py-16">
            <div className="mb-12 text-center">
                <h2 className="mb-3 text-3xl font-bold md:text-4xl">
                    {t("positions.title")}
                </h2>
                <p className="text-muted-foreground mx-auto max-w-2xl">
                    {t("positions.subtitle")}
                </p>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
                {items.map(item => (
                    <div
                        key={item.id}
                        className="bg-card rounded-xl border p-6 transition-shadow hover:shadow-lg"
                    >
                        <div className="mb-2 flex items-center justify-between gap-3">
                            <h3 className="text-xl font-semibold">
                                {item.title}
                            </h3>
                            <span className="bg-primary/10 text-primary shrink-0 rounded-full px-3 py-1 text-xs font-medium">
                                {item.type}
                            </span>
                        </div>
                        <p className="text-muted-foreground mb-4 text-sm">
                            {item.description}
                        </p>
                        <ul className="mb-6 space-y-2">
                            {item.requirements.map(req => (
                                <li
                                    key={req}
                                    className="flex items-start gap-2 text-sm"
                                >
                                    <Check className="text-primary mt-0.5 h-4 w-4 shrink-0" />
                                    <span>{req}</span>
                                </li>
                            ))}
                        </ul>
                        <a
                            href="#apply"
                            className="border-primary text-primary hover:bg-primary hover:text-primary-foreground inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors"
                        >
                            {t("positions.applyButton")}
                            <ArrowRight className="h-4 w-4" />
                        </a>
                    </div>
                ))}
            </div>
        </section>
    )
}

const HowItWorksSection = () => {
    const t = useTranslations("workWithUs")
    const steps = t.raw("howItWorks.steps") as Array<{
        title: string
        description: string
    }>

    return (
        <section className="bg-muted/30 py-16">
            <div className="container mx-auto px-4">
                <div className="mb-12 text-center">
                    <h2 className="mb-3 text-3xl font-bold md:text-4xl">
                        {t("howItWorks.title")}
                    </h2>
                    <p className="text-muted-foreground mx-auto max-w-2xl">
                        {t("howItWorks.subtitle")}
                    </p>
                </div>
                <div className="grid gap-6 md:grid-cols-4">
                    {steps.map((step, index) => (
                        <div key={step.title} className="text-center">
                            <div className="bg-primary text-primary-foreground mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full text-lg font-bold">
                                {index + 1}
                            </div>
                            <h3 className="mb-2 text-lg font-semibold">
                                {step.title}
                            </h3>
                            <p className="text-muted-foreground text-sm">
                                {step.description}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    )
}

const BenefitsSection = () => {
    const t = useTranslations("workWithUs")
    const items = t.raw("benefits.items") as Array<{
        title: string
        description: string
        iconName: string
    }>

    return (
        <section className="container mx-auto px-4 py-16">
            <div className="mb-12 text-center">
                <h2 className="mb-3 text-3xl font-bold md:text-4xl">
                    {t("benefits.title")}
                </h2>
                <p className="text-muted-foreground mx-auto max-w-2xl">
                    {t("benefits.subtitle")}
                </p>
            </div>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {items.map(item => {
                    const Icon = iconMap[item.iconName] ?? Users
                    return (
                        <div
                            key={item.title}
                            className="bg-card rounded-xl border p-6"
                        >
                            <div className="bg-primary/10 text-primary mb-4 flex h-12 w-12 items-center justify-center rounded-lg">
                                <Icon className="h-6 w-6" />
                            </div>
                            <h3 className="mb-2 text-lg font-semibold">
                                {item.title}
                            </h3>
                            <p className="text-muted-foreground text-sm">
                                {item.description}
                            </p>
                        </div>
                    )
                })}
            </div>
        </section>
    )
}

const ApplySection = ({ locale }: { locale: Locale }) => {
    const t = useTranslations("workWithUs")

    return (
        <section id="apply" className="bg-muted/30 py-16">
            <div className="container mx-auto px-4">
                <div className="grid gap-8 lg:grid-cols-2">
                    <div>
                        <h2 className="mb-3 text-3xl font-bold md:text-4xl">
                            {t("form.title")}
                        </h2>
                        <p className="text-muted-foreground mb-6">
                            {t("form.subtitle")}
                        </p>
                        <WorkWithUsForm locale={locale} />
                    </div>
                    <div className="flex flex-col justify-center">
                        <div className="bg-card rounded-xl border p-8 text-center">
                            <h3 className="mb-3 text-2xl font-bold">
                                {t("whatsapp.title")}
                            </h3>
                            <p className="text-muted-foreground mb-6">
                                {t("whatsapp.description")}
                            </p>
                            <WhatsAppButton
                                phoneNumber={WHATSAPP_PHONE}
                                message={t("whatsapp.template")}
                                className="mx-auto"
                            >
                                {t("whatsapp.button")}
                            </WhatsAppButton>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    )
}

const FaqSection = () => {
    const t = useTranslations("workWithUs")
    const faqs = t.raw("faqs") as Array<{ question: string; answer: string }>

    return (
        <section className="container mx-auto px-4 py-16">
            <div className="mx-auto max-w-3xl space-y-4">
                {faqs.map(faq => (
                    <details
                        key={faq.question}
                        className="bg-card rounded-xl border p-5"
                    >
                        <summary className="cursor-pointer font-semibold">
                            {faq.question}
                        </summary>
                        <p className="text-muted-foreground mt-3 text-sm">
                            {faq.answer}
                        </p>
                    </details>
                ))}
            </div>
        </section>
    )
}

const WorkWithUsView = ({ locale }: WorkWithUsViewProps) => (
    <>
        <HeroSection locale={locale} />
        <PositionsSection />
        <HowItWorksSection />
        <BenefitsSection />
        <ApplySection locale={locale} />
        <FaqSection />
    </>
)

export default WorkWithUsView
