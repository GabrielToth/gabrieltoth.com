import { afterEach, describe, expect, it } from "vitest"
import {
    TWITTER_OAUTH_COOKIE,
    TWITTER_OAUTH_COOKIE_MAX_AGE_SECONDS,
    sealTwitterOAuthSession,
    unsealTwitterOAuthSession,
    type TwitterOAuthSession,
} from "./oauth-session"

function makeSession(
    overrides: Partial<TwitterOAuthSession> = {}
): TwitterOAuthSession {
    return {
        userId: "user-123",
        oauthToken: "request-token",
        oauthTokenSecret: "request-token-secret",
        locale: "pt-BR",
        redirectTo: "/pt-BR/dashboard/channels",
        nonce: "a".repeat(32),
        iat: Date.now(),
        ...overrides,
    }
}

describe("Twitter OAuth 1.0a pending-session cookie", () => {
    const originalEnv = { ...process.env }

    afterEach(() => {
        process.env = { ...originalEnv }
    })

    it("seals and unseals a session round-trip", () => {
        const session = makeSession()
        const sealed = sealTwitterOAuthSession(session)

        expect(sealed).not.toContain("request-token-secret")
        expect(TWITTER_OAUTH_COOKIE).toBe("twitter_oauth_pending")
        expect(unsealTwitterOAuthSession(sealed)).toEqual(session)
    })

    it("rejects a tampered ciphertext", () => {
        const sealed = sealTwitterOAuthSession(makeSession())
        const bytes = Buffer.from(sealed, "base64url")
        bytes[bytes.length - 1] ^= 0xff
        const tampered = bytes.toString("base64url")

        expect(unsealTwitterOAuthSession(tampered)).toBeNull()
    })

    it("rejects empty, malformed and truncated cookie values", () => {
        expect(unsealTwitterOAuthSession(undefined)).toBeNull()
        expect(unsealTwitterOAuthSession(null)).toBeNull()
        expect(unsealTwitterOAuthSession("")).toBeNull()
        expect(unsealTwitterOAuthSession("not-base64url!!!")).toBeNull()
        expect(unsealTwitterOAuthSession("AAAA")).toBeNull()
    })

    it("rejects expired cookies", () => {
        const now = Date.now()
        const sealed = sealTwitterOAuthSession(makeSession({ iat: now }))

        expect(
            unsealTwitterOAuthSession(
                sealed,
                now + TWITTER_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000 + 1
            )
        ).toBeNull()
        expect(
            unsealTwitterOAuthSession(
                sealed,
                now + TWITTER_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000 - 1
            )
        ).not.toBeNull()
    })

    it("rejects cookies with timestamps in the future", () => {
        const now = Date.now()
        const sealed = sealTwitterOAuthSession(
            makeSession({ iat: now + 60_000 })
        )

        expect(unsealTwitterOAuthSession(sealed, now)).toBeNull()
    })

    it("rejects cookies from a different secret", () => {
        const sealed = sealTwitterOAuthSession(makeSession())

        process.env.OAUTH_STATE_SECRET = "a-totally-different-secret"
        process.env.TOKEN_ENCRYPTION_KEY = "b".repeat(64)

        expect(unsealTwitterOAuthSession(sealed)).toBeNull()
    })

    it("throws when sealing without any configured secret", () => {
        delete process.env.OAUTH_STATE_SECRET
        delete process.env.TOKEN_ENCRYPTION_KEY

        expect(() => sealTwitterOAuthSession(makeSession())).toThrow(
            /OAUTH_STATE_SECRET or TOKEN_ENCRYPTION_KEY/
        )
        expect(unsealTwitterOAuthSession("anything")).toBeNull()
    })

    it("falls back to TOKEN_ENCRYPTION_KEY when OAUTH_STATE_SECRET is absent", () => {
        delete process.env.OAUTH_STATE_SECRET
        process.env.TOKEN_ENCRYPTION_KEY = "c".repeat(64)

        const sealed = sealTwitterOAuthSession(makeSession())
        expect(unsealTwitterOAuthSession(sealed)).not.toBeNull()
    })
})
