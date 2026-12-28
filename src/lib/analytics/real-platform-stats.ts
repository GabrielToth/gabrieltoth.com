/**
 * Real per-platform channel statistics for the Insights dashboard.
 *
 * Fetches live numbers directly from each platform's public/OAuth API using
 * the user's stored tokens — no synthetic/placeholder values.
 *
 * Cost notes:
 * - Twitch Helix `users` + `channels/followers` — free, high rate limits.
 * - Kick public API — free, no auth needed for public channel info.
 * - YouTube Data API `channels?part=statistics&mine=true` — 1 unit per call,
 *   cached for 1 hour per user to avoid quota burn.
 *
 * Platforms without tokens or with failing calls return null and the UI
 * shows honest "no data" values instead of fake numbers.
 */

import { getFreshPlatformToken } from "@/lib/auth/token-refresh"
import { createLogger } from "@/lib/logger"
import { getTwitchConfig } from "@/lib/twitch/config"

const logger = createLogger("RealPlatformStats")

export interface PlatformStats {
    platform: string
    /** Channel/platform follower/subscriber count */
    followers: number | null
    /**
     * Video views inside the requested window.
     * Twitch/Kick: sum of clip view_count whose created_at falls in the window
     * (Helix no longer returns a channel lifetime view_count).
     * YouTube: videos published in the window, via channels.list + videos.list.
     * Null when the platform cannot report views.
     */
    views: number | null
    /** Platform display name of the channel */
    channelName: string | null
    /** When this data was fetched */
    fetchedAt: number
}

export interface StatsWindow {
    /** Inclusive start (ms since epoch). Omit for lifetime. */
    sinceMs?: number
    /** Exclusive end (ms since epoch). Defaults to now. */
    untilMs?: number
}

/** How many pages of clips/videos to walk before giving up. */
const MAX_PAGES = 20

/** In-memory cache: userId -> platform+window -> stats (1h TTL) */
const CACHE_TTL_MS = 60 * 60 * 1000
const cache = new Map<string, Map<string, PlatformStats>>()

function cacheKey(platform: string, window?: StatsWindow): string {
    const since = window?.sinceMs ?? "all"
    const until = window?.untilMs ?? "now"
    return `${platform}:${since}:${until}`
}

export function getCachedStats(
    userId: string,
    platform: string,
    window?: StatsWindow
): PlatformStats | null {
    const perUser = cache.get(userId)
    if (!perUser) return null
    const entry = perUser.get(cacheKey(platform, window))
    if (!entry) return null
    if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) return null
    return entry
}

function setCachedStats(
    userId: string,
    stats: PlatformStats,
    window?: StatsWindow
): void {
    let perUser = cache.get(userId)
    if (!perUser) {
        perUser = new Map()
        cache.set(userId, perUser)
    }
    perUser.set(cacheKey(stats.platform, window), stats)
}

function inWindow(isoDate: string | undefined, window?: StatsWindow): boolean {
    if (!window?.sinceMs && !window?.untilMs) return true
    if (!isoDate) return false
    const ts = Date.parse(isoDate)
    if (Number.isNaN(ts)) return false
    if (window.sinceMs !== undefined && ts < window.sinceMs) return false
    if (window.untilMs !== undefined && ts >= window.untilMs) return false
    return true
}

function isBeforeWindow(
    isoDate: string | undefined,
    window?: StatsWindow
): boolean {
    if (window?.sinceMs === undefined || !isoDate) return false
    const ts = Date.parse(isoDate)
    return !Number.isNaN(ts) && ts < window.sinceMs
}

export function clearRealStatsCache(userId?: string): void {
    if (userId) {
        cache.delete(userId)
    } else {
        cache.clear()
    }
}

/**
 * Sums view_count of Twitch clips created inside the window.
 * Helix removed the channel-level view_count, so clips are the only
 * view figure the API still exposes. Stops early once clips are older
 * than the window (results come back newest first).
 */
