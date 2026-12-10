import { createHash } from "crypto"
import { createLogger } from "@/lib/logger"
import { getAdminClient } from "@/lib/supabase/server"
import { claimTikTokWebhookEvent, updateTikTokPublishJob } from "./publish-jobs"
import type {
    TikTokAuthorizationRemovedContent,
    TikTokWebhookEvent,
} from "./webhook-types"

const logger = createLogger("TikTokWebhookHandler")

export interface WebhookHandlerResult {
    handled: number
    errors: number
    details: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseContent(value: string): Record<string, unknown> {
    const parsed: unknown = JSON.parse(value)
    if (!isRecord(parsed)) {
        throw new Error("Webhook content must be a JSON object")
    }
    return parsed
}

function requiredString(
    content: Record<string, unknown>,
    field: string,
    maxLength = 256
): string {
    const value = content[field]
    if (
        typeof value !== "string" ||
        !value.trim() ||
        value.length > maxLength
    ) {
        throw new Error(`Invalid webhook content field: ${field}`)
    }
    return value
}

function createEventKey(
    event: TikTokWebhookEvent,
    content: Record<string, unknown>
): string {
    const material = JSON.stringify({
        event: event.event,
        createTime: event.create_time,
        userOpenId: event.user_openid ?? null,
        content,
    })
    return createHash("sha256").update(material).digest("hex")
}

export async function handleTikTokWebhookEvent(
    event: TikTokWebhookEvent
): Promise<WebhookHandlerResult> {
    const result: WebhookHandlerResult = {
        handled: 0,
        errors: 0,
        details: [],
    }

    try {
        const content = parseContent(event.content)
        const publishId =
            typeof content.publish_id === "string"
                ? content.publish_id
                : undefined

        switch (event.event) {
            case "authorization.removed": {
                const reason =
                    typeof content.reason === "number"
                        ? content.reason
                        : Number.NaN
                await handleAuthorizationRemoved(event.user_openid, { reason })
                break
            }

            case "video.upload.failed": {
                const shareId = requiredString(content, "share_id")
                logger.warn("TikTok Video Kit upload failed", { shareId })
                break
            }

            case "video.publish.completed": {
                const shareId = requiredString(content, "share_id")
                logger.info("TikTok Video Kit publish completed", { shareId })
                break
            }

            case "portability.download.ready": {
                const requestId = content.request_id
                if (
                    typeof requestId !== "number" ||
                    !Number.isSafeInteger(requestId) ||
                    requestId < 1
                ) {
                    throw new Error("Invalid portability request id")
                }
                logger.info("TikTok portability download is ready")
                break
            }

            case "post.publish.failed": {
                const id = requiredString(content, "publish_id", 64)
                const reason = requiredString(content, "reason")
                requiredString(content, "publish_type", 32)
                await updateTikTokPublishJob({
                    publishId: id,
                    status: "failed",
                    failReason: reason,
                })
                break
            }

            case "post.publish.complete": {
                const id = requiredString(content, "publish_id", 64)
                requiredString(content, "publish_type", 32)
                await updateTikTokPublishJob({
                    publishId: id,
                    status: "published",
                })
                break
            }

            case "post.publish.inbox_delivered": {
                const id = requiredString(content, "publish_id", 64)
                requiredString(content, "publish_type", 32)
                await updateTikTokPublishJob({
                    publishId: id,
                    status: "processing",
                })
                break
            }

            case "post.publish.publicly_available": {
                const id = requiredString(content, "publish_id", 64)
                requiredString(content, "post_id", 128)
                requiredString(content, "publish_type", 32)
                await updateTikTokPublishJob({
                    publishId: id,
                    status: "published",
                })
                break
            }

            case "post.publish.no_longer_publicaly_available": {
                const id = requiredString(content, "publish_id", 64)
                requiredString(content, "post_id", 128)
                requiredString(content, "publish_type", 32)
                await updateTikTokPublishJob({
                    publishId: id,
                    status: "published",
                })
                break
            }

            default:
                logger.info("Unhandled TikTok webhook event type", {
                    event: event.event,
                })
                result.details.push("unhandled")
                return result
        }

        // All side effects above are idempotent, so retries remain safe if
        // storing the receipt fails after the job update or account cleanup.
        const isNewEvent = await claimTikTokWebhookEvent({
            eventKey: createEventKey(event, content),
            eventType: event.event,
            publishId,
        })

        result.handled = 1
        result.details.push(
            isNewEvent ? `processed:${event.event}` : `duplicate:${event.event}`
        )
    } catch (error) {
        logger.error("Error processing TikTok webhook event", {
            event: event.event,
            error: error instanceof Error ? error.message : "Unknown error",
        })
        result.errors = 1
        result.details.push(`error:${event.event}`)
    }

    logger.info("TikTok webhook event processed", {
        handled: result.handled,
        errors: result.errors,
    })

    return result
}

/**
 * TikTok has already revoked the token before sending this notification.
 * Remove only the linked account and its stored token, never user content.
 */
async function handleAuthorizationRemoved(
    openId: string | undefined,
    content: TikTokAuthorizationRemovedContent
): Promise<void> {
    if (!openId || !openId.trim() || openId.length > 128) {
        throw new Error("authorization.removed event has no valid user_openid")
    }
    if (
        typeof content.reason !== "number" ||
        !Number.isInteger(content.reason) ||
        content.reason < 0 ||
        content.reason > 5
    ) {
        throw new Error("authorization.removed event has an invalid reason")
    }

    const supabase = getAdminClient()
    const { data: links, error: lookupError } = await supabase
        .from("social_networks")
        .select("user_id")
        .eq("platform", "tiktok")
        .eq("platform_user_id", openId)

    if (lookupError) {
        throw new Error("Failed to look up revoked TikTok link")
    }

    const userIds = [
        ...new Set((links ?? []).map(link => link.user_id).filter(Boolean)),
    ]

    if (userIds.length > 0) {
        const { error: tokenError } = await supabase
            .from("oauth_tokens")
            .delete()
            .eq("platform", "tiktok")
            .in("user_id", userIds)

        if (tokenError) {
            throw new Error("Failed to remove revoked TikTok token")
        }
    }

    const { error: linkError } = await supabase
        .from("social_networks")
        .delete()
        .eq("platform", "tiktok")
        .eq("platform_user_id", openId)

    if (linkError) {
        throw new Error("Failed to remove revoked TikTok link")
    }
}
