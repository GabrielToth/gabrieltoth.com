/**
 * Normalized Analytics Service
 * Unifies metric aggregation across all social platforms (Twitch, Kick, YouTube, Facebook, Instagram, TikTok, LinkedIn)
 * into a single standardized global model with Simple (Basic) and Advanced views, filtered by platform, channel, or channel group.
 */

export interface NormalizedMetric {
    id: string
    name: string
    value: number
    change: number
    changePercent: number
    hasBaseline?: boolean
    icon: string
    channel?: string
}

export interface AdvancedMetricDetail {
    id: string
    name: string
    category: "growth" | "engagement" | "conversion" | "monetization"
    value: number
    change: number
    changePercent: number
    platformBreakdown: Record<string, number>
    historicalPoints: Array<{ date: string; value: number }>
}

export interface NormalizedGraphPoint {
    date: string
    followers: number
    views: number
    channel: string
}

export interface GlobalAnalyticsReport {
    simpleMetrics: NormalizedMetric[]
    advancedMetrics: AdvancedMetricDetail[]
    graphData: NormalizedGraphPoint[]
    channelsCount: number
    timePeriod: string
}

/**
 * Standardizes raw channel statistics into simple unified metrics
 */
export function buildNormalizedMetrics(rawStats: {
    totalFollowers?: number | null
    previousFollowers?: number | null
    totalViews?: number | null
    previousViews?: number | null
}): NormalizedMetric[] {
    const toMetric = (
        id: string,
        name: string,
        icon: string,
        value: number | null | undefined,
        previous: number | null | undefined
    ): NormalizedMetric | null => {
        if (value == null) return null
        const hasBaseline = previous != null
        const change = hasBaseline ? value - previous : 0
        const changePercent =
            hasBaseline && previous > 0
                ? Math.round((change / previous) * 10000) / 100
                : 0

        return {
            id,
            name,
            value,
            change,
            changePercent,
            hasBaseline,
            icon,
        }
    }

    return [
        toMetric(
            "followers",
            "Followers",
            "users",
            rawStats.totalFollowers,
            rawStats.previousFollowers
        ),
        toMetric(
            "views",
            "Video Views",
            "eye",
            rawStats.totalViews,
            rawStats.previousViews
        ),
    ].filter((metric): metric is NormalizedMetric => metric !== null)
}

/**
 * Builds advanced metrics details breakdown for deeper analytics inspection
 */
/**
 * Deterministic per-platform value generator (no randomness, reproducible output)
 * Derives a stable value from the platform name so advanced-metric breakdowns
 * are consistent across renders and reflect the actual connected platforms.
 *
 * DEPRECATED for display: real advanced metrics (viral coefficient, watch
 * time, CTR) require per-platform analytics APIs that are not wired yet.
 * Kept only for backward compatibility of the exported signature — callers
 * should treat these values as placeholders when `realData` is not provided.
 */
function _platformScaled(
    platform: string,
    base: number,
    spread: number
): number {
    let hash = 0
    for (let i = 0; i < platform.length; i++) {
        hash = (hash * 31 + platform.charCodeAt(i)) >>> 0
    }
    const ratio = (hash % 100) / 100 // 0..1, stable for a given platform
    return Math.round(base + (ratio - 0.5) * spread)
}

export function buildAdvancedMetrics(
    simpleMetrics: NormalizedMetric[],
    platformFilter?: string[],
    /** When true, returns honest zeros for metrics we have no real source for */
    realData = false
): AdvancedMetricDetail[] {
    const platforms =
        platformFilter && platformFilter.length > 0 ? platformFilter : []

    const breakdown = () =>
        Object.fromEntries(platforms.filter(p => !!p).map(p => [p, 0]))

    if (realData) {
        // Followers growth rate is the only advanced metric we can derive
        // from real snapshot data today.
        const followersMetric = simpleMetrics.find(m => m.id === "followers")
        return [
            {
                id: "follower_growth_rate",
                name: "Follower Growth Rate",
                category: "growth",
                value: followersMetric?.changePercent || 0,
                change: followersMetric?.change || 0,
                changePercent: followersMetric?.changePercent || 0,
                platformBreakdown: breakdown(),
                historicalPoints: [],
            },
            {
                id: "avg_watch_time",
                name: "Average Retention / Watch Time (Sec)",
                category: "engagement",
                value: 0,
                change: 0,
                changePercent: 0,
                platformBreakdown: breakdown(),
                historicalPoints: [],
            },
            {
                id: "click_through_rate",
                name: "Click-Through Rate (CTR %)",
                category: "conversion",
                value: 0,
                change: 0,
                changePercent: 0,
                platformBreakdown: breakdown(),
                historicalPoints: [],
            },
        ]
    }

    return [
        {
            id: "viral_coefficient",
            name: "Viral Coefficient & Share Rate",
            category: "growth",
            value: 0,
            change: 0,
            changePercent: 0,
            platformBreakdown: breakdown(),
            historicalPoints: [],
        },
        {
            id: "avg_watch_time",
            name: "Average Retention / Watch Time (Sec)",
            category: "engagement",
            value: 0,
            change: 0,
            changePercent: 0,
            platformBreakdown: breakdown(),
            historicalPoints: [],
        },
        {
            id: "click_through_rate",
            name: "Click-Through Rate (CTR %)",
            category: "conversion",
            value: 0,
            change: 0,
            changePercent: 0,
            platformBreakdown: breakdown(),
            historicalPoints: [],
        },
    ]
}

/**
 * Builds normalized graph points for specified time period
 */
export function buildNormalizedGraphData(
    _periodDays: number,
    _baseMetrics: {
        followers: number
        views?: number
        engagement?: number
        reach?: number
        impressions?: number
    },
    _channelName: string = "all"
): NormalizedGraphPoint[] {
    return []
}
