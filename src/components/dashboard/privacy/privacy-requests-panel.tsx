"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { logger } from "@/lib/logger"
import { useLocale, useTranslations } from "next-intl"
import { useCallback, useEffect, useRef, useState } from "react"

/**
 * Data subject request types supported by the privacy API.
 * Mirrors the `type` enum of the `privacy_requests` table.
 */
export const PRIVACY_REQUEST_TYPES = [
    "access",
    "rectification",
    "erasure",
    "revoke_platform",
    "export",
] as const

export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number]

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

export const PRIVACY_REQUEST_STATUSES = [
    "pending",
    "under_review",
    "completed",
    "canceled",
    "failed",
] as const

export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number]

/** A privacy request as returned by GET /api/privacy/requests. */
export interface PrivacyRequest {
    id: string
    type: PrivacyRequestType
    status: PrivacyRequestStatus
    platform: PrivacyPlatform | null
    reason: string | null
    createdAt: string
    updatedAt: string
    completedAt: string | null
}

const REQUESTS_ENDPOINT = "/api/privacy/requests"
const CSRF_ENDPOINT = "/api/auth/csrf"
const REASON_MAX_LENGTH = 2000

const TYPE_LABEL_KEY: Record<PrivacyRequestType, string> = {
    access: "typeAccess",
    rectification: "typeRectification",
    erasure: "typeErasure",
    revoke_platform: "typeRevokePlatform",
    export: "typeExport",
}

const STATUS_LABEL_KEY: Record<PrivacyRequestStatus, string> = {
    pending: "statusPending",
    under_review: "statusUnderReview",
    completed: "statusCompleted",
    canceled: "statusCanceled",
    failed: "statusFailed",
}

const STATUS_STYLE: Record<PrivacyRequestStatus, string> = {
    pending: "bg-warning-bg text-warning",
    under_review: "bg-muted text-foreground",
    completed: "bg-success-bg text-success",
    canceled: "bg-muted text-muted-foreground",
    failed: "bg-error-bg text-error",
}

function isPrivacyRequest(value: unknown): value is PrivacyRequest {
    if (typeof value !== "object" || value === null) return false
    const candidate = value as Record<string, unknown>
    return (
        typeof candidate.id === "string" &&
        typeof candidate.type === "string" &&
        typeof candidate.status === "string" &&
        typeof candidate.createdAt === "string"
    )
}

/**
 * PrivacyRequestsPanel
 * Subject-facing panel for data protection requests (LGPD/GDPR):
 * lists the signed-in user's requests, creates new ones, and cancels
 * pending ones. Every state-changing call carries a CSRF token fetched
 * from the session endpoint and sent both as the `X-CSRF-Token` header
 * and in the JSON body.
 */
