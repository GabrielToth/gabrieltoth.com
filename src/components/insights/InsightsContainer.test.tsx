import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { renderInsights } from "@/test-utils/insights-render"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InsightsContainer } from "./InsightsContainer"

// Mock the API
vi.mock("@/lib/api", () => ({
    fetchChannels: vi.fn(() => Promise.resolve([])),
}))

vi.mock("./UserActivityHeatmap", () => ({
    UserActivityHeatmap: () => null,
}))

const TIKTOK_ANALYTICS_URL =
    "/api/platform/tiktok/analytics?includeVideos=true&videoLimit=20"

const tikTokAnalyticsData = {
    stats: {
        followerCount: 101,
        followingCount: 202,
        likesCount: 303,
        videoCount: 404,
    },
    videos: [
        {
            id: "video-1",
            title: "Launch video",
            viewCount: 11,
            likeCount: 22,
            commentCount: 33,
            shareCount: 44,
        },
    ],
}

const createResponse = (body: unknown, ok = true, status = 200) =>
    ({
        ok,
        status,
        json: vi.fn().mockResolvedValue(body),
    }) as unknown as Response

const createDefaultFetchMock = () =>
    vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)

        if (url === TIKTOK_ANALYTICS_URL) {
            return createResponse({
                success: true,
                data: tikTokAnalyticsData,
            })
        }

        if (url === "/api/channel-groups") {
            return createResponse({ success: true, data: [] })
        }

        return createResponse({
            success: true,
            data: {
                simpleMetrics: [],
                advancedMetrics: [],
                graphData: [],
            },
        })
    })

let fetchMock: ReturnType<typeof createDefaultFetchMock>

const selectPlatform = async (platform: string) => {
    await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
            "/api/platform/analytics?period=7d"
        )
    )
    fetchMock.mockClear()

    const user = userEvent.setup()
    await user.selectOptions(screen.getAllByRole("combobox")[0], platform)
    return user
}

