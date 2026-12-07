/**
 * Privacy request domain types shared by user-facing and admin APIs.
 */

export const PRIVACY_REQUEST_TYPES = [
    "access",
    "rectification",
    "erasure",
    "revoke_platform",
    "export",
] as const

export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number]

export const PRIVACY_REQUEST_STATUSES = [
    "pending",
    "under_review",
    "completed",
    "canceled",
    "failed",
] as const

export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number]

export const PRIVACY_PLATFORMS = [
    "youtube",
    "facebook",
    "instagram",
    "tiktok",
    "twitter",
    "linkedin",
    "twitch",
    "kick",
] as const

export type PrivacyPlatform = (typeof PRIVACY_PLATFORMS)[number]

export interface PrivacyRequestRow {
    id: string
    user_id: string
    type: PrivacyRequestType
    status: PrivacyRequestStatus
    platform: PrivacyPlatform | null
    reason: string | null
    admin_notes: string | null
    assigned_admin_id: string | null
    processed_at: string | Date | null
    created_at: string | Date
    updated_at: string | Date
    completed_at: string | Date | null
}

export interface PrivacyRequestListItem {
    id: string
    userId: string
    userEmail: string | null
    userName: string | null
    type: PrivacyRequestType
    status: PrivacyRequestStatus
    platform: PrivacyPlatform | null
    reason: string | null
    adminNotes: string | null
    assignedAdminId: string | null
    assignedAdminEmail: string | null
    processedAt: string | null
    createdAt: string
    updatedAt: string
    completedAt: string | null
}
