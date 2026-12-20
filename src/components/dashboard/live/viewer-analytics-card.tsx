"use client"

import { useTranslations } from "next-intl"

export interface ViewerAnalyticsMetrics {
    currentViewers: number
    peakViewers: number
    avgViewers: number
    totalSnapshots: number
}

interface ViewerAnalyticsCardProps {
    metrics: ViewerAnalyticsMetrics | null
}

export function ViewerAnalyticsCard({ metrics }: ViewerAnalyticsCardProps) {
    const t = useTranslations("dashboard.insights")

    return (
        <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="border-b border-border pb-3 text-sm font-semibold text-foreground">
                {t("viewer.title")}
            </h2>
            {!metrics || metrics.totalSnapshots === 0 ? (
                <p className="pt-4 text-sm text-muted-foreground">
                    {t("emptyState")}
                </p>
            ) : (
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                    <div className="rounded-lg bg-muted p-3">
                        <dt className="text-muted-foreground">
                            {t("viewer.currentViewers")}
                        </dt>
                        <dd className="mt-1 text-lg font-semibold text-foreground">
                            {metrics.currentViewers.toLocaleString()}
                        </dd>
                    </div>
                    <div className="rounded-lg bg-muted p-3">
                        <dt className="text-muted-foreground">
                            {t("viewer.peakViewers")}
                        </dt>
                        <dd className="mt-1 text-lg font-semibold text-foreground">
                            {metrics.peakViewers.toLocaleString()}
                        </dd>
                    </div>
                    <div className="rounded-lg bg-muted p-3">
                        <dt className="text-muted-foreground">
                            {t("viewer.averageViewers")}
                        </dt>
                        <dd className="mt-1 text-lg font-semibold text-foreground">
                            {metrics.avgViewers.toLocaleString()}
                        </dd>
                    </div>
                    <div className="rounded-lg bg-muted p-3">
                        <dt className="text-muted-foreground">
                            {t("viewer.samples")}
                        </dt>
                        <dd className="mt-1 text-lg font-semibold text-foreground">
                            {metrics.totalSnapshots.toLocaleString()}
                        </dd>
                    </div>
                </dl>
            )}
        </section>
    )
}