export function PrivacyRequestsPanel() {
    const t = useTranslations("dashboard.privacy")
    const locale = useLocale()

    const [requests, setRequests] = useState<PrivacyRequest[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [loadError, setLoadError] = useState(false)
    const [csrfToken, setCsrfToken] = useState<string | null>(null)

    const [isFormOpen, setIsFormOpen] = useState(false)
    const [requestType, setRequestType] = useState<PrivacyRequestType>("access")
    const [platform, setPlatform] = useState<string>("none")
    const [reason, setReason] = useState("")
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [cancellingId, setCancellingId] = useState<string | null>(null)
    const [cancelError, setCancelError] = useState<string | null>(null)

    const isMountedRef = useRef(true)
    useEffect(() => {
        isMountedRef.current = true
        return () => {
            isMountedRef.current = false
        }
    }, [])

    const loadCsrfToken = useCallback(async (): Promise<string | null> => {
        try {
            const response = await fetch(CSRF_ENDPOINT)
            const data = await response.json()
            if (data?.success && data?.data?.csrfToken) {
                if (isMountedRef.current) setCsrfToken(data.data.csrfToken)
                return data.data.csrfToken as string
            }
        } catch (error) {
            logger.warn("Failed to fetch CSRF token for privacy requests", {
                context: "Privacy",
                error: error as Error,
            })
        }
        return null
    }, [])

    const loadRequests = useCallback(async () => {
        setIsLoading(true)
        setLoadError(false)
        try {
            const response = await fetch(REQUESTS_ENDPOINT)
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const data = await response.json()
            const list: unknown[] = Array.isArray(data?.data)
                ? data.data
                : Array.isArray(data?.data?.requests)
                  ? data.data.requests
                  : []
            if (isMountedRef.current) {
                setRequests(list.filter(isPrivacyRequest))
            }
        } catch (error) {
            logger.error("Failed to load privacy requests", {
                context: "Privacy",
                error: error as Error,
            })
            if (isMountedRef.current) setLoadError(true)
        } finally {
            if (isMountedRef.current) setIsLoading(false)
        }
    }, [])

    useEffect(() => {
        loadCsrfToken()
        loadRequests()
    }, [loadCsrfToken, loadRequests])

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        setSubmitError(null)

        const token = csrfToken ?? (await loadCsrfToken())
        if (!token) {
            setSubmitError(t("securityTokenError"))
            return
        }

        const trimmedReason = reason.trim()
        const payload: {
            type: PrivacyRequestType
            platform?: PrivacyPlatform
            reason?: string
            csrfToken: string
        } = { type: requestType, csrfToken: token }
        if (platform !== "none") {
            payload.platform = platform as PrivacyPlatform
        }
        if (trimmedReason.length > 0) payload.reason = trimmedReason

        setIsSubmitting(true)
        try {
            const response = await fetch(REQUESTS_ENDPOINT, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-CSRF-Token": token,
                },
                body: JSON.stringify(payload),
            })
            const data = await response.json().catch(() => null)
            if (!isMountedRef.current) return
            if (!response.ok || data?.success === false) {
                setSubmitError(t("submitError"))
                return
            }
            setIsFormOpen(false)
            setRequestType("access")
            setPlatform("none")
            setReason("")
            await loadRequests()
        } catch (error) {
            logger.error("Failed to create privacy request", {
                context: "Privacy",
                error: error as Error,
            })
            if (isMountedRef.current) setSubmitError(t("submitError"))
        } finally {
            if (isMountedRef.current) setIsSubmitting(false)
        }
    }

    const handleCancel = async (requestId: string) => {
        setCancelError(null)
        const token = csrfToken ?? (await loadCsrfToken())
        if (!token) {
            setCancelError(t("securityTokenError"))
            return
        }

        setCancellingId(requestId)
        try {
            const response = await fetch(
                `${REQUESTS_ENDPOINT}/${encodeURIComponent(requestId)}/cancel`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRF-Token": token,
                    },
                    body: JSON.stringify({ csrfToken: token }),
                }
            )
            const data = await response.json().catch(() => null)
            if (!isMountedRef.current) return
            if (!response.ok || data?.success === false) {
                setCancelError(t("cancelError"))
                return
            }
            await loadRequests()
        } catch (error) {
            logger.error("Failed to cancel privacy request", {
                context: "Privacy",
                error: error as Error,
            })
            if (isMountedRef.current) setCancelError(t("cancelError"))
        } finally {
            if (isMountedRef.current) setCancellingId(null)
        }
    }

    const formatDate = (isoDate: string) => {
        const date = new Date(isoDate)
        if (Number.isNaN(date.getTime())) return isoDate
        return new Intl.DateTimeFormat(locale, {
            dateStyle: "medium",
            timeStyle: "short",
        }).format(date)
    }

    return (
        <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold text-foreground">
                        {t("title")}
                    </h1>
                    <p className="mt-2 text-muted-foreground">
                        {t("description")}
                    </p>
                </div>
                {!isFormOpen && (
                    <Button
                        onClick={() => setIsFormOpen(true)}
                        className="min-h-11 shrink-0"
                    >
                        {t("newRequest")}
                    </Button>
                )}
            </div>

            {isFormOpen && (
                <Card>
                    <CardHeader>
                        <CardTitle>{t("newRequest")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <form
                            onSubmit={handleSubmit}
                            className="space-y-4"
                            noValidate
                        >
                            <div className="space-y-2">
                                <Label htmlFor="privacy-request-type">
                                    {t("requestType")}
                                </Label>
                                <Select
                                    value={requestType}
                                    onValueChange={value =>
                                        setRequestType(
                                            value as PrivacyRequestType
                                        )
                                    }
                                >
                                    <SelectTrigger
                                        id="privacy-request-type"
                                        className="min-h-11"
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {PRIVACY_REQUEST_TYPES.map(type => (
                                            <SelectItem key={type} value={type}>
                                                {t(TYPE_LABEL_KEY[type])}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="privacy-request-platform">
                                    {t("platform")}
                                </Label>
                                <Select
                                    value={platform}
                                    onValueChange={setPlatform}
                                >
                                    <SelectTrigger
                                        id="privacy-request-platform"
                                        className="min-h-11"
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">
                                            {t("platformNone")}
                                        </SelectItem>
                                        {PRIVACY_PLATFORMS.map(item => (
                                            <SelectItem key={item} value={item}>
                                                {item}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="privacy-request-reason">
                                    {t("reason")}
                                </Label>
                                <Textarea
                                    id="privacy-request-reason"
                                    value={reason}
                                    maxLength={REASON_MAX_LENGTH}
                                    placeholder={t("reasonPlaceholder")}
                                    onChange={event =>
                                        setReason(event.target.value)
                                    }
                                />
                            </div>

                            {requestType === "erasure" && (
                                <p
                                    role="note"
                                    className="rounded-md bg-warning-bg p-3 text-sm text-warning"
                                >
                                    {t("erasureWarning")}
                                </p>
                            )}

                            {submitError && (
                                <p
                                    role="alert"
                                    className="rounded-md bg-error-bg p-3 text-sm text-error"
                                >
                                    {submitError}
                                </p>
                            )}

                            <div className="flex gap-2">
                                <Button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className="min-h-11"
                                >
                                    {isSubmitting
                                        ? t("submitting")
                                        : t("submit")}
                                </Button>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    className="min-h-11"
                                    onClick={() => {
                                        setIsFormOpen(false)
                                        setSubmitError(null)
                                    }}
                                >
                                    {t("cancel")}
                                </Button>
                            </div>
                        </form>
                    </CardContent>
                </Card>
            )}

            <section aria-labelledby="privacy-requests-heading">
                <h2
                    id="privacy-requests-heading"
                    className="mb-3 text-lg font-semibold text-foreground"
                >
                    {t("yourRequests")}
                </h2>

                {cancelError && (
                    <p
                        role="alert"
                        className="mb-3 rounded-md bg-error-bg p-3 text-sm text-error"
                    >
                        {cancelError}
                    </p>
                )}

                {isLoading ? (
                    <p className="text-sm text-muted-foreground">
                        {t("title")}...
                    </p>
                ) : loadError ? (
                    <div className="rounded-md bg-error-bg p-4 text-sm text-error">
                        <p>{t("loadError")}</p>
                        <Button
                            variant="ghost"
                            className="mt-2 min-h-11"
                            onClick={loadRequests}
                        >
                            {t("retry")}
                        </Button>
                    </div>
                ) : requests.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {t("empty")}
                    </p>
                ) : (
                    <ul className="space-y-3">
                        {requests.map(request => (
                            <li key={request.id}>
                                <Card>
                                    <CardContent className="flex items-start justify-between gap-4 pt-6">
                                        <div className="space-y-1">
                                            <p className="font-medium text-foreground">
                                                {t(
                                                    TYPE_LABEL_KEY[
                                                        request.type
                                                    ] ?? "typeAccess"
                                                )}
                                            </p>
                                            <p className="text-xs text-muted-foreground">
                                                {t("createdAt", {
                                                    date: formatDate(
                                                        request.createdAt
                                                    ),
                                                })}
                                                {request.platform
                                                    ? ` · ${request.platform}`
                                                    : ""}
                                            </p>
                                            {request.reason && (
                                                <p className="text-sm text-muted-foreground">
                                                    {request.reason}
                                                </p>
                                            )}
                                        </div>
                                        <div className="flex shrink-0 flex-col items-end gap-2">
                                            <span
                                                className={`rounded-full px-2 py-1 text-xs font-medium ${
                                                    STATUS_STYLE[
                                                        request.status
                                                    ] ??
                                                    "bg-muted text-muted-foreground"
                                                }`}
                                            >
                                                {t(
                                                    STATUS_LABEL_KEY[
                                                        request.status
                                                    ] ?? "statusPending"
                                                )}
                                            </span>
                                            {request.status === "pending" && (
                                                <Button
                                                    variant="ghost"
                                                    className="min-h-11 text-error"
                                                    disabled={
                                                        cancellingId ===
                                                        request.id
                                                    }
                                                    onClick={() =>
                                                        handleCancel(request.id)
                                                    }
                                                >
                                                    {cancellingId === request.id
                                                        ? t("cancelling")
                                                        : t("cancelRequest")}
                                                </Button>
                                            )}
                                        </div>
                                    </CardContent>
                                </Card>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    )
}

export default PrivacyRequestsPanel
