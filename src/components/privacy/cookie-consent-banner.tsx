"use client"

import {
    getStoredPrivacyConsent,
    OPEN_COOKIE_PREFERENCES_EVENT,
    savePrivacyConsent,
} from "@/lib/privacy/consent"
import { useTranslations } from "next-intl"
import Link from "next/link"
import { useLocale } from "next-intl"
import { useEffect, useState } from "react"

export function CookieConsentBanner() {
    const t = useTranslations("cookieConsent")
    const locale = useLocale()
    const [visible, setVisible] = useState(false)
    const [showDetails, setShowDetails] = useState(false)
    const [analyticsEnabled, setAnalyticsEnabled] = useState(false)

    useEffect(() => {
        const stored = getStoredPrivacyConsent()
        if (!stored) {
            setVisible(true)
        } else {
            setAnalyticsEnabled(stored.analytics)
        }

        const handleOpenPreferences = () => {
            const current = getStoredPrivacyConsent()
            setAnalyticsEnabled(Boolean(current?.analytics))
            setShowDetails(true)
            setVisible(true)
        }

        window.addEventListener(
            OPEN_COOKIE_PREFERENCES_EVENT,
            handleOpenPreferences
        )
        return () => {
            window.removeEventListener(
                OPEN_COOKIE_PREFERENCES_EVENT,
                handleOpenPreferences
            )
        }
    }, [])

    if (!visible) {
        return null
    }

    const handleAcceptAll = () => {
        savePrivacyConsent(true)
        setAnalyticsEnabled(true)
        setVisible(false)
        setShowDetails(false)
    }

    const handleRejectNonEssential = () => {
        savePrivacyConsent(false)
        setAnalyticsEnabled(false)
        setVisible(false)
        setShowDetails(false)
    }

    const handleSavePreferences = () => {
        savePrivacyConsent(analyticsEnabled)
        setVisible(false)
        setShowDetails(false)
    }

    const privacyHref = `/${locale}/privacy-policy`

    return (
        <aside
            aria-label={t("title")}
            className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-3xl rounded-xl border border-border bg-background/95 p-4 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/85"
        >
            <div className="flex flex-col gap-3">
                <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-foreground">
                        {t("title")}
                    </h2>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                        {t("description")}{" "}
                        <Link
                            href={privacyHref}
                            className="underline underline-offset-2 hover:text-foreground"
                        >
                            {t("privacyLink")}
                        </Link>
                    </p>
                </div>

                {showDetails && (
                    <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <p className="font-medium text-foreground">
                                    {t("essentialTitle")}
                                </p>
                                <p className="text-muted-foreground">
                                    {t("essentialDescription")}
                                </p>
                            </div>
                            <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                {t("alwaysActive")}
                            </span>
                        </div>

                        <label className="flex cursor-pointer items-start justify-between gap-3 pt-1">
                            <div>
                                <p className="font-medium text-foreground">
                                    {t("analyticsTitle")}
                                </p>
                                <p className="text-muted-foreground">
                                    {t("analyticsDescription")}
                                </p>
                            </div>
                            <input
                                type="checkbox"
                                checked={analyticsEnabled}
                                onChange={e =>
                                    setAnalyticsEnabled(e.target.checked)
                                }
                                className="mt-0.5 h-4 w-4 accent-primary"
                            />
                        </label>
                    </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                        type="button"
                        onClick={() => setShowDetails(prev => !prev)}
                        className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                    >
                        {showDetails ? t("hideDetails") : t("customize")}
                    </button>
                    <button
                        type="button"
                        onClick={handleRejectNonEssential}
                        className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                    >
                        {t("rejectNonEssential")}
                    </button>
                    {showDetails ? (
                        <button
                            type="button"
                            onClick={handleSavePreferences}
                            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                        >
                            {t("savePreferences")}
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={handleAcceptAll}
                            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                        >
                            {t("acceptAll")}
                        </button>
                    )}
                </div>
            </div>
        </aside>
    )
}
