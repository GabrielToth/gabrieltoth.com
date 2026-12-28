import { describe, expect, it, vi, beforeEach } from "vitest"
import {
    getRealPlatformStats,
    getCachedStats,
    clearRealStatsCache,
} from "./real-platform-stats"

// Mock token store: Twitch/YouTube need fresh OAuth tokens
vi.mock("@/lib/auth/token-refresh", () => ({
    getFreshPlatformToken: vi.fn(async (_userId: string, platform: string) => {
        if (platform === "twitch") {
            return {
                accessToken: "twitch-token",
                refreshToken: null,
                expiresAt: null,
                platform,
                userId: _userId,
            }
        }
        if (platform === "youtube") {
            return {
                accessToken: "yt-token",
                refreshToken: null,
                expiresAt: null,
                platform,
                userId: _userId,
            }
        }
        return null
    }),
}))

vi.mock("@/lib/twitch/config", () => ({
    getTwitchConfig: vi.fn(() => ({
        oauth: {
            clientId: "test-client-id",
            clientSecret: "",
            redirectUri: "",
            scopes: [],
        },
        apiBaseUrl: "https://api.twitch.tv/helix",
        oauthAuthorizeUrl: "",
        oauthTokenUrl: "",
        oauthRevokeUrl: "",
        ircUrl: "",
        ircPort: 6667,
        eventsubWsUrl: "",
        rateLimit: { requestsPerMinute: 800 },
        security: { tokenExpiryBufferMs: 300000 },
    })),
}))

