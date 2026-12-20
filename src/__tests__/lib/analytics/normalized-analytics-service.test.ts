import { describe, expect, it } from "vitest"
import {
    buildAdvancedMetrics,
    buildNormalizedGraphData,
    buildNormalizedMetrics,
} from "@/lib/analytics/normalized-analytics-service"

describe("normalized-analytics-service", () => {
    describe("buildNormalizedMetrics", () => {
        it("should calculate correct changes and percentage changes", () => {
            const metrics = buildNormalizedMetrics({
                totalFollowers: 1000,
                previousFollowers: 800,
                totalViews: 500,
                previousViews: 400,
            })

            expect(metrics).toHaveLength(2)
            const followers = metrics.find(m => m.id === "followers")
            expect(followers?.value).toBe(1000)
            expect(followers?.change).toBe(200)
            expect(followers?.changePercent).toBe(25)

            const views = metrics.find(m => m.id === "views")
            expect(views?.value).toBe(500)
            expect(views?.change).toBe(100)
            expect(views?.changePercent).toBe(25)
        })

        it("should omit metrics without a real data source", () => {
            expect(buildNormalizedMetrics({})).toHaveLength(0)
            expect(
                buildNormalizedMetrics({ totalFollowers: null })
            ).toHaveLength(0)
        })

        it("should mark metrics without a baseline as having no change", () => {
            const metrics = buildNormalizedMetrics({ totalFollowers: 500 })
            expect(metrics).toHaveLength(1)
            expect(metrics[0].hasBaseline).toBe(false)
            expect(metrics[0].change).toBe(0)
            expect(metrics[0].changePercent).toBe(0)
        })
    })

    describe("buildAdvancedMetrics", () => {
        it("should build detailed breakdown metrics for advanced view", () => {
            const simple = buildNormalizedMetrics({ totalFollowers: 500 })
            const advanced = buildAdvancedMetrics(simple, ["twitch"])

            expect(advanced.length).toBeGreaterThan(0)
            expect(advanced[0].platformBreakdown.twitch).toBeDefined()
        })

        it("should return honest zeros in real-data mode", () => {
            const simple = buildNormalizedMetrics({
                totalFollowers: 500,
                previousFollowers: 490,
            })
            const advanced = buildAdvancedMetrics(simple, ["twitch"], true)

            expect(advanced[0].id).toBe("follower_growth_rate")
            // 490 -> 500 baseline delta: change=10 => ~2.04%
            expect(advanced[0].value).toBeCloseTo(2.04, 1)
            expect(advanced.every(m => m.historicalPoints.length === 0)).toBe(
                true
            )
        })
    })

    describe("buildNormalizedGraphData", () => {
        it("should not synthesize graph points without real snapshots", () => {
            const points = buildNormalizedGraphData(7, {
                followers: 1000,
                views: 500,
            })

            expect(points).toEqual([])
        })
    })
})
