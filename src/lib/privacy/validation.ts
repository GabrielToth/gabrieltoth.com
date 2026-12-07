/**
 * Input validation for privacy request APIs.
 *
 * Rejects wrong types, extra fields, oversized strings, and prototype
 * pollution keys before any database work happens.
 */

import {
    PRIVACY_PLATFORMS,
    PRIVACY_REQUEST_STATUSES,
    PRIVACY_REQUEST_TYPES,
    type PrivacyPlatform,
    type PrivacyRequestStatus,
    type PrivacyRequestType,
} from "./types"

export const MAX_REASON_LENGTH = 2000
export const MAX_NOTES_LENGTH = 2000
export const MAX_PAGE_SIZE = 100
export const DEFAULT_PAGE_SIZE = 25
const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"])

export type ValidationResult<T> =
    | { ok: true; value: T }
    | { ok: false; error: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function rejectDangerousKeys(body: Record<string, unknown>): string | null {
    for (const key of Object.keys(body)) {
        if (DANGEROUS_KEYS.has(key)) {
            return "Invalid field name"
        }
    }
    return null
}

function rejectExtraKeys(
    body: Record<string, unknown>,
    allowed: Set<string>
): string | null {
    for (const key of Object.keys(body)) {
        if (!allowed.has(key)) {
            return `Unexpected field: ${key}`
        }
    }
    return null
}

export interface CreatePrivacyRequestInput {
    type: PrivacyRequestType
    platform: PrivacyPlatform | null
    reason: string | null
}

export function validateCreateInput(
    body: unknown
): ValidationResult<CreatePrivacyRequestInput> {
    if (!isPlainObject(body)) {
        return { ok: false, error: "Body must be a JSON object" }
    }

    const dangerous = rejectDangerousKeys(body)
    if (dangerous) return { ok: false, error: dangerous }

    const extra = rejectExtraKeys(body, new Set(["type", "platform", "reason"]))
    if (extra) return { ok: false, error: extra }

    const rawType = body.type
    if (typeof rawType !== "string") {
        return { ok: false, error: "Type must be a string" }
    }
    if (!(PRIVACY_REQUEST_TYPES as readonly string[]).includes(rawType)) {
        return { ok: false, error: "Invalid request type" }
    }

    let platform: PrivacyPlatform | null = null
    if (body.platform !== undefined && body.platform !== null) {
        if (typeof body.platform !== "string") {
            return { ok: false, error: "Platform must be a string" }
        }
        if (!(PRIVACY_PLATFORMS as readonly string[]).includes(body.platform)) {
            return { ok: false, error: "Invalid platform" }
        }
        platform = body.platform as PrivacyPlatform
    }

    let reason: string | null = null
    if (body.reason !== undefined && body.reason !== null) {
        if (typeof body.reason !== "string") {
            return { ok: false, error: "Reason must be a string" }
        }
        const trimmed = body.reason.trim()
        if (trimmed.length > MAX_REASON_LENGTH) {
            return {
                ok: false,
                error: `Reason must be at most ${MAX_REASON_LENGTH} characters`,
            }
        }
        reason = trimmed.length > 0 ? trimmed : null
    }

    return {
        ok: true,
        value: {
            type: rawType as PrivacyRequestType,
            platform,
            reason,
        },
    }
}

export interface CancelPrivacyRequestInput {
    id: string
}

export function validateCancelInput(
    body: unknown
): ValidationResult<CancelPrivacyRequestInput> {
    if (!isPlainObject(body)) {
        return { ok: false, error: "Body must be a JSON object" }
    }

    const dangerous = rejectDangerousKeys(body)
    if (dangerous) return { ok: false, error: dangerous }

    const extra = rejectExtraKeys(body, new Set(["id"]))
    if (extra) return { ok: false, error: extra }

    if (typeof body.id !== "string" || !UUID_RE.test(body.id)) {
        return { ok: false, error: "Invalid request id" }
    }

    return { ok: true, value: { id: body.id } }
}

export interface AdminPatchInput {
    id: string
    status?: PrivacyRequestStatus
    notes?: string | null
    assignedAdmin?: string | null
    processedAt?: string | null
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

export function validateAdminPatchInput(
    body: unknown
): ValidationResult<AdminPatchInput> {
    if (!isPlainObject(body)) {
        return { ok: false, error: "Body must be a JSON object" }
    }

    const dangerous = rejectDangerousKeys(body)
    if (dangerous) return { ok: false, error: dangerous }

    const extra = rejectExtraKeys(
        body,
        new Set(["id", "status", "notes", "assignedAdmin", "processedAt"])
    )
    if (extra) return { ok: false, error: extra }

    if (typeof body.id !== "string" || !UUID_RE.test(body.id)) {
        return { ok: false, error: "Invalid request id" }
    }

    const patch: AdminPatchInput = { id: body.id }
    let hasChange = false

    if (body.status !== undefined) {
        if (typeof body.status !== "string") {
            return { ok: false, error: "Status must be a string" }
        }
        if (
            !(PRIVACY_REQUEST_STATUSES as readonly string[]).includes(
                body.status
            )
        ) {
            return { ok: false, error: "Invalid status" }
        }
        patch.status = body.status as PrivacyRequestStatus
        hasChange = true
    }

    if (body.notes !== undefined) {
        if (body.notes !== null && typeof body.notes !== "string") {
            return { ok: false, error: "Notes must be a string" }
        }
        if (
            typeof body.notes === "string" &&
            body.notes.length > MAX_NOTES_LENGTH
        ) {
            return {
                ok: false,
                error: `Notes must be at most ${MAX_NOTES_LENGTH} characters`,
            }
        }
        patch.notes = typeof body.notes === "string" ? body.notes.trim() : null
        hasChange = true
    }

    if (body.assignedAdmin !== undefined) {
        if (body.assignedAdmin !== null) {
            if (
                typeof body.assignedAdmin !== "string" ||
                !UUID_RE.test(body.assignedAdmin)
            ) {
                return { ok: false, error: "Invalid assigned admin id" }
            }
        }
        patch.assignedAdmin =
            body.assignedAdmin === null ? null : body.assignedAdmin
        hasChange = true
    }

    if (body.processedAt !== undefined) {
        if (body.processedAt !== null) {
            if (
                typeof body.processedAt !== "string" ||
                !ISO_DATE_RE.test(body.processedAt) ||
                Number.isNaN(Date.parse(body.processedAt))
            ) {
                return {
                    ok: false,
                    error: "processedAt must be an ISO-8601 timestamp",
                }
            }
        }
        patch.processedAt = body.processedAt === null ? null : body.processedAt
        hasChange = true
    }

    if (!hasChange) {
        return { ok: false, error: "No updatable fields provided" }
    }

    return { ok: true, value: patch }
}

export interface AdminListFilters {
    status: PrivacyRequestStatus | null
    type: PrivacyRequestType | null
    userId: string | null
    email: string | null
    from: string | null
    to: string | null
    page: number
    pageSize: number
}

function parsePositiveInt(
    raw: string | null,
    fallback: number,
    max: number
): ValidationResult<number> {
    if (raw === null || raw === "") {
        return { ok: true, value: fallback }
    }
    if (!/^\d+$/.test(raw)) {
        return { ok: false, error: "Invalid pagination parameter" }
    }
    const value = Number(raw)
    if (!Number.isSafeInteger(value) || value < 1 || value > max) {
        return { ok: false, error: "Invalid pagination parameter" }
    }
    return { ok: true, value }
}

export function validateAdminListParams(
    searchParams: URLSearchParams
): ValidationResult<AdminListFilters> {
    const allowed = new Set([
        "status",
        "type",
        "userId",
        "email",
        "from",
        "to",
        "page",
        "pageSize",
    ])
    for (const key of searchParams.keys()) {
        if (!allowed.has(key)) {
            return { ok: false, error: `Unexpected parameter: ${key}` }
        }
    }

    let status: PrivacyRequestStatus | null = null
    const rawStatus = searchParams.get("status")
    if (rawStatus !== null && rawStatus !== "") {
        if (
            !(PRIVACY_REQUEST_STATUSES as readonly string[]).includes(rawStatus)
        ) {
            return { ok: false, error: "Invalid status filter" }
        }
        status = rawStatus as PrivacyRequestStatus
    }

    let type: PrivacyRequestType | null = null
    const rawType = searchParams.get("type")
    if (rawType !== null && rawType !== "") {
        if (!(PRIVACY_REQUEST_TYPES as readonly string[]).includes(rawType)) {
            return { ok: false, error: "Invalid type filter" }
        }
        type = rawType as PrivacyRequestType
    }

    let userId: string | null = null
    const rawUserId = searchParams.get("userId")
    if (rawUserId !== null && rawUserId !== "") {
        if (!UUID_RE.test(rawUserId)) {
            return { ok: false, error: "Invalid userId filter" }
        }
        userId = rawUserId
    }

    let email: string | null = null
    const rawEmail = searchParams.get("email")
    if (rawEmail !== null && rawEmail !== "") {
        if (rawEmail.length > 254 || rawEmail.includes("%")) {
            return { ok: false, error: "Invalid email filter" }
        }
        email = rawEmail.trim().toLowerCase()
    }

    const dateFilter = (name: string): ValidationResult<string | null> => {
        const raw = searchParams.get(name)
        if (raw === null || raw === "") return { ok: true, value: null }
        if (!ISO_DATE_RE.test(raw) || Number.isNaN(Date.parse(raw))) {
            return { ok: false, error: `Invalid ${name} filter` }
        }
        return { ok: true, value: raw }
    }

    const from = dateFilter("from")
    if (!from.ok) return from
    const to = dateFilter("to")
    if (!to.ok) return to

    const page = parsePositiveInt(searchParams.get("page"), 1, 10000)
    if (!page.ok) return page
    const pageSize = parsePositiveInt(
        searchParams.get("pageSize"),
        DEFAULT_PAGE_SIZE,
        MAX_PAGE_SIZE
    )
    if (!pageSize.ok) return pageSize

    return {
        ok: true,
        value: {
            status,
            type,
            userId,
            email,
            from: from.value,
            to: to.value,
            page: page.value,
            pageSize: pageSize.value,
        },
    }
}