describe("real-platform-stats", () => {
    beforeEach(() => {
        clearRealStatsCache()
        vi.clearAllMocks()
    })

    it("sums Twitch clip views inside the requested window", async () => {
        const mockFetch = vi.fn(async (url: string, _init?: any) => {
            if (url.includes("/helix/users")) {
                return {
                    ok: true,
                    json: async () => ({
                        data: [
                            {
                                id: "12345",
                                login: "ogabrieltoth",
                                display_name: "GabrielToth",
                            },
                        ],
                    }),
                }
            }
            if (url.includes("/channels/followers")) {
                return {
                    ok: true,
                    json: async () => ({ total: 1337 }),
                }
            }
            if (url.includes("/helix/clips")) {
                expect(url).toContain("started_at=2026-03-01")
                return {
                    ok: true,
                    json: async () => ({
                        data: [
                            {
                                view_count: 1000,
                                created_at: "2026-03-02T00:00:00Z",
                            },
                            {
                                view_count: 500,
                                created_at: "2026-03-10T00:00:00Z",
                            },
                            {
                                view_count: 9999,
                                created_at: "2026-02-01T00:00:00Z",
                            },
                        ],
                        pagination: {},
                    }),
                }
            }
            throw new Error("unexpected fetch: " + url)
        })
        vi.stubGlobal("fetch", mockFetch)

        const stats = await getRealPlatformStats(
            "user-1",
            "twitch",
            undefined,
            {
                sinceMs: Date.parse("2026-03-01T00:00:00Z"),
                untilMs: Date.parse("2026-04-01T00:00:00Z"),
            }
        )

        expect(stats?.platform).toBe("twitch")
        expect(stats?.followers).toBe(1337)
        expect(stats?.views).toBe(1500)
        expect(stats?.channelName).toBe("GabrielToth")
    })

    it("adds Kick clip views on top of public follower counts", async () => {
        const mockFetch = vi.fn(async (url: string) => {
            if (url.includes("kick.com/api/v2/channels/ogabrieltoth")) {
                return {
                    ok: true,
                    json: async () => ({
                        slug: "ogabrieltoth",
                        user_id: "kick-channel-1",
                        user: { username: "ogabrieltoth", followersCount: 512 },
                    }),
                }
            }
            if (url.includes("/public/v1/clips")) {
                return {
                    ok: true,
                    json: async () => ({
                        data: [
                            {
                                view_count: 40,
                                created_at: "2026-03-05T00:00:00Z",
                            },
                            {
                                view_count: 60,
                                created_at: "2026-03-20T00:00:00Z",
                            },
                        ],
                    }),
                }
            }
            throw new Error("unexpected fetch: " + url)
        })
        vi.stubGlobal("fetch", mockFetch)

        const stats = await getRealPlatformStats(
            "user-1",
            "kick",
            "ogabrieltoth",
            {
                sinceMs: Date.parse("2026-03-01T00:00:00Z"),
                untilMs: Date.parse("2026-04-01T00:00:00Z"),
            }
        )

        expect(stats?.platform).toBe("kick")
        expect(stats?.followers).toBe(512)
        expect(stats?.views).toBe(100)
        expect(mockFetch).toHaveBeenCalledWith(
            expect.stringContaining("broadcaster_user_id=kick-channel-1"),
            expect.anything()
        )
        expect(stats?.channelName).toBe("ogabrieltoth")
    })

    it("fetches YouTube subscribers via the Data API", async () => {
        const mockFetch = vi.fn(async (url: string) => {
            if (url.includes("youtube/v3/channels")) {
                return {
                    ok: true,
                    json: async () => ({
                        items: [
                            {
                                snippet: {
                                    title: "Gabriel Toth",
                                    customUrl: "@ogabrieltoth",
                                },
                                statistics: {
                                    subscriberCount: "9001",
                                    viewCount: "1234567",
                                },
                                contentDetails: {
                                    relatedPlaylists: {
                                        uploads: "UU123",
                                    },
                                },
                            },
                        ],
                    }),
                }
            }
            if (url.includes("youtube/v3/playlistItems")) {
                return {
                    ok: true,
                    json: async () => ({
                        items: [
                            {
                                contentDetails: {
                                    videoId: "v1",
                                    videoPublishedAt: "2026-03-04T00:00:00Z",
                                },
                            },
                            {
                                contentDetails: {
                                    videoId: "v2",
                                    videoPublishedAt: "2026-01-01T00:00:00Z",
                                },
                            },
                        ],
                    }),
                }
            }
            if (url.includes("youtube/v3/videos")) {
                expect(url).toContain("id=v1")
                expect(url).not.toContain("v2")
                return {
                    ok: true,
                    json: async () => ({
                        items: [{ statistics: { viewCount: "321" } }],
                    }),
                }
            }
            throw new Error("unexpected fetch: " + url)
        })
        vi.stubGlobal("fetch", mockFetch)

        const stats = await getRealPlatformStats(
            "user-1",
            "youtube",
            undefined,
            {
                sinceMs: Date.parse("2026-03-01T00:00:00Z"),
                untilMs: Date.parse("2026-04-01T00:00:00Z"),
            }
        )

        expect(stats?.platform).toBe("youtube")
        expect(stats?.followers).toBe(9001)
        expect(stats?.views).toBe(321)
    })

    it("returns null for platforms without stats support", async () => {
        const stats = await getRealPlatformStats("user-1", "instagram")
        expect(stats).toBeNull()
    })

    it("returns null when the platform API call fails", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({
                ok: false,
                status: 500,
                json: async () => ({}),
            }))
        )

        const stats = await getRealPlatformStats("user-1", "twitch")
        expect(stats).toBeNull()
    })

    it("caches results for 1 hour and serves them without refetching", async () => {
        const mockFetch = vi.fn(async (url: string) => {
            if (url.includes("/helix/users")) {
                return {
                    ok: true,
                    json: async () => ({
                        data: [
                            {
                                id: "1",
                                login: "x",
                                display_name: "X",
                                view_count: 10,
                            },
                        ],
                    }),
                }
            }
            if (url.includes("/helix/clips")) {
                return {
                    ok: true,
                    json: async () => ({ data: [], pagination: {} }),
                }
            }
            return { ok: false, json: async () => ({}) }
        })
        vi.stubGlobal("fetch", mockFetch)

        await getRealPlatformStats("user-cache", "twitch")
        // Twitch stats = 3 API calls (users + followers + clips)
        expect(mockFetch).toHaveBeenCalledTimes(3)

        // Second call hits the 1h cache — no additional fetch
        const cached = await getRealPlatformStats("user-cache", "twitch")
        expect(mockFetch).toHaveBeenCalledTimes(3)
        expect(getCachedStats("user-cache", "twitch")).toBe(cached)
    })
})
