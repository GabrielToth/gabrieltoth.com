/**
 * Twitter/X OAuth 1.0a pending-session cookie.
 *
 * OAuth 1.0a has no `state` query parameter. The request-token secret must be
 * kept server-side between the authorize redirect and the callback, so we seal
 * it into an AES-256-GCM cookie bound to the authenticated user.
 *
 * The cookie is:
 *   - HttpOnly (no JS access)
 *   - SameSite=Lax (sent on the provider's top-level redirect)
 *   - short-lived (10 minutes)
 *   - encrypted and authenticated (tampering is rejected)
 */

import crypto from "crypto"

export const TWITTER_OAUTH_COOKIE = "twitter_oauth_pending"
export const TWITTER_OAUTH_COOKIE_MAX_AGE_SECONDS = 10 * 60

const IV_LENGTH = 12
const TAG_LENGTH = 16

export interface TwitterOAuthSession {
    userId: string
    oauthToken: string
    oauthTokenSecret: string
    locale: string
    redirectTo?: string
    nonce: string
    iat: number
}

function getSessionKey(): Buffer {
    const secret =
        process.env.OAUTH_STATE_SECRET || process.env.TOKEN_ENCRYPTION_KEY || ""

    if (!secret) {
        throw new Error(
            "OAUTH_STATE_SECRET or TOKEN_ENCRYPTION_KEY must be set to store the Twitter OAuth session"
        )
    }

    // Derive a fixed 32-byte key so arbitrary-length secrets are accepted.
    return crypto.createHash("sha256").update(secret, "utf8").digest()
}

/**
 * Encrypt a pending OAuth session into a URL-safe cookie value.
 */
export function sealTwitterOAuthSession(session: TwitterOAuthSession): string {
    const iv = crypto.randomBytes(IV_LENGTH)
    const cipher = crypto.createCipheriv("aes-256-gcm", getSessionKey(), iv)
    const ciphertext = Buffer.concat([
        cipher.update(JSON.stringify(session), "utf8"),
        cipher.final(),
    ])
    const tag = cipher.getAuthTag()

    return Buffer.concat([iv, tag, ciphertext]).toString("base64url")
}

/**
 * Decrypt and validate a pending OAuth session cookie.
 * Returns null for malformed, tampered or expired values.
 */
export function unsealTwitterOAuthSession(
    value: string | undefined | null,
    now: number = Date.now()
): TwitterOAuthSession | null {
    if (!value) {
        return null
    }

    try {
        const raw = Buffer.from(value, "base64url")
        if (raw.length <= IV_LENGTH + TAG_LENGTH) {
            return null
        }

        const iv = raw.subarray(0, IV_LENGTH)
        const tag = raw.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH)
        const ciphertext = raw.subarray(IV_LENGTH + TAG_LENGTH)

        const decipher = crypto.createDecipheriv(
            "aes-256-gcm",
            getSessionKey(),
            iv
        )
        decipher.setAuthTag(tag)
        const plaintext = Buffer.concat([
            decipher.update(ciphertext),
            decipher.final(),
        ]).toString("utf8")

        const parsed = JSON.parse(plaintext) as Partial<TwitterOAuthSession>

        if (
            typeof parsed.userId !== "string" ||
            !parsed.userId ||
            typeof parsed.oauthToken !== "string" ||
            !parsed.oauthToken ||
            typeof parsed.oauthTokenSecret !== "string" ||
            !parsed.oauthTokenSecret ||
            typeof parsed.nonce !== "string" ||
            !parsed.nonce ||
            typeof parsed.iat !== "number" ||
            typeof parsed.locale !== "string"
        ) {
            return null
        }

        const age = now - parsed.iat
        if (age < 0 || age > TWITTER_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000) {
            return null
        }

        return {
            userId: parsed.userId,
            oauthToken: parsed.oauthToken,
            oauthTokenSecret: parsed.oauthTokenSecret,
            locale: parsed.locale,
            redirectTo:
                typeof parsed.redirectTo === "string"
                    ? parsed.redirectTo
                    : undefined,
            nonce: parsed.nonce,
            iat: parsed.iat,
        }
    } catch {
        return null
    }
}
