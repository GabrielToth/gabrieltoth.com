import { screen } from "@testing-library/react"
import { renderInsights } from "@/test-utils/insights-render"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import type { GraphData, SocialChannel } from "./ChannelGraphs"
import { ChannelGraphs } from "./ChannelGraphs"

describe("ChannelGraphs", () => {
    const mockChannels: SocialChannel[] = [
        {
            id: "ch1",
            platform: "facebook",
            accountId: "123",
            accountName: "My Facebook",
            isConnected: true,
        },
        {
            id: "ch2",
            platform: "instagram",
            accountId: "456",
            accountName: "My Instagram",
            isConnected: true,
        },
    ]

    const mockGraphData: GraphData[] = [
        {
            date: "2024-01-01",
            followers: 10000,
            views: 50000,
            channel: "ch1",
        },
        {
            date: "2024-01-02",
            followers: 10100,
            views: 51000,
            channel: "ch1",
        },
        {
            date: "2024-01-01",
            followers: 5000,
            views: null,
            channel: "ch2",
        },
    ]

    it("renders latest performance summary", () => {
        renderInsights(
            <ChannelGraphs channels={mockChannels} data={mockGraphData} />
        )
        expect(screen.getByText("Channel Performance")).toBeInTheDocument()
        expect(screen.getAllByText(/10[.,]100/).length).toBeGreaterThan(0)
        expect(screen.getAllByText(/51[.,]000/).length).toBeGreaterThan(0)
    })

    it("renders loading skeleton when isLoading is true", () => {
        renderInsights(
            <ChannelGraphs channels={mockChannels} data={[]} isLoading={true} />
        )
        const skeletons = screen.getAllByRole("generic")
        expect(skeletons.length).toBeGreaterThan(0)
    })

    it("renders error message when error is provided", () => {
        const errorMessage = "Failed to load graphs"
        renderInsights(
            <ChannelGraphs
                channels={mockChannels}
                data={[]}
                error={errorMessage}
                onRetry={vi.fn()}
            />
        )
        expect(screen.getByText(errorMessage)).toBeInTheDocument()
    })

    it("renders retry button when error and onRetry are provided", () => {
        const mockRetry = vi.fn()
        renderInsights(
            <ChannelGraphs
                channels={mockChannels}
                data={[]}
                error="Failed to load"
                onRetry={mockRetry}
            />
        )
        expect(screen.getByText("Retry")).toBeInTheDocument()
    })

    it("calls onRetry when retry button is clicked", async () => {
        const user = userEvent.setup()
        const mockRetry = vi.fn()
        renderInsights(
            <ChannelGraphs
                channels={mockChannels}
                data={[]}
                error="Failed to load"
                onRetry={mockRetry}
            />
        )

        const retryButton = screen.getByText("Retry")
        await user.click(retryButton)

        expect(mockRetry).toHaveBeenCalled()
    })

    it("renders empty state when no graph data", () => {
        renderInsights(<ChannelGraphs channels={mockChannels} data={[]} />)
        expect(screen.getByText(/No graph data available/)).toBeInTheDocument()
    })

    it("renders data table with followers and views metrics", () => {
        renderInsights(
            <ChannelGraphs channels={mockChannels} data={mockGraphData} />
        )
        // Check for table headers (may appear multiple times for multiple channels)
        expect(screen.getAllByText("Date").length).toBeGreaterThan(0)
        expect(screen.getAllByText("Followers").length).toBeGreaterThan(0)
        expect(screen.getAllByText("Video Views").length).toBeGreaterThan(0)
        expect(screen.queryByText("Engagement")).not.toBeInTheDocument()
        expect(screen.queryByText("Reach")).not.toBeInTheDocument()
        expect(screen.queryByText("Impressions")).not.toBeInTheDocument()
    })

    it("hides the views column when no point has views data", () => {
        renderInsights(
            <ChannelGraphs
                channels={mockChannels}
                data={[
                    {
                        date: "2024-01-01",
                        followers: 10000,
                        views: null,
                        channel: "ch1",
                    },
                ]}
            />
        )
        expect(screen.getAllByText("Followers").length).toBeGreaterThan(0)
        expect(screen.queryByText("Video Views")).not.toBeInTheDocument()
    })
})
