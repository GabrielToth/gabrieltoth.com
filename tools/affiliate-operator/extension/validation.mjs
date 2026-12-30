const MAX_URL_LENGTH = 2048
const BLOCKED_PATH_HINTS = [
    "/login",
    "/signin",
    "/auth",
    "/checkout",
    "/cart",
    "/challenge",
    "/captcha",
    "/agreement",
    "/terms",
]
const HOTMART_SOURCE_HOSTS = [
    "hotmart.com",
    "www.hotmart.com",
    "pay.hotmart.com",
]
const HOTMART_SENSITIVE_QUERY_KEYS = new Set([
    "access_token",
    "auth",
    "authorization",
    "code",
    "cookie",
    "cpf",
    "customer",
    "document",
    "email",
    "key",
    "password",
    "passphrase",
    "phone",
    "session",
    "signature",
    "token",
])
const HOTMART_CONTROL_CHARACTERS =
    /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u

function parseSecureUrl(raw) {
    if (
        typeof raw !== "string" ||
        raw.length === 0 ||
        raw.length > MAX_URL_LENGTH ||
        raw !== raw.trim() ||
        /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(raw)
    )
        return null

    let url
    try {
        url = new URL(raw)
    } catch {
        return null
    }
    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        url.hash
    )
        return null
    return url
}

function isMercadoLivreHost(host) {
    return (
        host === "mercadolivre.com.br" ||
        host.endsWith(".mercadolivre.com.br") ||
        host === "mercadolivre.com" ||
        host.endsWith(".mercadolivre.com")
    )
}

function platformForSource(url) {
    const host = url.hostname.toLowerCase().replace(/\.$/u, "")
    if (isMercadoLivreHost(host)) return "mercado-livre"
    if (HOTMART_SOURCE_HOSTS.includes(host)) return "hotmart"
    return null
}

function validateHotmartSource(url) {
    if (
        !HOTMART_SOURCE_HOSTS.includes(url.hostname.toLowerCase()) ||
        HOTMART_CONTROL_CHARACTERS.test(url.href)
    )
        return false
    for (const key of url.searchParams.keys()) {
        if (HOTMART_SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) return false
    }
    const segments = url.pathname
        .split("/")
        .filter(Boolean)
        .map(segment => {
            try {
                return decodeURIComponent(segment).toLowerCase()
            } catch {
                return ""
            }
        })
    const productsIndex = segments.indexOf("products")
    let slug = ""
    if (productsIndex !== -1) slug = segments[productsIndex + 1] || ""
    else if (url.hostname.toLowerCase() === "pay.hotmart.com") {
        const first = segments[0] || ""
        slug = /^[a-z]{2}(?:-[a-z]{2})?$/u.test(first)
            ? segments[1] || ""
            : first
    }
    return /^[a-z0-9][a-z0-9-]{0,127}$/u.test(slug)
}

function isAllowedAffiliateHost(platform, host) {
    if (platform === "mercado-livre") return isMercadoLivreHost(host)
    if (platform === "hotmart")
        return ["go.hotmart.com", "hotmart.com"].includes(host)
    return false
}

function isIssuedAffiliateUrl(platform, url) {
    const host = url.hostname.toLowerCase().replace(/\.$/u, "")
    const path = url.pathname.replace(/\/+$/u, "")
    for (const key of url.searchParams.keys()) {
        if (HOTMART_SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) return false
    }

    if (platform === "mercado-livre") {
        const trustedHost =
            host === "mercadolivre.com.br" ||
            host.endsWith(".mercadolivre.com.br") ||
            host === "mercadolivre.com" ||
            host.endsWith(".mercadolivre.com")
        if (!trustedHost) return false
        if (/^\/sec\/[A-Za-z0-9_-]{6,128}$/u.test(path)) return true
        return (
            /(?:\/p\/ML[A-Z0-9]+|\/MLB-?\d{6,}-.+_JM)$/iu.test(path) &&
            ["matt_tool", "matt_word"].some(key =>
                Boolean(url.searchParams.get(key)?.trim())
            )
        )
    }
    if (platform === "hotmart") {
        return (
            host === "go.hotmart.com" && /^\/[A-Za-z0-9_-]{5,128}$/u.test(path)
        )
    }
    return false
}

export function validateSourceUrl(raw) {
    const url = parseSecureUrl(raw)
    if (!url) return null
    const platform = platformForSource(url)
    if (!platform || url.pathname === "/") return null
    if (platform === "hotmart" && !validateHotmartSource(url)) return null
    return { platform, url: raw }
}

export function validateAffiliateUrl(raw, platform) {
    const url = parseSecureUrl(raw)
    if (
        !url ||
        !isAllowedAffiliateHost(
            platform,
            url.hostname.toLowerCase().replace(/\.$/u, "")
        )
    )
        return null
    if (HOTMART_CONTROL_CHARACTERS.test(raw)) return null
    return isIssuedAffiliateUrl(platform, url) ? raw : null
}

export function validatePair(platform, sourceUrl, affiliateUrl) {
    if (!["mercado-livre", "hotmart"].includes(platform)) return null
    const source = validateSourceUrl(sourceUrl)
    const result = validateAffiliateUrl(affiliateUrl, platform)
    if (!source || source.platform !== platform || !result) return null
    return { platform, sourceUrl: source.url, affiliateUrl: result }
}

export function isOfficialOperatorPage(raw) {
    const parsed = parseSecureUrl(raw)
    if (
        !parsed ||
        BLOCKED_PATH_HINTS.some(hint =>
            parsed.pathname.toLowerCase().includes(hint)
        )
    )
        return false
    const source = validateSourceUrl(raw)
    if (source) return true
    const host = parsed.hostname.toLowerCase().replace(/\.$/u, "")
    return (
        isMercadoLivreHost(host) ||
        HOTMART_SOURCE_HOSTS.includes(host) ||
        host === "app.hotmart.com"
    )
}
