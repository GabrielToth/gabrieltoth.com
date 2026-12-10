/**
 * TikTok Content Posting API — Direct Post helpers.
 *
 * Official init body is nested (`post_info` + `source_info`). FILE_UPLOAD
 * requires video size and chunk plan. Files up to 64 MB use one whole-file
 * chunk; larger files use multiple chunks with regular chunks of 5–64 MB.
 * The final chunk may be larger (up to 128 MB); there are 1–1000 chunks.
 * The upload URL is valid for one hour.
 */

export const TIKTOK_PRIVACY_LEVELS = [
    "PUBLIC_TO_EVERYONE",
    "MUTUAL_FOLLOW_FRIENDS",
    "FOLLOWER_OF_CREATOR",
    "SELF_ONLY",
] as const

export type TikTokPrivacyLevel = (typeof TIKTOK_PRIVACY_LEVELS)[number]

export const TIKTOK_MIN_CHUNK_BYTES = 5 * 1024 * 1024
export const TIKTOK_MAX_CHUNK_BYTES = 64 * 1024 * 1024
export const TIKTOK_MAX_FINAL_CHUNK_BYTES = 128 * 1024 * 1024
export const TIKTOK_MAX_CHUNKS = 1000
export const TIKTOK_MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024
export const TIKTOK_MAX_CAPTION_UTF16 = 2200

export interface TikTokChunkPlan {
    videoSize: number
    chunkSize: number
    totalChunkCount: number
}

export interface TikTokPublishStatusSnapshot {
    success?: boolean
    status?: string
    postUrl?: string | null
    failReason?: string | null
    message?: string
    error?: string
}

export interface TikTokPublishStatusPoller {
    fetchStatus: (
        publishId: string
    ) => Promise<{ ok: boolean; data: TikTokPublishStatusSnapshot }>
    sleep?: (ms: number) => Promise<void>
    maxAttempts?: number
    intervalMs?: number
}

export interface TikTokDirectPostInput {
    title: string
    privacyLevel: string
    disableDuet: boolean
    disableStitch: boolean
    disableComment: boolean
    brandContentToggle: boolean
    brandOrganicToggle: boolean
    isAigc: boolean
    videoCoverTimestampMs?: number
    source: "FILE_UPLOAD" | "PULL_FROM_URL"
    videoUrl?: string
    videoSize?: number
    chunkSize?: number
    totalChunkCount?: number
}

/**
 * Plan FILE_UPLOAD chunks against the official size rules.
 * Returns null when the file cannot be transferred.
 */
export function planTikTokChunks(videoSize: number): TikTokChunkPlan | null {
    if (
        !Number.isSafeInteger(videoSize) ||
        videoSize < 1 ||
        videoSize > TIKTOK_MAX_VIDEO_BYTES
    ) {
        return null
    }

    const chunkSize =
        videoSize <= TIKTOK_MAX_CHUNK_BYTES
            ? videoSize
            : Math.min(TIKTOK_MAX_CHUNK_BYTES, Math.floor(videoSize / 2))
    // Official rule: total_chunk_count is floor(video_size / chunk_size).
    // A remainder is not a new chunk; the final request absorbs it and may
    // grow up to 128 MB. Halving files above 64 MB guarantees at least two
    // chunks while keeping every regular chunk within the 5–64 MB limits.
    const totalChunkCount = Math.floor(videoSize / chunkSize)

    if (totalChunkCount < 1 || totalChunkCount > TIKTOK_MAX_CHUNKS) {
        return null
    }

    const lastChunk = videoSize - chunkSize * (totalChunkCount - 1)
    if (lastChunk > TIKTOK_MAX_FINAL_CHUNK_BYTES) return null

    return { videoSize, chunkSize, totalChunkCount }
}

export function captionUtf16Length(value: string): number {
    let total = 0
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index)
        total += code >= 0xd800 && code <= 0xdbff ? 2 : 1
        if (code >= 0xd800 && code <= 0xdbff) index++
    }
    return total
}

/**
 * Build the official Direct Post init body. Privacy is never defaulted.
 * FILE_UPLOAD always includes the chunk plan. PULL_FROM_URL never invents one.
 */
export function buildDirectPostBody(
    input: TikTokDirectPostInput
): Record<string, unknown> | null {
    if (
        !TIKTOK_PRIVACY_LEVELS.includes(
            input.privacyLevel as TikTokPrivacyLevel
        )
    ) {
        return null
    }
    if (captionUtf16Length(input.title) > TIKTOK_MAX_CAPTION_UTF16) return null

    const postInfo: Record<string, unknown> = {
        title: input.title,
        privacy_level: input.privacyLevel,
        disable_duet: input.disableDuet,
        disable_stitch: input.disableStitch,
        disable_comment: input.disableComment,
        brand_content_toggle: input.brandContentToggle,
        brand_organic_toggle: input.brandOrganicToggle,
        is_aigc: input.isAigc,
    }
    if (input.videoCoverTimestampMs !== undefined) {
        postInfo.video_cover_timestamp_ms = input.videoCoverTimestampMs
    }

    if (input.source === "PULL_FROM_URL") {
        if (!input.videoUrl) return null
        return {
            post_info: postInfo,
            source_info: {
                source: "PULL_FROM_URL",
                video_url: input.videoUrl,
            },
        }
    }

    if (
        input.videoSize === undefined ||
        input.chunkSize === undefined ||
        input.totalChunkCount === undefined
    ) {
        return null
    }

    return {
        post_info: postInfo,
        source_info: {
            source: "FILE_UPLOAD",
            video_size: input.videoSize,
            chunk_size: input.chunkSize,
            total_chunk_count: input.totalChunkCount,
        },
    }
}

