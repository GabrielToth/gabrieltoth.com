/**
 * CLOUD-only experimental policy for formats the official public API does not
 * expose. This is a decision layer, not an automation implementation.
 *
 * Hard rules:
 * - LOCAL is always rejected. Experimental paths never run in the browser and
 *   never receive user credentials there.
 * - Official paths stay the default. An experimental route is only a candidate
 *   when the shared capability matrix says the format is unsupported.
 * - Nothing here bypasses login, intercepts third-party traffic, or reuses a
 *   session the user did not explicitly attach to a cloud account.
 */

import {
    PLATFORM_CAPABILITY_MATRIX,
    normalizePlatformKey,
    type ExecutionEnvironment,
    type PlatformKey,
    type PostContentType,
} from "./platform-capabilities"

export const ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN = "EXPERIMENTAL_LOCAL_FORBIDDEN"
export const ERROR_EXPERIMENTAL_CONSENT_REQUIRED =
    "EXPERIMENTAL_CONSENT_REQUIRED"
export const ERROR_EXPERIMENTAL_NOT_AVAILABLE = "EXPERIMENTAL_NOT_AVAILABLE"
export const ERROR_OFFICIAL_PATH_PREFERRED = "OFFICIAL_PATH_PREFERRED"

export type ExperimentalMechanism =
    | "isolated_browser_session"
    | "official_webhook_only"
    | "not_applicable"

export type ExperimentalRisk = "low" | "medium" | "high"

export type ExperimentalDecision =
    | "use_official"
    | "cloud_experimental_candidate"
    | "reject"

export interface ExperimentalRoute {
    platform: PlatformKey
    contentType: PostContentType
    mechanism: ExperimentalMechanism
    risk: ExperimentalRisk
    /**
     * What a future cloud worker may attempt. Descriptive only: no selectors,
     * cookies, tokens, or request recipes.
     */
    approach: string
    blockers: string[]
}

export interface ExperimentalDecisionResult {
    platform: PlatformKey
    displayName: string
    contentType: PostContentType
    environment: ExecutionEnvironment
    decision: ExperimentalDecision
    code?: string
    reasons: string[]
    route?: ExperimentalRoute
}

const EXPERIMENTAL_ROUTES: Partial<
    Record<PlatformKey, Partial<Record<PostContentType, ExperimentalRoute>>>
> = {
    youtube: {
        text_only: route(
            "youtube",
            "text_only",
            "high",
            "A cloud worker with a user-owned YouTube session could open the Community composer. YouTube has no public create endpoint, so this stays best-effort and off by default.",
            [
                "No public Community create API",
                "Interactive login challenges are common",
                "The product must not store the Google password",
            ]
        ),
        image_text: route(
            "youtube",
            "image_text",
            "high",
            "Same isolated-session approach as a Community image post. Official video upload remains the supported path for any video.",
            [
                "No public Community image endpoint",
                "Session can expire without notice",
            ]
        ),
    },
    instagram: {
        text_only: unavailable(
            "instagram",
            "text_only",
            "Instagram has no text-only post surface. A browser session cannot invent a format the product does not offer."
        ),
        long_video: unavailable(
            "instagram",
            "long_video",
            "Long-form video is not a stable public publishing surface. Reels stay on the official Content Publishing API."
        ),
    },
    twitch: {
        text_only: unavailable(
            "twitch",
            "text_only",
            "Twitch has no social text feed. Chat stays on the official IRC/EventSub path."
        ),
        image_text: unavailable(
            "twitch",
            "image_text",
            "Twitch has no photo feed. Clips and VODs stay on official endpoints."
        ),
    },
    kick: {
        text_only: unavailable(
            "kick",
            "text_only",
            "Kick has no text feed. Chat stays on the official chat API."
        ),
        image_text: unavailable(
            "kick",
            "image_text",
            "Kick has no photo post. Clips stay official."
        ),
        long_video: unavailable(
            "kick",
            "long_video",
            "Kick exposes no public external VOD upload. Browser upload would be unofficial and is not planned."
        ),
    },
    tiktok: {
        text_only: unavailable(
            "tiktok",
            "text_only",
            "TikTok has no text-only post. Photo and video stay on the official Content Posting API."
        ),
    },
    linkedin: {
        short_video: unavailable(
            "linkedin",
            "short_video",
            "LinkedIn has no separate short-video product. Professional video uses the official video upload."
        ),
    },
    kwai: {
        text_only: unavailable(
            "kwai",
            "text_only",
            "Kwai is a short-video product and has no text post."
        ),
        image_text: unavailable(
            "kwai",
            "image_text",
            "Kwai does not offer a static image post."
        ),
        long_video: unavailable(
            "kwai",
            "long_video",
            "Kwai does not offer a public long-video upload."
        ),
    },
}

