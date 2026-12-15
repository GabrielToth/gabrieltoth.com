"use client"

import { ViewerAnalyticsCard } from "@/components/dashboard/live/viewer-analytics-card"
import { InsightsContainer } from "@/components/insights/InsightsContainer"
import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"
import { TutorialLauncher } from "@/components/tutorial/tutorial-launcher"

export default function InsightsPage() {
    const t = useTranslations("dashboard.insights")
    const [viewerMetrics, setViewerMetrics] = useState<{
        currentViewers: number
        peakViewers: number
        avgViewers: number
        totalSnapshots: number
    } | null>(null)

    useEffect(() => {
        async function loadLiveMetrics() {
            try {
                const res = await fetch("/api/live/metrics")
                if (res.ok) {
                    const json = await res.json()
                    if (json.success && json.data) {
                        setViewerMetrics(json.data)
                    }
                }
            } catch (err) {
                console.error(
                    "Failed to load live metrics in InsightsPage",
                    err
                )
            }
        }
        loadLiveMetrics()
    }, [])

    return (
        <div className="space-y-6">
            <div className="flex items-start justify-between">
                <div>
                    <h1 className="text-3xl font-bold text-foreground">
                        {t("title")}
                    </h1>
                    <p className="mt-2 text-muted-foreground">
                        {t("description")}
                    </p>
                </div>
                <TutorialLauncher category="insights" />
            </div>

            {/* Viewer Analytics (Viewer Retention & Chat Retention) */}
            <ViewerAnalyticsCard metrics={viewerMetrics} />

            {/* General Insights */}
            <InsightsContainer />
        </div>
    )
}
