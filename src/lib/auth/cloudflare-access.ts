import crypto from "crypto"
import jwt from "jsonwebtoken"

/**
 * Cloudflare Access JWT verification.
 *
 * The admin host is published through Cloudflare Access. Cloudflare forwards an
 * authenticated request with the `Cf-Access-Jwt-Assertion` header, a signed JWT
 * whose audience is the Access application tag. Verifying that token proves the
 * request already passed the Access policy, so the application does not need a
 * second shared secret to authorise it.
 *
 * The header must never be trusted on its own: the Vercel origin is still
 * reachable directly, so a client could send a forged header and skip the edge.
 * Only a signature that validates against the team's published keys counts.
 */

const DEFAULT_TEAM_DOMAIN = "nameless-cherry-f0b7.cloudflareaccess.com"
const DEFAULT_AUD =
    "8e5afc1bfcdbc100d74863cf5e1e47fbc81433f77cc048724bcbb31590dce2b0"
const KEY_CACHE_TTL_MS = 60 * 60 * 1000

interface Jwk {
    kid?: string
    kty?: string
    n?: string
    e?: string
}

interface KeyCache {
    keys: Map<string, string>
    fetchedAt: number
}

let keyCache: KeyCache | null = null

const getTeamDomain = () =>
    process.env.CLOUDFLARE_ACCESS_TEAM_DOMAIN || DEFAULT_TEAM_DOMAIN

const getAudience = () => process.env.CLOUDFLARE_ACCESS_AUD || DEFAULT_AUD

const jwkToPem = (jwk: Jwk): string | null => {
    if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) return null

    try {
        const key = crypto.createPublicKey({
            key: { kty: "RSA", n: jwk.n, e: jwk.e },
            format: "jwk",
        })
        return key.export({ type: "spki", format: "pem" }).toString()
    } catch {
        return null
    }
}

const fetchKeys = async (force: boolean): Promise<Map<string, string>> => {
    if (
        !force &&
        keyCache &&
        Date.now() - keyCache.fetchedAt < KEY_CACHE_TTL_MS
    ) {
        return keyCache.keys
    }

    const response = await fetch(
        `https://${getTeamDomain()}/cdn-cgi/access/certs`,
        {
            cache: "no-store",
        }
    )

    if (!response.ok) {
        throw new Error(`Access certs request failed with ${response.status}`)
    }

    const body = (await response.json()) as { keys?: Jwk[] }
    const keys = new Map<string, string>()

    for (const jwk of body.keys || []) {
        const pem = jwkToPem(jwk)
        if (pem && jwk.kid) keys.set(jwk.kid, pem)
    }

    keyCache = { keys, fetchedAt: Date.now() }
    return keys
}

export interface AccessIdentity {
    email: string | null
    sub: string | null
    audience: string
}

/**
 * Verifies a Cloudflare Access JWT and returns the identified user, or null when
 * the token is missing, malformed, expired, signed by another key, or issued for
 * another application.
 */
export const verifyAccessJwt = async (
    assertion: string | null | undefined
): Promise<AccessIdentity | null> => {
    if (!assertion) return null

    const decoded = jwt.decode(assertion, { complete: true })
    const kid = decoded?.header?.kid

    if (!decoded || !kid) return null

    let keys: Map<string, string>
    try {
        keys = await fetchKeys(false)
    } catch {
        return null
    }

    let pem = keys.get(kid)

    // A rotated key may not be cached yet; refresh once before giving up.
    if (!pem) {
        try {
            keys = await fetchKeys(true)
        } catch {
            return null
        }
        pem = keys.get(kid)
    }

    if (!pem) return null

    try {
        const payload = jwt.verify(assertion, pem, {
            algorithms: ["RS256"],
            audience: getAudience(),
            issuer: `https://${getTeamDomain()}`,
        }) as jwt.JwtPayload

        return {
            email: typeof payload.email === "string" ? payload.email : null,
            sub: typeof payload.sub === "string" ? payload.sub : null,
            audience: getAudience(),
        }
    } catch {
        return null
    }
}

/** Test helper: drops the cached signing keys. */
export const resetAccessKeyCache = () => {
    keyCache = null
}
