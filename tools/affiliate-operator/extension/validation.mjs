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
    if (
        [
            "hotmart.com",
            "www.hotmart.com",
            "app.hotmart.com",
            "pay.hotmart.com",
        ].includes(host)
    )
        return "hotmart"
    return null
}

function isAllowedAffiliateHost(platform, host) {
    if (platform === "mercado-livre") return isMercadoLivreHost(host)
    if (platform === "hotmart")
        return ["go.hotmart.com", "hotmart.com", "www.hotmart.com"].includes(
            host
        )
    return false
}

export function validateSourceUrl(raw) {
    const url = parseSecureUrl(raw)
    if (!url) return null
    const platform = platformForSource(url)
    if (!platform || url.pathname === "/") return null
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
    return raw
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
    const url = parsed
    const host = url.hostname.toLowerCase().replace(/\.$/u, "")
    return (
        host === "mercadolivre.com.br" ||
        host.endsWith(".mercadolivre.com.br") ||
        host === "mercadolivre.com" ||
        host.endsWith(".mercadolivre.com") ||
        [
            "hotmart.com",
            "www.hotmart.com",
            "app.hotmart.com",
            "pay.hotmart.com",
        ].includes(host)
    )
}