describe("InsightsContainer", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        fetchMock = createDefaultFetchMock()
        vi.stubGlobal("fetch", fetchMock)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it("renders the Insights header", () => {
        renderInsights(<InsightsContainer />)
        expect(
            screen.getByText("Insights & Social Analytics")
        ).toBeInTheDocument()
        expect(
            screen.getByText(
                "Unified metrics across all connected platforms & channel groups"
            )
        ).toBeInTheDocument()
    })

    it("renders children when provided", () => {
        renderInsights(
            <InsightsContainer>
                <div>Custom Content</div>
            </InsightsContainer>
        )
        expect(screen.getByText("Custom Content")).toBeInTheDocument()
    })

    it("renders loading state initially", () => {
        renderInsights(<InsightsContainer />)
        // Check for loading skeletons
        const skeletons = screen.getAllByRole("generic")
        expect(skeletons.length).toBeGreaterThan(0)
    })

    it("loads and displays creator and video stats when TikTok is selected", async () => {
        let resolveTikTok!: (response: Response) => void
        const pendingTikTokResponse = new Promise<Response>(resolve => {
            resolveTikTok = resolve
        })
        fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
            if (String(input) === TIKTOK_ANALYTICS_URL) {
                return pendingTikTokResponse
            }
            return createDefaultFetchMock()(input)
        })

        renderInsights(<InsightsContainer />)
        await selectPlatform("tiktok")

        expect(screen.getByRole("status")).toHaveTextContent(
            "Loading TikTok analytics..."
        )
        expect(fetchMock).toHaveBeenCalledWith(TIKTOK_ANALYTICS_URL)

        resolveTikTok(
            createResponse({ success: true, data: tikTokAnalyticsData })
        )

        expect(await screen.findByText("Creator stats")).toBeInTheDocument()
        expect(screen.getByText("Followers")).toBeInTheDocument()
        expect(screen.getByText("101")).toBeInTheDocument()
        expect(screen.getByText("Following")).toBeInTheDocument()
        expect(screen.getByText("202")).toBeInTheDocument()
        expect(screen.getAllByText("Likes")).toHaveLength(2)
        expect(screen.getByText("303")).toBeInTheDocument()
        expect(screen.getByText("Videos")).toBeInTheDocument()
        expect(screen.getByText("404")).toBeInTheDocument()

        expect(screen.getByText("Launch video")).toBeInTheDocument()
        expect(screen.getByText("Views")).toBeInTheDocument()
        expect(screen.getByText("11")).toBeInTheDocument()
        expect(screen.getByText("22")).toBeInTheDocument()
        expect(screen.getByText("Comments")).toBeInTheDocument()
        expect(screen.getByText("33")).toBeInTheDocument()
        expect(screen.getByText("Shares")).toBeInTheDocument()
        expect(screen.getByText("44")).toBeInTheDocument()
        expect(
            fetchMock.mock.calls.some(([input]) =>
                String(input).startsWith("/api/platform/analytics?")
            )
        ).toBe(false)
    })

    it("keeps creator stats visible when TikTok has no videos", async () => {
        fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
            if (String(input) === TIKTOK_ANALYTICS_URL) {
                return createResponse({
                    success: true,
                    data: { ...tikTokAnalyticsData, videos: [] },
                })
            }
            return createDefaultFetchMock()(input)
        })

        renderInsights(<InsightsContainer />)
        await selectPlatform("tiktok")

        expect(await screen.findByText("Creator stats")).toBeInTheDocument()
        expect(screen.getByText("101")).toBeInTheDocument()
        expect(
            screen.getByText("No TikTok videos available yet.")
        ).toBeInTheDocument()
    })

    it("shows a translated TikTok error and retries the request", async () => {
        let tikTokAttempts = 0
        fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
            if (String(input) === TIKTOK_ANALYTICS_URL) {
                tikTokAttempts += 1
                if (tikTokAttempts === 1) {
                    return createResponse(
                        { success: false, error: "FETCH_FAILED" },
                        false,
                        500
                    )
                }
                return createResponse({
                    success: true,
                    data: { ...tikTokAnalyticsData, videos: [] },
                })
            }
            return createDefaultFetchMock()(input)
        })

        renderInsights(<InsightsContainer />)
        const user = await selectPlatform("tiktok")

        expect(
            await screen.findByText(
                "Unable to load TikTok analytics. Please try again."
            )
        ).toBeInTheDocument()

        await user.click(screen.getByRole("button", { name: "Try again" }))

        expect(await screen.findByText("Creator stats")).toBeInTheDocument()
        expect(tikTokAttempts).toBe(2)
    })

    it("preserves generic analytics for non-TikTok selections", async () => {
        fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
            const url = String(input)
            if (url.startsWith("/api/platform/analytics?")) {
                return createResponse({
                    success: true,
                    data: {
                        simpleMetrics: url.includes("platform=youtube")
                            ? [
                                  {
                                      id: "youtube_metric",
                                      name: "YouTube metric",
                                      value: 55,
                                      change: 0,
                                      changePercent: 0,
                                      icon: "eye",
                                  },
                              ]
                            : [],
                        advancedMetrics: [],
                        graphData: [],
                    },
                })
            }
            return createDefaultFetchMock()(input)
        })

        renderInsights(<InsightsContainer />)
        await selectPlatform("youtube")

        expect(await screen.findByText("YouTube metric")).toBeInTheDocument()
        expect(fetchMock).toHaveBeenCalledWith(
            "/api/platform/analytics?period=7d&platform=youtube"
        )
        expect(
            fetchMock.mock.calls.some(
                ([input]) => String(input) === TIKTOK_ANALYTICS_URL
            )
        ).toBe(false)
        expect(screen.queryByText("Creator stats")).not.toBeInTheDocument()
    })
})
