/**
 * Owner-configured Mercado Livre affiliate link mapping.
 *
 * The owner pastes product URL -> exact official affiliate URL pairs into
 * MERCADO_LIVRE_AFFILIATE_MAP (server-only, never NEXT_PUBLIC_). The map is
 * empty by default. Lookup is exact: the product URL must match a configured
 * key after strict normalization. Nothing is generated, guessed, or attributed
 * when there is no mapping — Mercado Livre stays unavailable.
 *
 * Amazon Associates is unrelated and is not read or modified here.
 */

export const MERCADO_LIVRE_MAP_ENV = "MERCADO_LIVRE_AFFILIATE_MAP"

export const MAX_MERCADO_LIVRE_MAP_ENTRIES = 500
export const MAX_MERCADO_LIVRE_URL_LENGTH = 2048

const MERCADO_LIVRE_HOSTS = new Set([
    "mercadolivre.com",
    "mercadolivre.com.br",
    "mercadolibre.com",
    "mercadolibre.com.ar",
    "mercadolibre.com.mx",
    "mercadolibre.cl",
    "mercadolibre.com.co",
    "mercadolibre.com.uy",
    "mercadolibre.com.pe",
    "mercadolibre.com.ec",
    "mercadolibre.com.ve",
    "mercadolibre.com.bo",
])
const SENSITIVE_AFFILIATE_QUERY_KEYS = new Set([
    "access_token",
    "auth",
    "authorization",
    "code",
    "cookie",
    "email",
    "key",
    "password",
    "session",
    "signature",
    "token",
])

export type MercadoLivreResolveCode =
    | "unavailable"
    | "invalid_url"
    | "unsupported_host"

export interface MercadoLivreResolveResult {
    available: boolean
    affiliateUrl: string | null
    code: MercadoLivreResolveCode | null
}

export interface MercadoLivreMapParseResult {
    entries: ReadonlyMap<string, string>
    dropped: number
}

function isMercadoLivreHost(hostname: string): boolean {
    const host = hostname.replace(/\.$/, "").toLowerCase()
    if (MERCADO_LIVRE_HOSTS.has(host)) return true
    for (const allowed of MERCADO_LIVRE_HOSTS) {
        if (host.endsWith(`.${allowed}`)) return true
    }
    return false
}

/**
 * Strict product-URL identity used as the map key.
 * Requires https, a Mercado Livre host, no credentials, no fragment.
 * Query parameter order is not significant; everything else is.
 * Returns null when the value is not a usable product URL.
 */
export function canonicalMercadoLivreProductUrl(raw: string): string | null {
    if (typeof raw !== "string") return null
    const trimmed = raw.trim()
    if (!trimmed || trimmed.length > MAX_MERCADO_LIVRE_URL_LENGTH) return null
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null

    let url: URL
    try {
        url = new URL(trimmed)
    } catch {
        return null
    }

    if (url.protocol !== "https:") return null
    if (url.username || url.password) return null
    if (url.hash) return null
    if (!isMercadoLivreHost(url.hostname)) return null

    const params = Array.from(url.searchParams.entries()).sort((a, b) => {
        if (a[0] === b[0]) return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0
        return a[0] < b[0] ? -1 : 1
    })
    const search = new URLSearchParams()
    for (const [key, value] of params) search.append(key, value)
    const query = search.toString()

    let pathname = url.pathname
    if (pathname.length > 1 && pathname.endsWith("/")) {
        pathname = pathname.slice(0, -1)
    }

    return `https://${url.hostname.toLowerCase()}${pathname}${query ? `?${query}` : ""}`
}

/**
 * Official affiliate URL the owner already emitted.
 * Accepts only https URLs on a Mercado Livre host, with no credentials.
 */
