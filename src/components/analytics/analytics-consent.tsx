"use client"

import WebVitalsReport from "@/components/analytics/web-vitals"
import {
    getStoredPrivacyConsent,
    PRIVACY_CONSENT_UPDATED_EVENT,
} from "@/lib/privacy/consent"
import { Analytics } from "@vercel/analytics/react"
import { SpeedInsights } from "@vercel/speed-insights/next"
import { useEffect, useState } from "react"

interface AnalyticsWithConsentProps {
    isProd: boolean
}

export function AnalyticsWithConsent({ isProd }: AnalyticsWithConsentProps) {
    const [analyticsAllowed, setAnalyticsAllowed] = useState(false)

    useEffect(() => {
        const syncConsent = () => {
            const stored = getStoredPrivacyConsent()
            setAnalyticsAllowed(Boolean(stored?.analytics))
        }

        syncConsent()
        window.addEventListener(PRIVACY_CONSENT_UPDATED_EVENT, syncConsent)
        return () => {
            window.removeEventListener(
                PRIVACY_CONSENT_UPDATED_EVENT,
                syncConsent
            )
        }
    }, [])

    if (!isProd || !analyticsAllowed) {
        return null
    }

    return (
        <>
            <WebVitalsReport />
            <Analytics />
            <SpeedInsights />
        </>
    )
}
