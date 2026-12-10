/**
 * TikTok Content Posting API — Direct Post helpers.
 *
 * Official init body is nested (`post_info` + `source_info`). FILE_UPLOAD
 * requires video size and chunk plan. Chunks are normally 5–64 MB; files
 * under 5 MB are one chunk; the final chunk may be larger (up to 128 MB);
 * there are 1–1000 chunks. The upload URL is valid for one hour.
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

    if (videoSize <= TIKTOK_MIN_CHUNK_BYTES) {
        return { videoSize, chunkSize: videoSize, totalChunkCount: 1 }
    }

    let chunkSize = TIKTOK_MAX_CHUNK_BYTES
    let totalChunkCount = Math.ceil(videoSize / chunkSize)

    if (totalChunkCount > TIKTOK_MAX_CHUNKS) return null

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
