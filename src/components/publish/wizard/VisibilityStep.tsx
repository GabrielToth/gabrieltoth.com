"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"
import { SiTiktok, SiYoutube } from "@icons-pack/react-simple-icons"
import { useTranslations } from "next-intl"
import { useCallback, useState, useEffect } from "react"
import type {
    PublishWizardState,
    TikTokMetadata,
    YouTubeMetadata,
} from "./types"
import { DEFAULT_TIKTOK_METADATA, DEFAULT_YOUTUBE_METADATA } from "./types"

interface VisibilityStepProps {
    state: PublishWizardState
    onStateChange: (state: PublishWizardState) => void
    onBack: () => void
    onNext: () => void
}

export default function VisibilityStep({
    state,
    onStateChange,
    onBack,
    onNext,
}: VisibilityStepProps) {
    const t = useTranslations("publish")
    const initialYouTube = state.platformMetadata.youtube as
        | YouTubeMetadata
        | undefined
    const [scheduleType, setScheduleType] = useState<"now" | "later">(() =>
        initialYouTube?.publishAt ||
        initialYouTube?.scheduledDate ||
        initialYouTube?.scheduledTime
            ? "later"
            : "now"
    )
    const [applyDefaultSchedule, setApplyDefaultSchedule] = useState(false)

    const hasYouTube = state.platformSelections.some(
        s => s.platformId === "youtube"
    )
    const hasTikTok = state.platformSelections.some(
        s => s.platformId === "tiktok"
    )
    const tiktokMeta = state.platformMetadata.tiktok as
        | TikTokMetadata
        | undefined
    const isTikTokInboxDraft =
        state.contentType === "video" && tiktokMeta?.publishMode === "inbox"
    const canPublishTikTok =
        !hasTikTok ||
        isTikTokInboxDraft ||
        (Boolean(tiktokMeta?.privacyLevel) &&
            tiktokMeta?.musicUsageConsent === true &&
            (!tiktokMeta.brandContentToggle ||
                tiktokMeta.brandedContentConsent))

    const youtubeMeta: YouTubeMetadata =
        (state.platformMetadata.youtube as YouTubeMetadata | undefined) ||
        DEFAULT_YOUTUBE_METADATA

    const setYouTubeMeta = useCallback(
        (update: Partial<YouTubeMetadata>) => {
            onStateChange({
                ...state,
                platformMetadata: {
                    ...state.platformMetadata,
                    youtube: { ...youtubeMeta, ...update },
                },
            })
        },
        [onStateChange, state, youtubeMeta]
    )

    const selectScheduleType = useCallback(
        (next: "now" | "later") => {
            setScheduleType(next)
            setApplyDefaultSchedule(next === "later")
            if (next === "now") {
                setYouTubeMeta({
                    scheduledDate: null,
                    scheduledTime: "",
                    publishAt: null,
                })
            }
        },
        [setYouTubeMeta]
    )

    // TikTok Direct Post publishes immediately. A future YouTube schedule
    // must not be allowed to continue while TikTok is still selected.
    const tiktokScheduleBlocked = hasTikTok && scheduleType === "later"

    // Set default schedule time to tomorrow at 10am if switching to schedule
    useEffect(() => {
        if (
            scheduleType === "later" &&
            applyDefaultSchedule &&
            !youtubeMeta.scheduledDate
        ) {
            const tomorrow = new Date()
            tomorrow.setDate(tomorrow.getDate() + 1)
            tomorrow.setHours(10, 0, 0, 0)
            setYouTubeMeta({
                scheduledDate: tomorrow,
                scheduledTime: "10:00",
            })
            setApplyDefaultSchedule(false)
        }
    }, [
        applyDefaultSchedule,
        scheduleType,
        setYouTubeMeta,
        youtubeMeta.scheduledDate,
    ])

    if (!hasYouTube && !hasTikTok) {
        return (
            <div className="space-y-6">
                <div>
                    <h2 className="text-xl font-semibold">
                        {t("step6.title")}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground dark:text-muted-foreground">
                        {t("step6.description")}
                    </p>
                </div>
                <Card>
                    <CardContent className="py-8 text-center text-sm text-muted-foreground">
                        {t("step6.noYouTube")}
                    </CardContent>
                </Card>
                <div className="flex justify-between border-t pt-4 dark:border-border">
                    <Button onClick={onBack} variant="outline">
                        {t("wizard.back")}
                    </Button>
                    <Button onClick={onNext}>{t("wizard.next")}</Button>
                </div>
            </div>
        )
    }

    if (!hasYouTube) {
        return (
            <div className="space-y-6">
                <div>
                    <h2 className="text-xl font-semibold">
                        {t("step6.title")}
                    </h2>
                </div>
                <TikTokPostSettings
                    state={state}
                    onStateChange={onStateChange}
                />
                <div className="flex justify-between border-t pt-4 dark:border-border">
                    <Button onClick={onBack} variant="outline">
                        {t("wizard.back")}
                    </Button>
                    <Button onClick={onNext} disabled={!canPublishTikTok}>
                        {t("wizard.next")}
                    </Button>
                </div>
            </div>
        )
    }

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">{t("step6.title")}</h2>
                <p className="mt-1 text-sm text-muted-foreground dark:text-muted-foreground">
                    {t("step6.description")}
                </p>
            </div>

            {/* Audience */}
            <Card className="border-l-4 border-l-red-500">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                        <SiYoutube className="h-5 w-5 text-red-600" />
                        {t("step6.audience")}
                        <Badge variant="secondary" className="ml-auto text-xs">
                            <SiYoutube className="mr-1 h-3 w-3" />
                            YouTube
                        </Badge>
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="space-y-3">
                        <Label>{t("step6.madeForKids")}</Label>
                        <div className="flex gap-4">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="madeForKids"
                                    checked={!youtubeMeta.madeForKids}
                                    onChange={() =>
                                        setYouTubeMeta({ madeForKids: false })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.madeForKidsNo")}
                                </span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="madeForKids"
                                    checked={youtubeMeta.madeForKids}
                                    onChange={() =>
                                        setYouTubeMeta({ madeForKids: true })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.madeForKidsYes")}
                                </span>
                            </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {t("step6.madeForKidsHint")}
                        </p>
                    </div>
                </CardContent>
            </Card>

            {/* Content: AI, Paid Promotion */}
            <Card className="border-l-4 border-l-red-500">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                        <SiYoutube className="h-5 w-5 text-red-600" />
                        {t("step6.content")}
                        <Badge variant="secondary" className="ml-auto text-xs">
                            <SiYoutube className="mr-1 h-3 w-3" />
                            YouTube
                        </Badge>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="space-y-3">
                        <Label>{t("step6.aiGenerated")}</Label>
                        <div className="flex gap-4">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="aiGenerated"
                                    checked={!youtubeMeta.aiGenerated}
                                    onChange={() =>
                                        setYouTubeMeta({ aiGenerated: false })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.aiGeneratedNo")}
                                </span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="aiGenerated"
                                    checked={youtubeMeta.aiGenerated}
                                    onChange={() =>
                                        setYouTubeMeta({ aiGenerated: true })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.aiGeneratedYes")}
                                </span>
                            </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {t("step6.aiGeneratedHint")}
                        </p>
                    </div>
                    <div className="space-y-3">
                        <Label>{t("step6.paidPromotion")}</Label>
                        <div className="flex gap-4">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="paidPromotion"
                                    checked={!youtubeMeta.paidPromotion}
                                    onChange={() =>
                                        setYouTubeMeta({ paidPromotion: false })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.paidPromotionNo")}
                                </span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="paidPromotion"
                                    checked={youtubeMeta.paidPromotion}
                                    onChange={() =>
                                        setYouTubeMeta({ paidPromotion: true })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.paidPromotionYes")}
                                </span>
                            </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {t("step6.paidPromotionHint")}
                        </p>
                    </div>
                </CardContent>
            </Card>

            {/* Monetization */}
            <Card className="border-l-4 border-l-red-500">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                        <SiYoutube className="h-5 w-5 text-red-600" />
                        {t("step6.monetization")}
                        <Badge variant="secondary" className="ml-auto text-xs">
                            <SiYoutube className="mr-1 h-3 w-3" />
                            YouTube
                        </Badge>
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="space-y-3">
                        <Label>{t("step6.monetizationTitle")}</Label>
                        <div className="flex gap-4">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="monetization"
                                    checked={youtubeMeta.monetization}
                                    onChange={() =>
                                        setYouTubeMeta({ monetization: true })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.monetizationYes")}
                                </span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="monetization"
                                    checked={!youtubeMeta.monetization}
                                    onChange={() =>
                                        setYouTubeMeta({ monetization: false })
                                    }
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.monetizationNo")}
                                </span>
                            </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {t("step6.monetizationHint")}
                        </p>
                    </div>
                </CardContent>
            </Card>

            {/* Cards and End Screens */}
            <Card className="border-l-4 border-l-red-500">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                        <SiYoutube className="h-5 w-5 text-red-600" />
                        {t("step6.cards")}
                        <Badge variant="secondary" className="ml-auto text-xs">
                            <SiYoutube className="mr-1 h-3 w-3" />
                            YouTube
                        </Badge>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <p className="text-xs text-muted-foreground">
                        {t("step6.cardsHint")}
                    </p>
                    <div className="space-y-3">
                        <div>
                            <Label htmlFor="video-link-start">
                                {t("step6.addVideoStart")}
                            </Label>
                            <Input
                                id="video-link-start"
                                value={youtubeMeta.linkedVideoStart}
                                onChange={e =>
                                    setYouTubeMeta({
                                        linkedVideoStart: e.target.value,
                                    })
                                }
                                placeholder={t("step6.videoUrlPlaceholder")}
                                className="mt-1"
                            />
                        </div>
                        <div>
                            <Label htmlFor="video-link-end">
                                {t("step6.addVideoEnd")}
                            </Label>
                            <Input
                                id="video-link-end"
                                value={youtubeMeta.linkedVideoEnd}
                                onChange={e =>
                                    setYouTubeMeta({
                                        linkedVideoEnd: e.target.value,
                                    })
                                }
                                placeholder={t("step6.videoUrlPlaceholder")}
                                className="mt-1"
                            />
                        </div>
                    </div>
                </CardContent>
            </Card>

            {/* Privacy and Scheduling */}
            <Card className="border-l-4 border-l-red-500">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                        <SiYoutube className="h-5 w-5 text-red-600" />
                        {t("step6.privacy")}
                        <Badge variant="secondary" className="ml-auto text-xs">
                            <SiYoutube className="mr-1 h-3 w-3" />
                            YouTube
                        </Badge>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    {/* Privacy Status */}
                    <div className="space-y-2">
                        <Label>{t("step6.privacyStatus")}</Label>
                        <Select
                            value={youtubeMeta.privacyStatus}
                            onValueChange={(
                                v: "public" | "unlisted" | "private"
                            ) => setYouTubeMeta({ privacyStatus: v })}
                        >
                            <SelectTrigger>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="public">
                                    {t("step6.public")}
                                </SelectItem>
                                <SelectItem value="unlisted">
                                    {t("step6.unlisted")}
                                </SelectItem>
                                <SelectItem value="private">
                                    {t("step6.private")}
                                </SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    {/* Members-only toggle */}
                    <div className="space-y-3 border-t pt-3 dark:border-border">
                        <div className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                id="membersOnly"
                                checked={youtubeMeta.membersOnly}
                                onChange={e =>
                                    setYouTubeMeta({
                                        membersOnly: e.target.checked,
                                    })
                                }
                                className="h-4 w-4 rounded border-input"
                            />
                            <Label
                                htmlFor="membersOnly"
                                className="cursor-pointer"
                            >
                                {t("step6.membersOnly")}
                            </Label>
                        </div>
                        <p className="text-xs text-muted-foreground ml-6">
                            {t("step6.membersOnlyHint")}
                        </p>
                    </div>

                    {/* Schedule type */}
                    <div className="space-y-3 border-t pt-3 dark:border-border">
                        <div className="flex gap-4">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="scheduleType"
                                    checked={scheduleType === "now"}
                                    onChange={() => selectScheduleType("now")}
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.scheduleNow")}
                                </span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="scheduleType"
                                    checked={scheduleType === "later"}
                                    onChange={() => selectScheduleType("later")}
                                    className="h-4 w-4"
                                />
                                <span className="text-sm text-foreground dark:text-foreground">
                                    {t("step6.scheduleLater")}
                                </span>
                            </label>
                        </div>

                        {scheduleType === "later" && (
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <Label htmlFor="schedule-date">
                                        {t("step6.scheduleDate")}
                                    </Label>
                                    <Input
                                        id="schedule-date"
                                        type="date"
                                        value={
                                            youtubeMeta.scheduledDate
                                                ? youtubeMeta.scheduledDate
                                                      .toISOString()
                                                      .split("T")[0]
                                                : ""
                                        }
                                        onChange={e => {
                                            const dateVal = e.target.value
                                            const d = dateVal
                                                ? new Date(
                                                      dateVal +
                                                          "T" +
                                                          (youtubeMeta.scheduledTime ||
                                                              "10:00")
                                                  )
                                                : null
                                            setYouTubeMeta({
                                                scheduledDate: d,
                                            })
                                        }}
                                        className="mt-1"
                                    />
                                </div>
                                <div>
                                    <Label htmlFor="schedule-time">
                                        {t("step6.scheduleTime")}
                                    </Label>
                                    <Input
                                        id="schedule-time"
                                        type="time"
                                        value={youtubeMeta.scheduledTime}
                                        onChange={e =>
                                            setYouTubeMeta({
                                                scheduledTime: e.target.value,
                                            })
                                        }
                                        className="mt-1"
                                    />
                                </div>
                            </div>
                        )}

                        {scheduleType === "later" && (
                            <div className="rounded bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
                                {t("step6.scheduleWarning")}
                            </div>
                        )}

                        {tiktokScheduleBlocked && (
                            <div
                                role="alert"
                                className="rounded bg-destructive/10 p-3 text-xs text-destructive"
                            >
                                {t("step6.tiktokScheduleBlocked")}
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>

            {hasTikTok && (
                <TikTokPostSettings
                    state={state}
                    onStateChange={onStateChange}
                />
            )}

            {/* Navigation */}
            <div className="flex justify-between border-t pt-4 dark:border-border">
                <Button onClick={onBack} variant="outline">
                    {t("wizard.back")}
                </Button>
                <Button
                    onClick={onNext}
                    disabled={!canPublishTikTok || tiktokScheduleBlocked}
                >
                    {t("wizard.next")}
                </Button>
            </div>
        </div>
    )
}

function TikTokPostSettings({
    state,
    onStateChange,
}: {
    state: PublishWizardState
    onStateChange: (state: PublishWizardState) => void
}) {
    const t = useTranslations("publish")
    const meta =
        (state.platformMetadata.tiktok as TikTokMetadata | undefined) ||
        DEFAULT_TIKTOK_METADATA
    const [creatorError, setCreatorError] = useState(false)

    const update = useCallback(
        (patch: Partial<TikTokMetadata>) => {
            onStateChange({
                ...state,
                platformMetadata: {
                    ...state.platformMetadata,
                    tiktok: { ...meta, ...patch },
                },
            })
        },
        [meta, onStateChange, state]
    )

    useEffect(() => {
        let cancelled = false
        async function loadCreator() {
            if (state.contentType !== "video" || meta.publishMode === "inbox") {
                return
            }
            if (meta.privacyLevelOptions.length > 0) return
            try {
                const response = await fetch(
                    "/api/platform/tiktok/creator-info"
                )
                if (!response.ok) throw new Error("creator info failed")
                const data = await response.json()
                if (cancelled) return
                update({
                    privacyLevelOptions: data.privacyLevelOptions,
                    maxVideoPostDurationSec: data.maxVideoPostDurationSec,
                    commentDisabled: data.commentDisabled,
                    duetDisabled: data.duetDisabled,
                    stitchDisabled: data.stitchDisabled,
                    disableComment: data.commentDisabled,
                    disableDuet: data.duetDisabled,
                    disableStitch: data.stitchDisabled,
                    creatorUsername: data.creatorUsername || "",
                })
            } catch {
                if (!cancelled) setCreatorError(true)
            }
        }
        void loadCreator()
        return () => {
            cancelled = true
        }
    }, [
        meta.privacyLevelOptions.length,
        meta.publishMode,
        state.contentType,
        update,
    ])

    return (
        <Card className="border-l-4 border-l-foreground">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                    <SiTiktok className="h-5 w-5" />
                    {t("tiktok.settingsTitle")}
                    {meta.creatorUsername && (
                        <Badge variant="secondary" className="ml-auto">
                            @{meta.creatorUsername}
                        </Badge>
                    )}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                {state.contentType === "video" && (
                    <fieldset className="space-y-2">
                        <legend className="text-sm font-medium">
                            {t("tiktok.deliveryMode")}
                        </legend>
                        <label className="flex items-start gap-2">
                            <input
                                type="radio"
                                name="tiktok-publish-mode"
                                value="direct"
                                checked={meta.publishMode === "direct"}
                                onChange={() =>
                                    update({ publishMode: "direct" })
                                }
                            />
                            <span className="text-sm">
                                {t("tiktok.directPostMode")}
                            </span>
                        </label>
                        <label className="flex items-start gap-2">
                            <input
                                type="radio"
                                name="tiktok-publish-mode"
                                value="inbox"
                                checked={meta.publishMode === "inbox"}
                                onChange={() =>
                                    update({ publishMode: "inbox" })
                                }
                            />
                            <span className="text-sm">
                                {t("tiktok.inboxDraftMode")}
                            </span>
                        </label>
                    </fieldset>
                )}
                {state.contentType === "video" &&
                meta.publishMode === "inbox" ? (
                    <p className="rounded-md border p-3 text-sm text-muted-foreground">
                        {t("tiktok.inboxDraftInstructions")}
                    </p>
                ) : (
                    <>
                        {creatorError && (
                            <p className="text-sm text-destructive">
                                {t("tiktok.creatorInfoFailed")}
                            </p>
                        )}
                        <div className="space-y-2">
                            <Label>{t("tiktok.privacy")}</Label>
                            <Select
                                value={meta.privacyLevel}
                                onValueChange={privacyLevel =>
                                    update({ privacyLevel })
                                }
                            >
                                <SelectTrigger>
                                    <SelectValue
                                        placeholder={t(
                                            "tiktok.privacyPlaceholder"
                                        )}
                                    />
                                </SelectTrigger>
                                <SelectContent>
                                    {meta.privacyLevelOptions.map(option => (
                                        <SelectItem key={option} value={option}>
                                            {t(
                                                `tiktok.privacyLevels.${option}`
                                            )}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground">
                                {t("tiktok.privateReviewNote")}
                            </p>
                        </div>
                        {(
                            [
                                [
                                    "disableComment",
                                    "allowComment",
                                    meta.commentDisabled,
                                ],
                                ["disableDuet", "allowDuet", meta.duetDisabled],
                                [
                                    "disableStitch",
                                    "allowStitch",
                                    meta.stitchDisabled,
                                ],
                            ] as const
                        ).map(([field, label, locked]) => (
                            <label
                                key={field}
                                className="flex items-center gap-2"
                            >
                                <input
                                    type="checkbox"
                                    checked={!meta[field]}
                                    disabled={locked}
                                    onChange={event =>
                                        update({
                                            [field]: !event.target.checked,
                                        })
                                    }
                                />
                                <span className="text-sm">
                                    {t(`tiktok.${label}`)}
                                </span>
                            </label>
                        ))}
                        <label className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                checked={meta.brandOrganicToggle}
                                disabled={meta.brandContentToggle}
                                onChange={event =>
                                    update({
                                        brandOrganicToggle:
                                            event.target.checked,
                                    })
                                }
                            />
                            <span className="text-sm">
                                {t("tiktok.brandOrganic")}
                            </span>
                        </label>
                        <label className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                checked={meta.brandContentToggle}
                                disabled={meta.brandOrganicToggle}
                                onChange={event =>
                                    update({
                                        brandContentToggle:
                                            event.target.checked,
                                        brandedContentConsent: false,
                                    })
                                }
                            />
                            <span className="text-sm">
                                {t("tiktok.brandContent")}
                            </span>
                        </label>
                        <label className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                checked={meta.isAigc}
                                onChange={event =>
                                    update({ isAigc: event.target.checked })
                                }
                            />
                            <span className="text-sm">
                                {t("tiktok.aiGenerated")}
                            </span>
                        </label>
                        <label className="flex items-start gap-2">
                            <input
                                type="checkbox"
                                checked={meta.musicUsageConsent}
                                onChange={event =>
                                    update({
                                        musicUsageConsent: event.target.checked,
                                    })
                                }
                            />
                            <span className="text-sm">
                                {t("tiktok.musicConsentBefore")}{" "}
                                <a
                                    className="underline"
                                    href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    {t("tiktok.musicConsentLink")}
                                </a>
                            </span>
                        </label>
                        {meta.brandContentToggle && (
                            <label className="flex items-start gap-2">
                                <input
                                    type="checkbox"
                                    checked={meta.brandedContentConsent}
                                    onChange={event =>
                                        update({
                                            brandedContentConsent:
                                                event.target.checked,
                                        })
                                    }
                                />
                                <span className="text-sm">
                                    {t("tiktok.brandConsentBefore")}{" "}
                                    <a
                                        className="underline"
                                        href="https://www.tiktok.com/legal/page/global/bc-policy/en"
                                        target="_blank"
                                        rel="noreferrer"
                                    >
                                        {t("tiktok.brandConsentLink")}
                                    </a>
                                </span>
                            </label>
                        )}
                    </>
                )}
            </CardContent>
        </Card>
    )
}