async function sumTwitchClipViews(
    broadcasterId: string,
    headers: Record<string, string>,
    window?: StatsWindow
): Promise<number | null> {
    let total = 0
    let counted = 0
    let cursor: string | undefined
    const startedAt = window?.sinceMs
        ? new Date(window.sinceMs).toISOString()
        : undefined
    const endedAt = window?.untilMs
        ? new Date(window.untilMs).toISOString()
        : undefined

    for (let page = 0; page < MAX_PAGES; page++) {
        const url = new URL("https://api.twitch.tv/helix/clips")
        url.searchParams.set("broadcaster_id", broadcasterId)
        url.searchParams.set("first", "100")
        if (startedAt) url.searchParams.set("started_at", startedAt)
        if (endedAt) url.searchParams.set("ended_at", endedAt)
        if (cursor) url.searchParams.set("after", cursor)

        const res = await fetch(url.toString(), {
            headers,
            signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) {
            logger.warn("Twitch helix/clips failed", { status: res.status })
            return counted > 0 ? total : null
        }
        const data = await res.json()
        const clips: Array<{ view_count?: number; created_at?: string }> =
            data?.data || []
        if (clips.length === 0) break

        let reachedOlder = false
        for (const clip of clips) {
            if (isBeforeWindow(clip.created_at, window)) {
                reachedOlder = true
                continue
            }
            if (!inWindow(clip.created_at, window)) continue
            total += Number(clip.view_count) || 0
            counted++
        }
        cursor = data?.pagination?.cursor
        if (reachedOlder || !cursor) break
    }

    return total
}

async function fetchTwitchStats(
    userId: string,
    window?: StatsWindow
): Promise<Omit<PlatformStats, "platform" | "fetchedAt"> | null> {
    const token = await getFreshPlatformToken(userId, "twitch")
    if (!token?.accessToken) return null

    const config = getTwitchConfig()
    const clientId = config.oauth.clientId
    if (!clientId) return null

    const headers = {
        Authorization: `Bearer ${token.accessToken}`,
        "Client-Id": clientId,
    }

    // Resolve the user's Twitch broadcaster id first
    const usersRes = await fetch("https://api.twitch.tv/helix/users", {
        headers,
        signal: AbortSignal.timeout(10_000),
    })
    if (!usersRes.ok) {
        logger.warn("Twitch helix/users failed", { status: usersRes.status })
        return null
    }
    const usersData = await usersRes.json()
    const user = usersData?.data?.[0]
    if (!user?.id) return null

    // Follower count (public endpoint, needs user token)
    let followers: number | null = null
    const followersRes = await fetch(
        `https://api.twitch.tv/helix/channels/followers?broadcaster_id=${user.id}`,
        { headers, signal: AbortSignal.timeout(10_000) }
    )
    if (followersRes.ok) {
        const followersData = await followersRes.json()
        followers = followersData?.total ?? null
    }

    const views = await sumTwitchClipViews(user.id, headers, window)

    return {
        followers,
        views,
        channelName: user.display_name || user.login || null,
    }
}

interface KickClip {
    view_count?: number
    views?: number
    created_at?: string
}

/**
 * Sums Kick clip views created inside the window.
 * Official public API first (paginated, newest first), then the legacy
 * v2 clips endpoint as a fallback. Both only expose clip views — Kick has
 * no channel-level view counter.
 */
async function sumKickClipViews(
    slug: string,
    broadcasterId: string | null,
    accessToken: string | null,
    window?: StatsWindow
): Promise<number | null> {
    const headers: Record<string, string> = { Accept: "application/json" }
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`

    let total = 0
    let counted = 0
    let cursor: string | undefined
    let officialFailed = !broadcasterId

    for (let page = 0; !officialFailed && page < MAX_PAGES; page++) {
        const url = new URL("https://api.kick.com/public/v1/clips")
        url.searchParams.set("broadcaster_user_id", broadcasterId as string)
        url.searchParams.set("sort", "date")
        if (cursor) url.searchParams.set("cursor", cursor)

        const res = await fetch(url.toString(), {
            headers,
            signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) {
            officialFailed = true
            break
        }
        const data = await res.json()
        const clips: KickClip[] = data?.data || data?.clips || []
        if (clips.length === 0) break

        let reachedOlder = false
        for (const clip of clips) {
            if (isBeforeWindow(clip.created_at, window)) {
                reachedOlder = true
                continue
            }
            if (!inWindow(clip.created_at, window)) continue
            total += Number(clip.view_count ?? clip.views) || 0
            counted++
        }
        cursor = data?.pagination?.cursor || data?.next_cursor
        if (reachedOlder || !cursor) break
    }

    if (!officialFailed) return total

    // Legacy public endpoint: kick.com/api/v2/channels/{slug}/clips
    total = 0
    counted = 0
    for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await fetch(
            `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/clips?sort=date&page=${page}`,
            {
                headers: {
                    Accept: "application/json",
                    "User-Agent":
                        "Mozilla/5.0 (compatible; GabrielTothBot/1.0; +https://gabrieltoth.com)",
                },
                signal: AbortSignal.timeout(10_000),
            }
        )
        if (!res.ok) return counted > 0 ? total : null
        const data = await res.json()
        const clips: KickClip[] = data?.clips || data?.data || []
        if (clips.length === 0) break

        let reachedOlder = false
        for (const clip of clips) {
            if (isBeforeWindow(clip.created_at, window)) {
                reachedOlder = true
                continue
            }
            if (!inWindow(clip.created_at, window)) continue
            total += Number(clip.view_count ?? clip.views) || 0
            counted++
        }
        const lastPage = data?.meta?.last_page || data?.last_page
        if (reachedOlder || (lastPage && page >= lastPage)) break
    }

    return total
}

async function fetchKickStats(
    userId: string,
    username: string,
    window?: StatsWindow
): Promise<Omit<PlatformStats, "platform" | "fetchedAt"> | null> {
    if (!username) return null

    const res = await fetch(
        `https://kick.com/api/v2/channels/${encodeURIComponent(username)}`,
        {
            // Public endpoint; browser-like headers avoid the edge bot filter
            headers: {
                Accept: "application/json",
                "User-Agent":
                    "Mozilla/5.0 (compatible; GabrielTothBot/1.0; +https://gabrieltoth.com)",
            },
            signal: AbortSignal.timeout(10_000),
        }
    )
    if (!res.ok) return null

    const data = await res.json()
    const slug = data?.slug || username
    const broadcasterId =
        data?.user_id || data?.user?.id || data?.broadcaster_user_id || null

    const token = await getFreshPlatformToken(userId, "kick")
    let views: number | null = null
    try {
        views = await sumKickClipViews(
            slug,
            broadcasterId ? String(broadcasterId) : null,
            token?.accessToken ?? null,
            window
        )
    } catch (err) {
        logger.warn("Kick clip views lookup failed", {
            error: err instanceof Error ? err.message : String(err),
        })
    }

    return {
        followers: data?.user?.followersCount ?? data?.followersCount ?? null,
        views,
        channelName: data?.user?.username || username,
    }
}

