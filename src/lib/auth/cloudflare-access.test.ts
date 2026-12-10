/**
 * Tests for Cloudflare Access JWT verification.
 *
 * The header is user controlled, so every failure mode must be rejected:
 * missing, malformed, wrong key, wrong audience, wrong issuer, expired, and
 * unknown key id. A valid token must be accepted and expose the email claim.
 */

import crypto from "crypto"
import jwt from "jsonwebtoken"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resetAccessKeyCache, verifyAccessJwt } from "./cloudflare-access"

const TEAM = "nameless-cherry-f0b7.cloudflareaccess.com"
const AUD = "8e5afc1bfcdbc100d74863cf5e1e47fbc81433f77cc048724bcbb31590dce2b0"
const KID = "test-key-1"
const EMAIL = "gabrieltothgoncalves@gmail.com"

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
})
const otherKey = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
}).privateKey

const publicJwk = publicKey.export({ format: "jwk" }) as {
    kty: string
    n: string
    e: string
}

const certs = { keys: [{ ...publicJwk, kid: KID, alg: "RS256", use: "sig" }] }

const sign = (
    payload: Record<string, unknown> = {},
    key: crypto.KeyObject = privateKey,
    kid: string = KID
) =>
    jwt.sign(
        {
            email: EMAIL,
            sub: "user-1",
            iss: `https://${TEAM}`,
            aud: AUD,
            exp: Math.floor(Date.now() / 1000) + 300,
            ...payload,
        },
        key,
        { algorithm: "RS256", keyid: kid }
    )

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
    resetAccessKeyCache()
    fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => certs,
    })
    vi.stubGlobal("fetch", fetchMock)
})

describe("verifyAccessJwt", () => {
    it("accepts a token signed by the team key with the right audience", async () => {
        const identity = await verifyAccessJwt(sign())

        expect(identity).not.toBeNull()
        expect(identity?.email).toBe(EMAIL)
        expect(identity?.audience).toBe(AUD)
    })

    it("rejects a missing assertion", async () => {
        expect(await verifyAccessJwt(null)).toBeNull()
        expect(await verifyAccessJwt(undefined)).toBeNull()
        expect(await verifyAccessJwt("")).toBeNull()
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it("rejects a malformed token", async () => {
        expect(await verifyAccessJwt("not-a-jwt")).toBeNull()
        expect(await verifyAccessJwt("a.b.c")).toBeNull()
    })

    it("rejects a token signed by a different private key", async () => {
        const forged = sign({}, otherKey)
        expect(await verifyAccessJwt(forged)).toBeNull()
    })

    it("rejects a token for another audience", async () => {
        const wrongAud = sign({
            aud: "8e5afc1bfcdbc100d74863cf5e1e47fbc81433f7deadbeef",
        })
        expect(await verifyAccessJwt(wrongAud)).toBeNull()
    })

    it("rejects a token from another issuer", async () => {
        const wrongIssuer = sign({
            iss: "https://attacker.cloudflareaccess.com",
        })
        expect(await verifyAccessJwt(wrongIssuer)).toBeNull()
    })

    it("rejects an expired token", async () => {
        const expired = sign({ exp: Math.floor(Date.now() / 1000) - 60 })
        expect(await verifyAccessJwt(expired)).toBeNull()
    })

    it("rejects an unknown key id", async () => {
        const unknownKid = sign({}, privateKey, "rotated-key-not-published")
        expect(await verifyAccessJwt(unknownKid)).toBeNull()
    })

    it("refreshes the key cache once when the key id is not cached yet", async () => {
        fetchMock
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({ keys: [] }),
            })
            .mockResolvedValueOnce({ ok: true, json: async () => certs })

        const identity = await verifyAccessJwt(sign())

        expect(identity?.email).toBe(EMAIL)
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it("returns null instead of throwing when the certs endpoint fails", async () => {
        fetchMock.mockResolvedValue({ ok: false, status: 503 })
        expect(await verifyAccessJwt(sign())).toBeNull()
    })
})
