"use client"

import { fetchChannels } from "@/lib/api"
import { useTranslations } from "next-intl"
import React, { useCallback, useEffect, useState } from "react"
import { ChannelGraphs } from "./ChannelGraphs"
import { MetricsGrid } from "./MetricsGrid"
import { TimePeriodSelector, type InsightsPeriod } from "./TimePeriodSelector"
import { Filter, Layers, LayoutGrid, SlidersHorizontal } from "lucide-react"

export interface SocialChannel {
    id: string
    platform: "facebook" | "instagram" | "twitter" | "tiktok" | "linkedin"
    accountId: string
    accountName: string
    isConnected: boolean
    connectedAt?: Date
}

export interface ChannelGroup {
    id: string
    name: string
    members?: Array<{ channel_id: string }>
}

export interface Metric {
    id: string
    name: string
    value: number
    change: number
    changePercent: number
    hasBaseline?: boolean
    icon: string
    channel?: string
}

export interface GraphData {
    date: string
    followers?: number
    engagement?: number
    reach?: number
    impressions?: number
    channel: string
}

export interface InsightsContainerProps {
    children?: React.ReactNode
}

export const InsightsContainer: React.FC<InsightsContainerProps> = ({
    children,
}) => {
    const [metrics, setMetrics] = useState<Metric[]>([])
    const [graphData, setGraphData] = useState<GraphData[]>([])
    const [availableChannels, setAvailableChannels] = useState<SocialChannel[]>(
        []
    )
    const [channelGroups, setChannelGroups] = useState<ChannelGroup[]>([])
    const [selectedPlatform, setSelectedPlatform] = useState<string>("all")
    const [selectedGroup, setSelectedGroup] = useState<string>("all")
    const [viewMode, setViewMode] = useState<"simple" | "advanced">("simple")
    const [timePeriod, setTimePeriod] = useState<InsightsPeriod>("7d")
    const [dateFrom, setDateFrom] = useState("")
    const [dateTo, setDateTo] = useState("")
    const [isLoading, setIsLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const t = useTranslations("dashboard.insights")

    const handleFetchChannelsAndGroups = useCallback(async () => {
        try {
            const data = await fetchChannels()
            setAvailableChannels(data)

            const groupRes = await fetch("/api/channel-groups")
            if (groupRes.ok) {
                const gJson = await groupRes.json()
                if (gJson.success && gJson.data) {
                    setChannelGroups(gJson.data)
                }
            }
        } catch (err) {
            console.error("Failed to fetch channels/groups:", err)
        }
    }, [])

    const handleFetchAnalytics = useCallback(async () => {
        try {
            setIsLoading(true)
            setError(null)

            const params = new URLSearchParams()
            if (timePeriod === "custom" && dateFrom && dateTo) {
                params.set("from", dateFrom)
                params.set("to", dateTo)
            } else {
                params.set(
                    "period",
                    timePeriod === "custom" ? "7d" : timePeriod
                )
            }
            if (selectedPlatform !== "all") {
                params.set("platform", selectedPlatform)
            }
            if (selectedGroup !== "all") {
                params.set("groupId", selectedGroup)
            }
            const url = `/api/platform/analytics?${params.toString()}`

            const res = await fetch(url)
            if (!res.ok) {
                throw new Error(`Analytics API returned HTTP ${res.status}`)
            }

            const json = await res.json()
            if (json.success && json.data) {
                setMetrics(json.data.simpleMetrics || [])
                setGraphData(json.data.graphData || [])
            } else {
                setMetrics([])
                setGraphData([])
            }
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Failed to fetch analytics"
            )
        } finally {
            setIsLoading(false)
        }
    }, [timePeriod, dateFrom, dateTo, selectedPlatform, selectedGroup])

    const handleTimePeriodChange = (period: "7d" | "30d" | "90d") => {
        setTimePeriod(period)
        setDateFrom("")
        setDateTo("")
    }

    const handleDateRangeChange = (from: string, to: string) => {
        setDateFrom(from)
        setDateTo(to)
        if (from && to && to >= from) {
            setTimePeriod("custom")
        }
    }

    const handleRetry = () => {
        handleFetchAnalytics()
    }

    useEffect(() => {
        handleFetchChannelsAndGroups()
    }, [handleFetchChannelsAndGroups])

    useEffect(() => {
        handleFetchAnalytics()
    }, [handleFetchAnalytics])

    if (children) {
        return <div className="space-y-6">{children}</div>
    }

    return (
        <div className="space-y-4 sm:space-y-6">
            {/* Header Controls */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-border/60 pb-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-bold text-foreground">
                        {t("containerTitle")}
                    </h1>
                    <p className="mt-1 text-xs sm:text-sm text-muted-foreground">
                        {t("subtitle")}
                    </p>
                </div>

                {/* View Mode & Filter Controls */}
                <div className="flex flex-wrap items-center gap-2">
                    {/* View Mode Toggle: Simple vs Advanced */}
                    <div className="inline-flex rounded-lg border border-border p-1 bg-card">
                        <button
                            type="button"
                            onClick={() => setViewMode("simple")}
                            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                                viewMode === "simple"
                                    ? "bg-primary text-primary-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            }`}
                        >
                            <LayoutGrid className="w-3.5 h-3.5" />
                            {t("simpleView")}
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("advanced")}
                            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                                viewMode === "advanced"
                                    ? "bg-primary text-primary-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            }`}
                        >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            {t("advancedView")}
                        </button>
                    </div>
                </div>
            </div>

            {/* Filter Bar: Platform & Channel Groups */}
            <div className="flex flex-wrap items-center gap-3 bg-muted/40 p-3 rounded-lg border border-border/80">
                <div className="flex items-center gap-2 text-xs text-muted-foreground font-medium">
                    <Filter className="w-3.5 h-3.5 text-primary" />
                    {t("filters")}
                </div>

                {/* Platform Filter */}
                <select
                    value={selectedPlatform}
                    onChange={e => setSelectedPlatform(e.target.value)}
                    className="h-8 px-2.5 py-1 text-xs rounded-md border border-border bg-card text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                >
                    <option value="all">{t("allPlatforms")}</option>
                    <option value="twitch">{t("platforms.twitch")}</option>
                    <option value="youtube">{t("platforms.youtube")}</option>
                    <option value="kick">{t("platforms.kick")}</option>
                    <option value="instagram">
                        {t("platforms.instagram")}
                    </option>
                    <option value="facebook">{t("platforms.facebook")}</option>
                    <option value="tiktok">{t("platforms.tiktok")}</option>
                    <option value="linkedin">{t("platforms.linkedin")}</option>
                </select>

                {/* Channel Group Filter */}
                <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-muted-foreground" />
                    <select
                        value={selectedGroup}
                        onChange={e => setSelectedGroup(e.target.value)}
                        className="h-8 px-2.5 py-1 text-xs rounded-md border border-border bg-card text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                        <option value="all">{t("allGroups")}</option>
                        {channelGroups.map(g => (
                            <option key={g.id} value={g.id}>
                                {g.name}
                            </option>
                        ))}
                    </select>
                </div>
            </div>

            {/* Time Period Selector */}
            {!isLoading && !error && (
                <TimePeriodSelector
                    selectedPeriod={timePeriod}
                    onPeriodChange={handleTimePeriodChange}
                    dateFrom={dateFrom}
                    dateTo={dateTo}
                    onDateRangeChange={handleDateRangeChange}
                />
            )}

            {/* Simple View Rendering */}
            {viewMode === "simple" && (
                <>
                    <MetricsGrid
                        metrics={metrics}
                        isLoading={isLoading}
                        error={error}
                        onRetry={handleRetry}
                    />

                    <ChannelGraphs
                        channels={availableChannels}
                        data={graphData}
                        isLoading={isLoading}
                        error={error}
                        onRetry={handleRetry}
                    />
                </>
            )}

            {/* Advanced View Rendering */}
            {viewMode === "advanced" && (
                <div className="space-y-6">
                    <p className="rounded-lg border border-border bg-muted p-8 text-center text-sm text-muted-foreground">
                        {t("emptyState")}
                    </p>
                </div>
            )}
        </div>
    )
}
