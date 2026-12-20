"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useTranslations } from "next-intl"
import React from "react"

/**
 * SocialChannel type definition
 */
export interface SocialChannel {
    id: string
    platform: "facebook" | "instagram" | "twitter" | "tiktok" | "linkedin"
    accountId: string
    accountName: string
    isConnected: boolean
    connectedAt?: Date
}

/**
 * GraphData type definition
 */
export interface GraphData {
    date: string
    followers?: number
    views?: number | null
    channel: string
}

/**
 * ChannelGraphsProps
 */
export interface ChannelGraphsProps {
    channels: SocialChannel[]
    data: GraphData[]
    isLoading?: boolean
    error?: string | null
    onRetry?: () => void
}

/**
 * ChannelGraphs Component
 * Display performance graphs per channel
 *
 * Features:
 * - Display line or bar charts for performance trends
 * - Separate graphs for each social channel
 * - Show data points for: Followers, Engagement, Reach, Impressions
 * - Clear axes labels and legend
 * - Responsive design
 *
 * Note: This component uses a simple table-based visualization.
 * For advanced charting with Recharts, install: npm install recharts
 */
export const ChannelGraphs: React.FC<ChannelGraphsProps> = ({
    data,
    isLoading = false,
    error = null,
    onRetry,
}) => {
    const t = useTranslations("dashboard.insights")
    // Loading skeleton
    if (isLoading) {
        return (
            <div className="space-y-4">
                {[1, 2].map(i => (
                    <div
                        key={i}
                        className="h-64 animate-pulse rounded-lg bg-accent"
                    />
                ))}
            </div>
        )
    }

    // Error state
    if (error) {
        return (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4">
                <p className="text-sm text-red-800">{error}</p>
                {onRetry && (
                    <Button
                        onClick={onRetry}
                        variant="outline"
                        size="sm"
                        className="mt-2"
                    >
                        {t("retry")}
                    </Button>
                )}
            </div>
        )
    }

    // Empty state
    if (data.length === 0) {
        return (
            <div className="rounded-lg border border-border bg-muted p-8 text-center">
                <p className="text-sm text-muted-foreground">
                    {t("noGraphData")}
                </p>
            </div>
        )
    }

    const latest = data[data.length - 1]

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-lg">
                    {t("channelPerformance")}
                </CardTitle>
            </CardHeader>
            <CardContent>
                <dl className="mb-4 grid grid-cols-2 gap-3">
                    <div className="rounded-lg bg-primary/5 p-3">
                        <dt className="text-xs text-muted-foreground">
                            {t("metrics.followers")}
                        </dt>
                        <dd className="mt-1 text-lg font-semibold text-foreground">
                            {(latest.followers ?? 0).toLocaleString()}
                        </dd>
                    </div>
                    {latest.views != null && (
                        <div className="rounded-lg bg-primary/5 p-3">
                            <dt className="text-xs text-muted-foreground">
                                {t("metrics.views")}
                            </dt>
                            <dd className="mt-1 text-lg font-semibold text-foreground">
                                {latest.views.toLocaleString()}
                            </dd>
                        </div>
                    )}
                </dl>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="border-b border-border">
                                <th className="px-3 py-2 text-left font-medium text-foreground">
                                    {t("date")}
                                </th>
                                <th className="px-3 py-2 text-right font-medium text-foreground">
                                    {t("metrics.followers")}
                                </th>
                                {data.some(point => point.views != null) && (
                                    <th className="px-3 py-2 text-right font-medium text-foreground">
                                        {t("metrics.views")}
                                    </th>
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {data
                                .slice(-7)
                                .reverse()
                                .map(row => (
                                    <tr
                                        key={`${row.date}-${row.channel}`}
                                        className="border-b border-border/60"
                                    >
                                        <td className="px-3 py-2 text-foreground">
                                            {row.date}
                                        </td>
                                        <td className="px-3 py-2 text-right text-foreground">
                                            {(
                                                row.followers ?? 0
                                            ).toLocaleString()}
                                        </td>
                                        {data.some(
                                            point => point.views != null
                                        ) && (
                                            <td className="px-3 py-2 text-right text-foreground">
                                                {row.views?.toLocaleString() ??
                                                    "—"}
                                            </td>
                                        )}
                                    </tr>
                                ))}
                        </tbody>
                    </table>
                </div>
            </CardContent>
        </Card>
    )
}

export default ChannelGraphs
