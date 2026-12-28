"use client"

import { Button } from "@/components/ui/button"
import { useTranslations } from "next-intl"
import React from "react"

/**
 * TimePeriodSelectorProps
 */
export type InsightsPeriod = "7d" | "30d" | "90d" | "custom"

export interface TimePeriodSelectorProps {
    selectedPeriod: InsightsPeriod
    onPeriodChange: (period: "7d" | "30d" | "90d") => void
    /** Custom range, inclusive calendar dates as YYYY-MM-DD. */
    dateFrom: string
    dateTo: string
    onDateRangeChange: (from: string, to: string) => void
}

/**
 * TimePeriodSelector Component
 * Select time period for analytics
 *
 * Features:
 * - Select time period (Last 7 days, Last 30 days, Last 90 days)
 * - Update metrics and graphs when period changes
 * - Display selected period
 * - Responsive design
 */
export const TimePeriodSelector: React.FC<TimePeriodSelectorProps> = ({
    selectedPeriod,
    onPeriodChange,
    dateFrom,
    dateTo,
    onDateRangeChange,
}) => {
    const t = useTranslations("dashboard.insights")

    const periods: Array<{
        value: "7d" | "30d" | "90d"
        label: string
    }> = [
        { value: "7d", label: t("last7Days") },
        { value: "30d", label: t("last30Days") },
        { value: "90d", label: t("last90Days") },
    ]

    return (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2">
            <span className="text-xs sm:text-sm font-medium text-foreground">
                {t("timePeriod")}
            </span>
            <div className="flex flex-wrap gap-2">
                {periods.map(period => (
                    <Button
                        key={period.value}
                        variant={
                            selectedPeriod === period.value
                                ? "default"
                                : "outline"
                        }
                        size="sm"
                        onClick={() => onPeriodChange(period.value)}
                        className={`text-xs sm:text-sm min-h-10 ${
                            selectedPeriod === period.value
                                ? "bg-primary text-primary-foreground hover:bg-primary"
                                : "border-input text-foreground hover:bg-muted"
                        }`}
                    >
                        {period.label}
                    </Button>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {t("dateFrom")}
                    <input
                        type="date"
                        value={dateFrom}
                        max={dateTo || undefined}
                        onChange={e =>
                            onDateRangeChange(e.target.value, dateTo)
                        }
                        className="h-9 rounded-md border border-input bg-card px-2 text-xs text-foreground"
                    />
                </label>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {t("dateTo")}
                    <input
                        type="date"
                        value={dateTo}
                        min={dateFrom || undefined}
                        onChange={e =>
                            onDateRangeChange(dateFrom, e.target.value)
                        }
                        className="h-9 rounded-md border border-input bg-card px-2 text-xs text-foreground"
                    />
                </label>
            </div>
        </div>
    )
}

export default TimePeriodSelector
