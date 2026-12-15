/**
 * Twitter/X Posting Adapter
 * Posts to the X API v2 (`POST /2/tweets`) using OAuth 1.0a
 * (HMAC-SHA1 signed requests).
 *
 * OAuth 2.0 PKCE is not available for apps created in the new
 * X Developer Console. OAuth 1.0a is used instead.
 *
 * NOTE: X API v1.1 (statuses/update.json) has been fully sunset and
 * returns 404 for all requests. Only v2 endpoints (/2/tweets) are
 * available. The v2 endpoint requires the app to be attached to a
 * Project in the X Developer Console.
 *
 * Token storage:
 *   - accessToken  = oauth_token (permanent, doesn't expire)
 *   - refreshToken = oauth_token_secret (needed for signing)
 *   - consumerKey + consumerSecret = from config (TWITTER_CLIENT_ID/SECRET)
 */

import crypto from "crypto"
import { createLogger } from "@/lib/logger"
import { getTwitterConfig } from "@/lib/twitter/config"
import { getTokenStore } from "@/lib/token-store"

const logger = createLogger("TwitterAdapter")

/** Maximum weighted length accepted by the X API v2 tweet endpoint. */
export const TWEET_MAX_WEIGHTED_LENGTH = 280
const URL_WEIGHT = 23
const MAX_MEDIA_IDS = 4

export type TwitterReplySettings =
    | "following"
    | "mentionedUsers"
    | "subscribers"
    | "verified"

export interface TwitterPostConfig {
    userId: string
    text: string
    mediaIds?: string[]
    replySettings?: TwitterReplySettings
    quoteTweetId?: string
    replyToTweetId?: string
}

export interface TwitterPostResult {
    success: boolean
    tweetId?: string
    url?: string
    error?: string
}

/**
 * Percent-encode per RFC 3986 (required by OAuth 1.0a).
 */
function percentEncode(str: string): string {
    return encodeURIComponent(str).replace(
        /[!'()*]/g,
        c => "%" + c.charCodeAt(0).toString(16).toUpperCase()
    )
}

/**
 * Generate OAuth 1.0a HMAC-SHA1 signature.
 */
export function generateSignature(
    method: string,
    baseUrl: string,
    params: Record<string, string>,
    consumerSecret: string,
    tokenSecret: string = ""
): string {
    const paramEntries = Object.entries(params)
        .map(([k, v]) => [percentEncode(k), percentEncode(v)])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))

    const paramString = paramEntries.map(([k, v]) => `${k}=${v}`).join("&")

    const signatureBase = [
        method.toUpperCase(),
        percentEncode(baseUrl),
        percentEncode(paramString),
    ].join("&")

    const signingKey = `${percentEncode(consumerSecret)}&${percentEncode(tokenSecret)}`

    const hmac = crypto.createHmac("sha1", signingKey)
    hmac.update(signatureBase)
    return hmac.digest("base64")
}

/**
 * Generate OAuth 1.0a Authorization header for an API request.
 * Query-string parameters are included in the signature base per spec;
 * JSON request bodies are not (only form-encoded bodies are signed).
 */
export function generateAuthHeader(
    method: string,
    url: string,
    consumerKey: string,
    consumerSecret: string,
    oauthToken: string = "",
    oauthTokenSecret: string = ""
): string {
    const oauthParams: Record<string, string> = {
        oauth_consumer_key: consumerKey,
        oauth_nonce: crypto.randomBytes(16).toString("hex"),
        oauth_signature_method: "HMAC-SHA1",
        oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
        oauth_version: "1.0",
    }

    if (oauthToken) {
        oauthParams.oauth_token = oauthToken
    }

    const urlObj = new URL(url)
    const queryParams: Record<string, string> = {}
    urlObj.searchParams.forEach((v, k) => {
        queryParams[k] = v
    })

    const sigParams = { ...oauthParams, ...queryParams }

    const signature = generateSignature(
        method,
        urlObj.origin + urlObj.pathname,
        sigParams,
        consumerSecret,
        oauthTokenSecret
    )

    oauthParams.oauth_signature = signature

    const headerParts = Object.entries(oauthParams).map(
        ([k, v]) => `${percentEncode(k)}="${percentEncode(v)}"`
    )

    return `OAuth ${headerParts.join(", ")}`
}

const URL_PATTERN = /https?:\/\/[^\s]+|(?<![\w@.-])www\.[^\s]+/gi
const EMOJI_SEQUENCE_PATTERN =
    /\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F)?)*)/gu
const ZERO_WIDTH_PATTERN = /[\uFE0E\uFE0F\u200D]/u

function codePointWeight(codePoint: number): number {
    // twitter-text weighting: ASCII/Latin ranges count 1, everything else
    // (CJK, emoji, symbols) counts 2.
    if (codePoint <= 4351) return 1
    if (codePoint >= 8192 && codePoint <= 8205) return 1
    if (codePoint >= 8208 && codePoint <= 8223) return 1
    if (codePoint >= 8242 && codePoint <= 8247) return 1
    return 2
}

/**
 * Compute the weighted length used by X (twitter-text weighting):
 * - URLs always count as 23 characters
 * - Emoji sequences count as 2
 * - CJK and other wide characters count as 2
 * - Latin/ASCII count as 1
 */
