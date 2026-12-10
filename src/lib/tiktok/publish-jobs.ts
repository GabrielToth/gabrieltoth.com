import { getAdminClient } from "@/lib/supabase/server"

export interface TikTokPublishJobInsert {
    userId: string
    publishId: string
    privacyLevel: string | null
    videoSize: number | null
    chunkSize: number | null
    totalChunkCount: number | null
    mode?: "direct" | "inbox"
    draftStatus?: "active" | "sent_to_inbox" | "completed" | "failed"
}

export async function recordTikTokPublishJob(
    job: TikTokPublishJobInsert
): Promise<void> {
    const supabase = getAdminClient()
    const { error } = await supabase.from("tiktok_publish_jobs").insert({
        user_id: job.userId,
        publish_id: job.publishId,
        status: "initialized",
        mode: job.mode ?? "direct",
        draft_status:
            job.mode === "inbox" ? (job.draftStatus ?? "active") : null,
        privacy_level: job.privacyLevel,
        video_size: job.videoSize,
        chunk_size: job.chunkSize,
        total_chunk_count: job.totalChunkCount,
    })
    if (error) {
        throw new Error(`Failed to record TikTok publish job: ${error.message}`)
    }
}

export async function updateTikTokPublishJob(input: {
    publishId: string
    status: "uploading" | "processing" | "published" | "failed" | "revoked"
    postUrl?: string | null
    failReason?: string | null
    draftStatus?: "active" | "sent_to_inbox" | "completed" | "failed"
}): Promise<void> {
    const supabase = getAdminClient()
    const updates: Record<string, unknown> = {
        status: input.status,
        updated_at: new Date().toISOString(),
    }
    if (input.postUrl !== undefined) updates.post_url = input.postUrl
    if (input.failReason !== undefined) updates.fail_reason = input.failReason
    if (input.draftStatus !== undefined)
        updates.draft_status = input.draftStatus

    const { error } = await supabase
        .from("tiktok_publish_jobs")
        .update(updates)
        .eq("publish_id", input.publishId)
    if (error) {
        throw new Error(`Failed to update TikTok publish job: ${error.message}`)
    }
}

/**
 * Record a webhook once. Returns false when the same event was already stored,
 * so at-least-once delivery does not apply the side effect twice.
 */
export async function claimTikTokWebhookEvent(input: {
    eventKey: string
    eventType: string
    publishId?: string | null
}): Promise<boolean> {
    const supabase = getAdminClient()
    const { error } = await supabase.from("tiktok_webhook_events").insert({
        event_key: input.eventKey,
        event_type: input.eventType,
        publish_id: input.publishId ?? null,
    })
    if (!error) return true
    if (error.code === "23505") return false
    throw new Error(`Failed to record TikTok webhook: ${error.message}`)
}
