/**
 * TikTok webhook event types.
 *
 * Content Posting events are documented in the Get Post Status reference.
 * The video events are documented for Video Kit, and portability events are
 * documented for the Data Portability API.
 */
export type TikTokWebhookEventType =
    | "authorization.removed"
    | "video.upload.failed"
    | "video.publish.completed"
    | "portability.download.ready"
    | "post.publish.failed"
    | "post.publish.complete"
    | "post.publish.inbox_delivered"
    | "post.publish.publicly_available"
    | "post.publish.no_longer_publicaly_available"

/**
 * TikTok webhook envelope. Content is a serialized JSON string.
 */
export interface TikTokWebhookEvent {
    client_key: string
    create_time: number
    event: string
    user_openid?: string
    content: string
}

export interface TikTokAuthorizationRemovedContent {
    reason: number
}

export interface TikTokVideoUploadFailedContent {
    share_id: string
}

export interface TikTokVideoPublishCompletedContent {
    share_id: string
}

export interface TikTokPortabilityDownloadReadyContent {
    request_id: number
}

export interface TikTokPostPublishFailedContent {
    publish_id: string
    reason: string
    publish_type: string
}

export interface TikTokPostPublishCompleteContent {
    publish_id: string
    publish_type: string
}

export interface TikTokPostPublishInboxDeliveredContent {
    publish_id: string
    publish_type: string
}

export interface TikTokPostPublishPubliclyAvailableContent {
    publish_id: string
    post_id: string
    publish_type: string
}

export interface TikTokPostPublishNoLongerPubliclyAvailableContent {
    publish_id: string
    post_id: string
    publish_type: string
}