export function canonicalMercadoLivreAffiliateUrl(raw: string): string | null {
    if (typeof raw !== "string") return null
    const trimmed = raw.trim()
    if (!trimmed || trimmed.length > MAX_MERCADO_LIVRE_URL_LENGTH) return null
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null

    let url: URL
    try {
        url = new URL(trimmed)
    } catch {
        return null
    }

    if (url.protocol !== "https:") return null
    if (url.username || url.password) return null
    if (url.port && url.port !== "443") return null
    if (url.hash) return null
    if (!isMercadoLivreHost(url.hostname)) return null
    for (const key of url.searchParams.keys()) {
        if (SENSITIVE_AFFILIATE_QUERY_KEYS.has(key.toLowerCase())) return null
    }

    const pathname = url.pathname.replace(/\/+$/, "")
    const isIssuedShortLink = /^\/sec\/[A-Za-z0-9_-]{6,128}$/i.test(pathname)
    const isTrackedProductLink =
        (/\/p\/ML[A-Z0-9]+(?:\/|$)/i.test(pathname) ||
            /\/ML[A-Z]-?\d{6,}-.+_JM\/?$/i.test(pathname)) &&
        ["matt_tool", "matt_word"].some(key =>
            url.searchParams.get(key)?.trim()
        )
    if (!isIssuedShortLink && !isTrackedProductLink) return null

    // Validate with URL parsing, but preserve the exact owner-provided string.
    return trimmed
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return false
    }
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

/**
 * Parse the owner map. Invalid pairs are dropped, never invented.
 * An empty, missing, or unreadable value yields an empty map.
 */
export function parseMercadoLivreAffiliateMap(
    raw: string | undefined | null
): MercadoLivreMapParseResult {
    if (typeof raw !== "string" || !raw.trim()) {
        return { entries: new Map(), dropped: 0 }
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        return { entries: new Map(), dropped: 0 }
    }

    if (!isPlainRecord(parsed)) {
        return { entries: new Map(), dropped: 0 }
    }

    const entries = new Map<string, string>()
    let dropped = 0

    for (const key of Object.keys(parsed)) {
        if (entries.size >= MAX_MERCADO_LIVRE_MAP_ENTRIES) {
            dropped += 1
            continue
        }
        if (
            key === "__proto__" ||
            key === "constructor" ||
            key === "prototype"
        ) {
            dropped += 1
            continue
        }
        const value = parsed[key]
        if (typeof value !== "string") {
            dropped += 1
            continue
        }
        const product = canonicalMercadoLivreProductUrl(key)
        const affiliate = canonicalMercadoLivreAffiliateUrl(value)
        if (!product || !affiliate) {
            dropped += 1
            continue
        }
        if (entries.has(product)) {
            dropped += 1
            continue
        }
        entries.set(product, affiliate)
    }

    return { entries, dropped }
}

export function loadMercadoLivreAffiliateMap(
    env: Record<string, string | undefined> = process.env
): ReadonlyMap<string, string> {
    return parseMercadoLivreAffiliateMap(env[MERCADO_LIVRE_MAP_ENV]).entries
}

/**
 * Resolve one customer-pasted product URL.
 * Returns the owner's stored affiliate URL only on an exact canonical match.
 */
export function resolveMercadoLivreAffiliateLink(
    productUrl: string,
    entries: ReadonlyMap<string, string> = loadMercadoLivreAffiliateMap()
): MercadoLivreResolveResult {
    const canonical = canonicalMercadoLivreProductUrl(productUrl)
    if (!canonical) {
        const trimmed = typeof productUrl === "string" ? productUrl.trim() : ""
        let hostUnsupported = false
        if (trimmed) {
            try {
                const url = new URL(trimmed)
                hostUnsupported =
                    url.protocol === "https:" &&
                    !url.username &&
                    !url.password &&
                    !url.hash &&
                    !/[\\u0000-\\u001f\\u007f]/.test(trimmed) &&
                    trimmed.length <= MAX_MERCADO_LIVRE_URL_LENGTH &&
                    !isMercadoLivreHost(url.hostname)
            } catch {
                hostUnsupported = false
            }
        }
        return {
            available: false,
            affiliateUrl: null,
            code: hostUnsupported ? "unsupported_host" : "invalid_url",
        }
    }

    const affiliateUrl = entries.get(canonical)
    if (!affiliateUrl) {
        return {
            available: false,
            affiliateUrl: null,
            code: "unavailable",
        }
    }

    return {
        available: true,
        affiliateUrl,
        code: null,
    }
}

export function isMercadoLivreProductUrl(raw: string): boolean {
    return canonicalMercadoLivreProductUrl(raw) !== null
}
