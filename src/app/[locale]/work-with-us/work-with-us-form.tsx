"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, CheckCircle } from "lucide-react"
import type { Locale } from "@/lib/i18n"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_LENGTH = 2000

interface WorkWithUsFormProps {
    locale: Locale
    initialPosition?: string
}

const WorkWithUsForm = ({
    locale,
    initialPosition = "",
}: WorkWithUsFormProps) => {
    const t = useTranslations("workWithUs")
    const positions = t.raw("positions.items") as Array<{
        id: string
        title: string
    }>

    const [name, setName] = useState("")
    const [email, setEmail] = useState("")
    const [position, setPosition] = useState(initialPosition)
    const [portfolio, setPortfolio] = useState("")
    const [rate, setRate] = useState("")
    const [message, setMessage] = useState("")
    const [status, setStatus] = useState<"idle" | "submitting" | "success">(
        "idle"
    )
    const [error, setError] = useState("")

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        setError("")

        if (
            !name.trim() ||
            !email.trim() ||
            !position ||
            !portfolio.trim() ||
            !rate.trim() ||
            !message.trim()
        ) {
            setError(t("form.requiredFields"))
            return
        }
        if (!EMAIL_PATTERN.test(email.trim())) {
            setError(t("form.invalidEmail"))
            return
        }

        setStatus("submitting")
        try {
            const response = await fetch("/api/work-with-us", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: name.trim(),
                    email: email.trim(),
                    position,
                    portfolio: portfolio.trim(),
                    rate: rate.trim(),
                    message: message.trim(),
                    locale,
                }),
            })

            if (!response.ok) {
                setError(t("form.errorMessage"))
                setStatus("idle")
                return
            }
            setStatus("success")
        } catch {
            setError(t("form.errorMessage"))
            setStatus("idle")
        }
    }

    if (status === "success") {
        return (
            <div className="bg-card rounded-xl border p-8 text-center">
                <CheckCircle className="text-primary mx-auto mb-4 h-12 w-12" />
                <h3 className="mb-2 text-xl font-bold">
                    {t("form.successTitle")}
                </h3>
                <p className="text-muted-foreground text-sm">
                    {t("form.successMessage")}
                </p>
            </div>
        )
    }

    const inputClass =
        "border-input bg-background w-full rounded-lg border px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"

    return (
        <form
            onSubmit={handleSubmit}
            className="bg-card space-y-4 rounded-xl border p-6"
            noValidate
        >
            <div>
                <label
                    htmlFor="wwu-rate"
                    className="mb-1.5 block text-sm font-medium"
                >
                    {t("form.rate")} *
                </label>
                <input
                    id="wwu-rate"
                    type="text"
                    value={rate}
                    onChange={e => setRate(e.target.value)}
                    maxLength={200}
                    required
                    className={inputClass}
                />
            </div>
            <div>
                <label
                    htmlFor="wwu-name"
                    className="mb-1.5 block text-sm font-medium"
                >
                    {t("form.name")} *
                </label>
                <input
                    id="wwu-name"
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    maxLength={MAX_LENGTH}
                    required
                    className={inputClass}
                />
            </div>
            <div>
                <label
                    htmlFor="wwu-email"
                    className="mb-1.5 block text-sm font-medium"
                >
                    {t("form.email")} *
                </label>
                <input
                    id="wwu-email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    maxLength={MAX_LENGTH}
                    required
                    className={inputClass}
                />
            </div>
            <div>
                <label
                    htmlFor="wwu-position"
                    className="mb-1.5 block text-sm font-medium"
                >
                    {t("form.position")} *
                </label>
                <select
                    id="wwu-position"
                    value={position}
                    onChange={e => setPosition(e.target.value)}
                    required
                    className={inputClass}
                >
                    <option value="">{t("form.selectPosition")}</option>
                    {positions.map(item => (
                        <option key={item.id} value={item.id}>
                            {item.title}
                        </option>
                    ))}
                </select>
            </div>
            <div>
                <label
                    htmlFor="wwu-portfolio"
                    className="mb-1.5 block text-sm font-medium"
                >
                    {t("form.portfolio")}
                </label>
                <input
                    id="wwu-portfolio"
                    type="text"
                    value={portfolio}
                    onChange={e => setPortfolio(e.target.value)}
                    maxLength={MAX_LENGTH}
                    className={inputClass}
                />
            </div>
            <div>
                <label
                    htmlFor="wwu-message"
                    className="mb-1.5 block text-sm font-medium"
                >
                    {t("form.message")} *
                </label>
                <textarea
                    id="wwu-message"
                    value={message}
                    onChange={e => setMessage(e.target.value)}
                    placeholder={t("form.messagePlaceholder")}
                    maxLength={MAX_LENGTH}
                    required
                    rows={5}
                    className={inputClass}
                />
            </div>
            {error && (
                <p role="alert" className="text-destructive text-sm">
                    {error}
                </p>
            )}
            <button
                type="submit"
                disabled={status === "submitting"}
                className="bg-primary text-primary-foreground inline-flex w-full items-center justify-center gap-2 rounded-lg px-6 py-3 font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
            >
                {status === "submitting" && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                )}
                {status === "submitting"
                    ? t("form.submitting")
                    : t("form.submit")}
            </button>
        </form>
    )
}

export { WorkWithUsForm }