/**
 * Upload a browser Blob using the exact plan returned by Direct Post init.
 * Blob bodies let the browser calculate Content-Length; it must not be set
 * manually because it is a forbidden browser request header.
 */
export async function uploadTikTokVideo(
    video: Blob,
    uploadUrl: string,
    plan: TikTokChunkPlan,
    contentType = "video/mp4"
): Promise<void> {
    if (
        !uploadUrl ||
        !Number.isSafeInteger(plan.videoSize) ||
        plan.videoSize !== video.size ||
        plan.videoSize < 1 ||
        plan.videoSize > TIKTOK_MAX_VIDEO_BYTES ||
        !Number.isSafeInteger(plan.chunkSize) ||
        plan.chunkSize < 1 ||
        plan.chunkSize > TIKTOK_MAX_CHUNK_BYTES ||
        !Number.isSafeInteger(plan.totalChunkCount) ||
        plan.totalChunkCount < 1 ||
        plan.totalChunkCount > TIKTOK_MAX_CHUNKS
    ) {
        throw new Error("Invalid TikTok upload chunk plan")
    }

    const finalChunkSize =
        plan.videoSize - plan.chunkSize * (plan.totalChunkCount - 1)
    if (
        Math.floor(plan.videoSize / plan.chunkSize) !== plan.totalChunkCount ||
        (plan.videoSize > TIKTOK_MAX_CHUNK_BYTES && plan.totalChunkCount < 2) ||
        (plan.totalChunkCount > 1 && plan.chunkSize < TIKTOK_MIN_CHUNK_BYTES) ||
        finalChunkSize < 1 ||
        finalChunkSize > TIKTOK_MAX_FINAL_CHUNK_BYTES
    ) {
        throw new Error("Invalid TikTok upload chunk plan")
    }

    for (let chunkIndex = 0; chunkIndex < plan.totalChunkCount; chunkIndex++) {
        const start = chunkIndex * plan.chunkSize
        const isFinal = chunkIndex === plan.totalChunkCount - 1
        // The final request absorbs every trailing byte, even when that makes
        // it larger than chunkSize (up to TikTok's 128 MB final-chunk limit).
        const end = isFinal ? plan.videoSize : start + plan.chunkSize
        const expectedStatus = isFinal ? 201 : 206
        const uploadResponse = await fetch(uploadUrl, {
            method: "PUT",
            headers: {
                "Content-Type": contentType,
                "Content-Range": `bytes ${start}-${end - 1}/${plan.videoSize}`,
            },
            body: video.slice(start, end),
        })

        if (uploadResponse.status !== expectedStatus) {
            throw new Error(
                `TikTok upload chunk ${chunkIndex + 1}/${plan.totalChunkCount} failed: expected HTTP ${expectedStatus}, received ${uploadResponse.status}`
            )
        }
    }
}

/**
 * Poll our status route until TikTok reports PUBLISH_COMPLETE or failure.
 * The route shape is `{ success, status, postUrl, failReason }`.
 * Intermediate statuses (PROCESSING_UPLOAD, PROCESSING_DOWNLOAD, SEND_TO_USER_INBOX)
 * keep polling. SEND_TO_USER_INBOX means the video has been sent to the creator's
 * TikTok inbox and they must finish editing/posting there. This should stop polling.
 * Sleep is injectable so tests do not wait on the real interval.
 */
export async function pollTikTokPublishStatus(
    publishId: string,
    options: TikTokPublishStatusPoller = {
        fetchStatus: async id => {
            const response = await fetch(
                `/api/platform/tiktok/publish/status?publishId=${encodeURIComponent(id)}`
            )
            const data = (await response.json()) as TikTokPublishStatusSnapshot
            return { ok: response.ok, data }
        },
    }
): Promise<{ postUrl?: string; isInboxDraft?: boolean }> {
    const maxAttempts = options.maxAttempts ?? 120
    const intervalMs = options.intervalMs ?? 2000
    const sleep =
        options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))

    if (!publishId || maxAttempts < 1) {
        throw new Error("Timed out waiting for TikTok publish completion")
    }

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const { ok, data } = await options.fetchStatus(publishId)
        if (!ok || data.success !== true) {
            throw new Error(
                data.message || data.error || "TikTok status check failed"
            )
        }

        if (data.status === "FAILED") {
            throw new Error(data.failReason || "TikTok publish failed")
        }

        // SEND_TO_USER_INBOX means the video has been sent to the creator's
        // TikTok inbox. They must finish editing/posting there. Stop polling.
        if (data.status === "SEND_TO_USER_INBOX") {
            return { isInboxDraft: true }
        }

        if (data.status === "PUBLISH_COMPLETE") {
            return {
                postUrl:
                    typeof data.postUrl === "string" ? data.postUrl : undefined,
            }
        }

        if (attempt < maxAttempts - 1) {
            await sleep(intervalMs)
        }
    }

    throw new Error("Timed out waiting for TikTok publish completion")
}
