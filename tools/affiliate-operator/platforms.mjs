const MAX_URL_LENGTH = 2048
const HOTMART_HOSTS = ["hotmart.com", "www.hotmart.com", "pay.hotmart.com"]
const HOTMART_SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/u
const HOTMART_CONTROL_CHARACTERS =
    /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u
const SENSITIVE_QUERY_KEYS = new Set([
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

export const PLATFORM_RULES = Object.freeze({
    "mercado-livre": {
        tokenEnv: "AFFILIATE_OPERATOR_TOKEN_MERCADO_LIVRE",
        sourceHosts: [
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
        ],
        affiliateHosts: [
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
        ],
    },
    hotmart: {
        tokenEnv: "AFFILIATE_OPERATOR_TOKEN_HOTMART",
        sourceHosts: [...HOTMART_HOSTS],
        affiliateHosts: ["go.hotmart.com", "hotmart.com"],
    },
    aliexpress: {
        tokenEnv: "AFFILIATE_OPERATOR_TOKEN_ALIEXPRESS",
        sourceHosts: [
            "aliexpress.com",
            "www.aliexpress.com",
            "m.aliexpress.com",
            "pt.aliexpress.com",
        ],
        affiliateHosts: ["s.click.aliexpress.com", "a.aliexpress.com"],
    },
    shopee: {
        tokenEnv: "AFFILIATE_OPERATOR_TOKEN_SHOPEE",
        sourceHosts: ["shopee.com.br"],
        affiliateHosts: ["shopee.com.br", "s.shopee.com.br"],
    },
})

export const PLATFORMS = Object.freeze(Object.keys(PLATFORM_RULES))

function validateUrl(raw, hosts, includeSubdomains = false) {
    if (
        typeof raw !== "string" ||
        raw.length === 0 ||
        raw.length > MAX_URL_LENGTH
    ) {
        return null
    }
    if (
        raw !== raw.trim() ||
        /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(raw)
    )
        return null

    let parsed
    try {
        parsed = new URL(raw)
    } catch {
        return null
    }

    const host = parsed.hostname.toLowerCase().replace(/\.$/u, "")
    if (
        parsed.protocol !== "https:" ||
        parsed.username ||
        parsed.password ||
        parsed.port ||
        parsed.hash ||
        !hosts.some(
            allowed =>
                host === allowed ||
                (includeSubdomains && host.endsWith(`.${allowed}`))
        )
    ) {
        return null
    }

    return raw
}

export function validateSourceUrl(platform, raw) {
    const rules = PLATFORM_RULES[platform]
    if (!rules) return null
    const valid = validateUrl(
        raw,
        rules.sourceHosts,
        platform === "mercado-livre"
    )
    if (!valid || platform !== "hotmart") return valid

    let parsed
    try {
        parsed = new URL(valid)
    } catch {
        return null
    }
    if (
        !HOTMART_HOSTS.includes(parsed.hostname.toLowerCase()) ||
        HOTMART_CONTROL_CHARACTERS.test(valid)
    )
        return null
    for (const key of parsed.searchParams.keys()) {
        if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) return null
    }
    const segments = parsed.pathname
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
    else if (parsed.hostname.toLowerCase() === "pay.hotmart.com") {
        const first = segments[0] || ""
        slug = /^[a-z]{2}(?:-[a-z]{2})?$/u.test(first)
            ? segments[1] || ""
            : first
    }
    return HOTMART_SLUG.test(slug) ? valid : null
}

export function validateAffiliateUrl(platform, raw) {
    const rules = PLATFORM_RULES[platform]
    if (!rules) return null
    const valid = validateUrl(
        raw,
        rules.affiliateHosts,
        platform === "mercado-livre"
    )
    if (!valid) return null
    let parsed
    try {
        parsed = new URL(valid)
    } catch {
        return null
    }
    if (platform === "hotmart" && HOTMART_CONTROL_CHARACTERS.test(valid))
        return null
    return isIssuedAffiliateUrl(platform, parsed) ? valid : null
}

function isMercadoLivreHost(host) {
    return PLATFORM_RULES["mercado-livre"].affiliateHosts.some(
        allowed => host === allowed || host.endsWith(`.${allowed}`)
    )
}

function isIssuedAffiliateUrl(platform, parsed) {
    const host = parsed.hostname.toLowerCase().replace(/\.$/u, "")
    if (
        [...parsed.searchParams.keys()].some(key =>
            SENSITIVE_AFFILIATE_QUERY_KEYS.has(key.toLowerCase())
        )
    )
        return false

    const path = parsed.pathname.replace(/\/+$/u, "")
    switch (platform) {
        case "mercado-livre": {
            if (!isMercadoLivreHost(host)) return false
            if (/^\/sec\/[A-Za-z0-9_-]{6,128}$/u.test(path)) return true
            const trackedProductPath =
                /(?:\/p\/ML[A-Z0-9]+|\/MLB-?\d{6,}-.+_JM)$/iu.test(path)
            return (
                trackedProductPath &&
                ["matt_tool", "matt_word"].some(key =>
                    Boolean(parsed.searchParams.get(key)?.trim())
                )
            )
        }
        case "hotmart":
            return (
                host === "go.hotmart.com" &&
                /^\/[A-Za-z0-9_-]{5,128}$/u.test(path)
            )
        case "aliexpress":
            return (
                (host === "s.click.aliexpress.com" &&
                    /^\/e\/[A-Za-z0-9_-]{5,128}$/u.test(path)) ||
                (host === "a.aliexpress.com" &&
                    /^\/[A-Za-z0-9_-]{5,128}$/u.test(path))
            )
        case "shopee": {
            const affiliateId = parsed.searchParams.get("af")?.trim()
            return (
                (host === "s.shopee.com.br" &&
                    /^\/[A-Za-z0-9_-]{5,128}$/u.test(path)) ||
                ((host === "shopee.com.br" || host === "www.shopee.com.br") &&
                    path === "/universal-link" &&
                    Boolean(
                        affiliateId &&
                        /^[A-Za-z0-9_-]{3,128}$/u.test(affiliateId)
                    ))
            )
        }
        default:
            return false
    }
}

export function validatePair(platform, sourceUrl, affiliateUrl) {
    const source = validateSourceUrl(platform, sourceUrl)
    const affiliate = validateAffiliateUrl(platform, affiliateUrl)
    if (!source || !affiliate) return null
    return { platform, sourceUrl: source, affiliateUrl: affiliate }
}

export function tokenEnvironmentName(platform) {
    return PLATFORM_RULES[platform]?.tokenEnv ?? null
}
