const MAX_URL_LENGTH = 2048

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
        sourceHosts: [
            "hotmart.com",
            "www.hotmart.com",
            "pay.hotmart.com",
            "hotmart.com.br",
        ],
        affiliateHosts: ["go.hotmart.com", "hotmart.com", "hotmart.com.br"],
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
    return validateUrl(raw, rules.sourceHosts, platform === "mercado-livre")
}

export function validateAffiliateUrl(platform, raw) {
    const rules = PLATFORM_RULES[platform]
    if (!rules) return null
    return validateUrl(raw, rules.affiliateHosts, platform === "mercado-livre")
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