export function measureTweetLength(text: string): number {
    let remaining = text.replace(URL_PATTERN, "")
    let urlCount = 0
    const originalUrlMatches = text.match(URL_PATTERN)
    if (originalUrlMatches) {
        urlCount = originalUrlMatches.length
    }

    remaining = remaining.replace(EMOJI_SEQUENCE_PATTERN, "")

    let emojiCount = 0
    const emojiMatches = text
        .replace(URL_PATTERN, "")
        .match(EMOJI_SEQUENCE_PATTERN)
    if (emojiMatches) {
        emojiCount = emojiMatches.length
    }

    let weight = urlCount * URL_WEIGHT + emojiCount * 2

    for (const char of remaining) {
        if (ZERO_WIDTH_PATTERN.test(char)) continue
        const cp = char.codePointAt(0)
        if (cp === undefined) continue
        weight += codePointWeight(cp)
    }

    return weight
}

/**
 * Validate tweet text against the X limit. Whitespace-only text is rejected.
 */
export function validateTweetText(text: string): {
    valid: boolean
    weightedLength: number
    error?: string
} {
    if (typeof text !== "string" || text.trim().length === 0) {
        return {
            valid: false,
            weightedLength: 0,
            error: "Tweet text is required",
        }
    }

    const weightedLength = measureTweetLength(text)
    if (weightedLength > TWEET_MAX_WEIGHTED_LENGTH) {
        return {
            valid: false,
            weightedLength,
            error: `Tweet text exceeds ${TWEET_MAX_WEIGHTED_LENGTH} characters (weighted length: ${weightedLength})`,
        }
    }

    return { valid: true, weightedLength }
}

/**
 * Build the X API v2 POST /2/tweets request body.
 */
export function buildTweetBody(
    config: TwitterPostConfig
): Record<string, unknown> {
    const body: Record<string, unknown> = {
        text: config.text,
    }

    if (config.mediaIds && config.mediaIds.length > 0) {
        body.media = {
            media_ids: config.mediaIds.slice(0, MAX_MEDIA_IDS),
        }
    }

    if (config.quoteTweetId) {
        body.quote_tweet_id = config.quoteTweetId
    }

    if (config.replyToTweetId) {
        body.reply = {
            in_reply_to_tweet_id: config.replyToTweetId,
        }
    }

    if (config.replySettings) {
        body.reply_settings = config.replySettings
    }

    return body
}

function extractApiError(status: number, text: string): string {
    try {
        const data = JSON.parse(text) as {
            detail?: string
            title?: string
            error?: string
            errors?: Array<{ message?: string }>
        }
        const firstError = data.errors?.[0]?.message
        if (firstError) {
            return firstError
        }
        if (data.detail) {
            return data.detail
        }
        if (data.error) {
            return data.error
        }
        if (data.title) {
            return data.title
        }
    } catch {
        // Fall through to generic status messages
    }

    if (status === 401) {
        return "Twitter/X rejected the stored credentials. Please reconnect your X account."
    }
    if (status === 403) {
        return "Twitter/X denied permission to post. Check the app's Read and write permissions and project enrollment."
    }
    if (status === 429) {
        return "Twitter/X rate limit reached. Try again later."
    }
    return `Twitter API returned ${status}`
}

/**
 * Post content to Twitter/X using OAuth 1.0a signed requests.
 */
export async function postToTwitter(
    config: TwitterPostConfig
): Promise<TwitterPostResult> {
    try {
        if (!config.userId) {
            return {
                success: false,
                error: "User ID is required",
            }
        }

        const textValidation = validateTweetText(config.text)
        if (!textValidation.valid) {
            return {
                success: false,
                error: textValidation.error,
            }
        }

        if (
            config.mediaIds &&
            (!Array.isArray(config.mediaIds) ||
                config.mediaIds.some(
                    id => typeof id !== "string" || id.trim().length === 0
                ))
        ) {
            return {
                success: false,
                error: "mediaIds must be a list of non-empty media id strings",
            }
        }

        if (config.mediaIds && config.mediaIds.length > MAX_MEDIA_IDS) {
            logger.warn("Twitter media id list truncated", {
                requested: config.mediaIds.length,
                max: MAX_MEDIA_IDS,
            })
        }

        // Get stored OAuth 1.0a tokens
        const tokenStore = getTokenStore()
        const stored = await tokenStore.getToken(config.userId, "twitter")

        if (!stored) {
            return {
                success: false,
                error: "Twitter account is not linked. Please connect your Twitter account first.",
            }
        }

        const oauthToken = stored.accessToken
        const oauthTokenSecret = stored.refreshToken || ""

        if (!oauthToken || !oauthTokenSecret) {
            return {
                success: false,
                error: "Twitter token is incomplete. Please reconnect your Twitter account.",
            }
        }

        const ttConfig = getTwitterConfig()
        const consumerKey = ttConfig.oauth.clientId
        const consumerSecret = ttConfig.oauth.clientSecret

        const body = buildTweetBody(config)

        const apiUrl = "https://api.twitter.com/2/tweets"

        const authHeader = generateAuthHeader(
            "POST",
            apiUrl,
            consumerKey,
            consumerSecret,
            oauthToken,
            oauthTokenSecret
        )

        const response = await fetch(apiUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: authHeader,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
        })

        const responseText = await response.text()

        if (!response.ok) {
            logger.error("Twitter API error", {
                status: response.status,
                body: responseText.slice(0, 500),
                userId: config.userId,
            })
            return {
                success: false,
                error: extractApiError(response.status, responseText),
            }
        }

        let data: { data?: { id?: string } }
        try {
            data = JSON.parse(responseText)
        } catch {
            return {
                success: false,
                error: "X API returned an invalid response.",
            }
        }

        const tweetId = data.data?.id
        if (!tweetId) {
            return {
                success: false,
                error: "X API did not return a tweet id.",
            }
        }

        logger.info("Tweet posted successfully", {
            tweetId,
            userId: config.userId,
        })

        return {
            success: true,
            tweetId,
            url: `https://x.com/i/web/status/${tweetId}`,
        }
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
        }
    }
}

export default { postToTwitter }
