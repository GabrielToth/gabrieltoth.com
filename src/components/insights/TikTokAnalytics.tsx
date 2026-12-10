"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type {
    TikTokUserStats,
    TikTokVideoEngagement,
} from "@/lib/tiktok/analytics"
import { useTranslations } from "next-intl"
import React, { useCallback, useEffect, useState } from "react"

const TIKTOK_ANALYTICS_URL =
    "/api/platform/tiktok/analytics?includeVideos=true&videoLimit=20"

interface TikTokAnalyticsData {
    stats: TikTokUserStats
    videos: TikTokVideoEngagement[]
}

interface TikTokAnalyticsResponse {
    success: boolean
    data?: TikTokAnalyticsData
}

export const TikTokAnalytics: React.FC = () => {
    const t = useTranslations("dashboard.insights.tiktokAnalytics")
    const [data, setData] = useState<TikTokAnalyticsData | null>(null)
    const [isLoading, setIsLoading] = useState(true)
    const [hasError, setHasError] = useState(false)

    const fetchAnalytics = useCallback(async () => {
        setIsLoading(true)
        setHasError(false)

        try {
            const response = await fetch(TIKTOK_ANALYTICS_URL)
            if (!response.ok) {
                throw new Error("TikTok analytics request failed")
            }

            const json: TikTokAnalyticsResponse = await response.json()
            if (!json.success || !json.data?.stats) {
                throw new Error("Invalid TikTok analytics response")
            }

            setData({
                stats: json.data.stats,
                videos: Array.isArray(json.data.videos) ? json.data.videos : [],
            })
        } catch {
            setData(null)
            setHasError(true)
        } finally {
            setIsLoading(false)
        }
    }, [])

    useEffect(() => {
        void Promise.resolve().then(fetchAnalytics)
    }, [fetchAnalytics])

    if (isLoading) {
        return (
            <output className="block rounded-lg border border-border bg-card p-8 text-center">
                <p className="text-sm text-muted-foreground">{t("loading")}</p>
            </output>
        )
    }

    if (hasError || !data) {
        return (
            <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center"
            >
                <p className="text-sm text-foreground">{t("loadError")}</p>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => void fetchAnalytics()}
                >
                    {t("retry")}
                </Button>
            </div>
        )
    }

    const creatorStats = [
        {
            id: "followerCount",
            label: t("followerCount"),
            value: data.stats.followerCount,
        },
        {
            id: "followingCount",
            label: t("followingCount"),
            value: data.stats.followingCount,
        },
        {
            id: "likesCount",
            label: t("likesCount"),
            value: data.stats.likesCount,
        },
        {
            id: "videoCount",
            label: t("videoCount"),
            value: data.stats.videoCount,
        },
    ]

    return (
        <section aria-label={t("title")} className="space-y-6">
            <Card>
                <CardHeader>
                    <CardTitle>{t("creatorStats")}</CardTitle>
                </CardHeader>
                <CardContent>
                    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                        {creatorStats.map(stat => (
                            <div
                                key={stat.id}
                                className="rounded-lg bg-muted/40 p-4"
                            >
                                <dt className="text-xs font-medium text-muted-foreground">
                                    {stat.label}
                                </dt>
                                <dd className="mt-1 text-2xl font-bold text-foreground">
                                    {stat.value.toLocaleString()}
                                </dd>
                            </div>
                        ))}
                    </dl>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>{t("videosTitle")}</CardTitle>
                </CardHeader>
                <CardContent>
                    {data.videos.length === 0 ? (
                        <p className="py-6 text-center text-sm text-muted-foreground">
                            {t("emptyVideos")}
                        </p>
                    ) : (
                        <ul className="space-y-4">
                            {data.videos.map(video => {
                                const videoStats = [
                                    {
                                        id: "viewCount",
                                        label: t("viewCount"),
                                        value: video.viewCount,
                                    },
                                    {
                                        id: "likeCount",
                                        label: t("likeCount"),
                                        value: video.likeCount,
                                    },
                                    {
                                        id: "commentCount",
                                        label: t("commentCount"),
                                        value: video.commentCount,
                                    },
                                    {
                                        id: "shareCount",
                                        label: t("shareCount"),
                                        value: video.shareCount,
                                    },
                                ]

                                return (
                                    <li
                                        key={video.id}
                                        className="rounded-lg border border-border p-4"
                                    >
                                        <h3 className="text-sm font-semibold text-foreground">
                                            {video.title || t("untitledVideo")}
                                        </h3>
                                        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                                            {videoStats.map(stat => (
                                                <div key={stat.id}>
                                                    <dt className="text-xs text-muted-foreground">
                                                        {stat.label}
                                                    </dt>
                                                    <dd className="mt-1 text-lg font-semibold text-foreground">
                                                        {stat.value.toLocaleString()}
                                                    </dd>
                                                </div>
                                            ))}
                                        </dl>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </CardContent>
            </Card>
        </section>
    )
}

export default TikTokAnalytics
