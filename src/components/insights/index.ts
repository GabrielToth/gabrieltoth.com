/**
 * Insights Tab Components
 * Central export for all Insights tab components
 */

export { ChannelComparison } from "./ChannelComparison"
export type { ChannelComparisonProps } from "./ChannelComparison"

export { ChannelGraphs } from "./ChannelGraphs"
export type { ChannelGraphsProps, GraphData } from "./ChannelGraphs"

export { InsightsContainer } from "./InsightsContainer"
export type {
    InsightsContainerProps,
    Metric,
    SocialChannel,
} from "./InsightsContainer"

export { MetricCard } from "./MetricCard"
export type { MetricCardProps } from "./MetricCard"

export { MetricsGrid } from "./MetricsGrid"
export type { MetricsGridProps } from "./MetricsGrid"

export { TimePeriodSelector } from "./TimePeriodSelector"
export type {
    InsightsPeriod,
    TimePeriodSelectorProps,
} from "./TimePeriodSelector"

export { UserActivityHeatmap } from "./UserActivityHeatmap"
export type { UserAuditLogAction } from "./UserActivityHeatmap"
