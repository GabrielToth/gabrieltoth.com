const SHOPEE_HOST_SUFFIXES = ["shopee.com.br"]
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

function isShopeeHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/\.$/, "")
    return SHOPEE_HOST_SUFFIXES.some(
        suffix => host === suffix || host.endsWith(`.${suffix}`)
    )
}

function parseShopeeUrl(value: string): URL | null {
    try {
        const url = new URL(value.trim())
        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            (url.port && url.port !== "443") ||
            !isShopeeHost(url.hostname)
        ) {
            return null
        }
        return url
    } catch {
        return null
    }
}

export function normalizeShopeeAffiliateUrl(value: string): string | null {
    const url = parseShopeeUrl(value)
    if (!url || url.hash) return null

    const host = url.hostname.toLowerCase().replace(/\.$/, "")
    for (const key of url.searchParams.keys()) {
        if (SENSITIVE_AFFILIATE_QUERY_KEYS.has(key.toLowerCase())) return null
    }
    const pathname = url.pathname.replace(/\/+$/, "")
    const isShortLink =
        host === "s.shopee.com.br" && /^\/[A-Za-z0-9_-]{5,128}$/.test(pathname)
    const affiliateId = url.searchParams.get("af")?.trim()
    const isUniversalAffiliateLink =
        (host === "shopee.com.br" || host === "www.shopee.com.br") &&
        pathname === "/universal-link" &&
        Boolean(affiliateId && /^[A-Za-z0-9_-]{3,128}$/.test(affiliateId))

    if (!isShortLink && !isUniversalAffiliateLink) return null
    url.hostname = host
    return url.toString()
}

export function normalizeShopeeSourceUrl(value: string): string | null {
    const url = parseShopeeUrl(value)
    if (!url) return null
    url.hash = ""
    url.hostname = url.hostname.toLowerCase().replace(/\.$/, "")
    return url.toString()
}

function parseLinkMap(rawMap: string): Record<string, unknown> {
    try {
        const parsed: unknown = JSON.parse(rawMap)
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {}
    } catch {
        return {}
    }
}

export function findShopeeAffiliateLink(
    sourceUrl: string,
    rawMap: string
): string | null {
    const normalizedSource = normalizeShopeeSourceUrl(sourceUrl)
    if (!normalizedSource) return null

    const map = parseLinkMap(rawMap)
    const entry = Object.entries(map).find(
        ([key]) => normalizeShopeeSourceUrl(key) === normalizedSource
    )
    if (!entry || typeof entry[1] !== "string") return null

    return normalizeShopeeAffiliateUrl(entry[1])
}