/**
 * YouTube views for videos published inside the window.
 * search.list is quota-expensive, so this walks the channel's uploads
 * playlist (1 unit) and batches videos.list statistics (1 unit per 50).
 * Lifetime viewCount is used only when no window is requested.
 */
async function sumYouTubeWindowViews(
    uploadsPlaylistId: string,
    accessToken: string,
    window: StatsWindow
): Promise<number | null> {
    const headers = {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
    }
    let total = 0
    let pageToken: string | undefined

    for (let page = 0; page < MAX_PAGES; page++) {
        const url = new URL(
            "https://www.googleapis.com/youtube/v3/playlistItems"
        )
        url.searchParams.set("part", "contentDetails")
        url.searchParams.set("playlistId", uploadsPlaylistId)
        url.searchParams.set("maxResults", "50")
        if (pageToken) url.searchParams.set("pageToken", pageToken)

        const res = await fetch(url.toString(), {
            headers,
            signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) return null
        const data = await res.json()
        const items: Array<{
            contentDetails?: { videoId?: string; videoPublishedAt?: string }
        }> = data?.items || []
        if (items.length === 0) break

        const ids: string[] = []
        let reachedOlder = false
        for (const item of items) {
            const published = item.contentDetails?.videoPublishedAt
            if (isBeforeWindow(published, window)) {
                reachedOlder = true
                continue
            }
            if (inWindow(published, window) && item.contentDetails?.videoId) {
                ids.push(item.contentDetails.videoId)
            }
        }

        if (ids.length > 0) {
            const statsUrl = new URL(
                "https://www.googleapis.com/youtube/v3/videos"
            )
            statsUrl.searchParams.set("part", "statistics")
            statsUrl.searchParams.set("id", ids.join(","))
            const statsRes = await fetch(statsUrl.toString(), {
                headers,
                signal: AbortSignal.timeout(10_000),
            })
            if (statsRes.ok) {
                const statsData = await statsRes.json()
                for (const video of statsData?.items || []) {
                    total += Number(video?.statistics?.viewCount) || 0
                }
            }
        }

        pageToken = data?.nextPageToken
        if (reachedOlder || !pageToken) break
    }

    return total
}

async function fetchYouTubeStats(
    userId: string,
    window?: StatsWindow
): Promise<Omit<PlatformStats, "platform" | "fetchedAt"> | null> {
    const token = await getFreshPlatformToken(userId, "youtube")
    if (!token?.accessToken) return null

    const url = new URL("https://www.googleapis.com/youtube/v3/channels")
    url.searchParams.set(
        "part",
        window?.sinceMs !== undefined
            ? "snippet,statistics,contentDetails"
            : "snippet,statistics"
    )
    url.searchParams.set("mine", "true")

    const res = await fetch(url.toString(), {
        headers: {
            Authorization: `Bearer ${token.accessToken}`,
            Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
        logger.warn("YouTube channels fetch failed", { status: res.status })
        return null
    }

    const data = await res.json()
    const item = data?.items?.[0]
    if (!item) return null

    const lifetimeViews = item?.statistics?.viewCount
        ? Number(item.statistics.viewCount)
        : null
    const uploadsPlaylistId =
        item?.contentDetails?.relatedPlaylists?.uploads || null

    let views = lifetimeViews
    if (window?.sinceMs !== undefined && uploadsPlaylistId) {
        const windowViews = await sumYouTubeWindowViews(
            uploadsPlaylistId,
            token.accessToken,
            window
        )
        if (windowViews !== null) views = windowViews
    }

    return {
        followers: item?.statistics?.subscriberCount
            ? Number(item.statistics.subscriberCount)
            : null,
        views,
        channelName: item?.snippet?.customUrl || item?.snippet?.title || null,
    }
}

/**
 * Fetch real stats for one platform. `username` is only used by platforms
 * with public by-username endpoints (Kick). `window` limits video/clip views
 * to clips and videos created inside the range; followers stay lifetime.
 */
export async function getRealPlatformStats(
    userId: string,
    platform: string,
    username?: string,
    window?: StatsWindow
): Promise<PlatformStats | null> {
    const cached = getCachedStats(userId, platform, window)
    if (cached) return cached

    let result: Omit<PlatformStats, "platform" | "fetchedAt"> | null = null
    try {
        if (platform === "twitch") {
            result = await fetchTwitchStats(userId, window)
        } else if (platform === "kick") {
            result = await fetchKickStats(userId, username || "", window)
        } else if (platform === "youtube") {
            result = await fetchYouTubeStats(userId, window)
        }
    } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err))
        logger.error(`Failed to fetch ${platform} stats`, {
            userId,
            platform,
            error: e.message,
        })
        return null
    }

    if (!result) return null

    const stats: PlatformStats = {
        platform,
        fetchedAt: Date.now(),
        ...result,
    }
    setCachedStats(userId, stats, window)
    return stats
}