function route(
    platform: PlatformKey,
    contentType: PostContentType,
    risk: ExperimentalRisk,
    approach: string,
    blockers: string[]
): ExperimentalRoute {
    return {
        platform,
        contentType,
        mechanism: "isolated_browser_session",
        risk,
        approach,
        blockers,
    }
}

function unavailable(
    platform: PlatformKey,
    contentType: PostContentType,
    approach: string
): ExperimentalRoute {
    return {
        platform,
        contentType,
        mechanism: "not_applicable",
        risk: "high",
        approach,
        blockers: ["Format does not exist on the platform"],
    }
}

export function listExperimentalCandidates(): ExperimentalRoute[] {
    const routes: ExperimentalRoute[] = []
    for (const byType of Object.values(EXPERIMENTAL_ROUTES)) {
        for (const candidate of Object.values(byType ?? {})) {
            if (candidate?.mechanism === "isolated_browser_session") {
                routes.push(candidate)
            }
        }
    }
    return routes
}

export function decideExperimentalPublish(input: {
    platform: string
    contentType: PostContentType
    environment: ExecutionEnvironment
    userConsent?: boolean
}): ExperimentalDecisionResult {
    const platform = normalizePlatformKey(input.platform)
    if (!platform) {
        return {
            platform: "youtube",
            displayName: input.platform,
            contentType: input.contentType,
            environment: input.environment,
            decision: "reject",
            code: ERROR_EXPERIMENTAL_NOT_AVAILABLE,
            reasons: [`Unknown platform: ${input.platform}`],
        }
    }

    const definition = PLATFORM_CAPABILITY_MATRIX[platform]
    const capability = definition.capabilities[input.contentType]
    const base = {
        platform,
        displayName: definition.displayName,
        contentType: input.contentType,
        environment: input.environment,
    }

    if (capability.supported) {
        return {
            ...base,
            decision: "use_official",
            code: ERROR_OFFICIAL_PATH_PREFERRED,
            reasons: [
                "Official API support exists. Experimental execution is not used.",
            ],
        }
    }

    if (input.environment === "local") {
        return {
            ...base,
            decision: "reject",
            code: ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN,
            reasons: [
                "Experimental paths are CLOUD-only and never run in the browser.",
            ],
        }
    }

    const candidate = EXPERIMENTAL_ROUTES[platform]?.[input.contentType]
    if (!candidate || candidate.mechanism !== "isolated_browser_session") {
        return {
            ...base,
            decision: "reject",
            code: ERROR_EXPERIMENTAL_NOT_AVAILABLE,
            reasons: [
                candidate?.approach ??
                    "No experimental cloud route is planned for this format.",
            ],
            route: candidate,
        }
    }

    if (input.userConsent !== true) {
        return {
            ...base,
            decision: "reject",
            code: ERROR_EXPERIMENTAL_CONSENT_REQUIRED,
            reasons: [
                "Cloud experimental execution requires explicit user consent and stays disabled by default.",
            ],
            route: candidate,
        }
    }

    return {
        ...base,
        decision: "cloud_experimental_candidate",
        reasons: [candidate.approach, ...candidate.blockers],
        route: candidate,
    }
}
