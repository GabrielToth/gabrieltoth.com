export type AffiliateDestinationPlatform =
    | "mercado-livre"
    | "hotmart"
    | "shopee"
    | "aliexpress"

const MERCADO_LIVRE_HOSTS = [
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
]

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

const CONTROL_OR_FORMAT_CHARACTERS =
    /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u

function parseSafeHttpsUrl(value: string): URL | null {
    if (
        value.length > 2048 ||
        value.trim() !== value ||
        CONTROL_OR_FORMAT_CHARACTERS.test(value)
    ) {
        return null
    }

    let url: URL
    try {
        url = new URL(value)
    } catch {
        return null
    }

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        (url.port && url.port !== "443") ||
        url.hash
    ) {
        return null
    }

    if (
        [...url.searchParams.keys()].some(key =>
            SENSITIVE_QUERY_KEYS.has(key.toLowerCase())
        )
    ) {
        return null
    }

    return url
}

function isOfficialHost(hostname: string, allowedHosts: string[]): boolean {
    const host = hostname.toLowerCase().replace(/\.$/u, "")
    return allowedHosts.some(
        allowedHost => host === allowedHost || host.endsWith(`.${allowedHost}`)
    )
}

function isSameUrl(first: URL, second: URL): boolean {
    const normalizedSearch = (url: URL) =>
        [...url.searchParams.entries()]
            .sort(([firstKey, firstValue], [secondKey, secondValue]) =>
                firstKey === secondKey
                    ? firstValue.localeCompare(secondValue)
                    : firstKey.localeCompare(secondKey)
            )
            .map(([key, value]) => `${key}=${value}`)
            .join("&")

    return (
        first.protocol === second.protocol &&
        first.hostname.toLowerCase().replace(/\.$/u, "") ===
            second.hostname.toLowerCase().replace(/\.$/u, "") &&
        first.pathname.replace(/\/+$/u, "") ===
            second.pathname.replace(/\/+$/u, "") &&
        normalizedSearch(first) === normalizedSearch(second)
    )
}

/** Checks that a response is an issued affiliate destination for its provider. */
export function isValidAffiliateDestination(
    platform: AffiliateDestinationPlatform,
    value: unknown,
    sourceUrl?: string
): value is string {
    if (typeof value !== "string") return false

    const url = parseSafeHttpsUrl(value)
    if (!url) return false

    if (sourceUrl) {
        const source = parseSafeHttpsUrl(sourceUrl)
        if (source && isSameUrl(source, url)) return false
    }

    const host = url.hostname.toLowerCase().replace(/\.$/u, "")
    const path = url.pathname.replace(/\/+$/u, "")

    switch (platform) {
        case "mercado-livre":
            return (
                isOfficialHost(host, MERCADO_LIVRE_HOSTS) &&
                (/^\/sec\/[A-Za-z0-9_-]{6,128}$/iu.test(path) ||
                    ((/\/p\/ML[A-Z0-9]+(?:\/|$)/iu.test(path) ||
                        /\/ML[A-Z]-?\d{6,}-.+_JM$/iu.test(path)) &&
                        ["matt_tool", "matt_word"].some(key =>
                            Boolean(url.searchParams.get(key)?.trim())
                        )))
            )
        case "hotmart":
            return (
                host === "go.hotmart.com" &&
                /^\/[A-Za-z0-9_-]{5,128}$/u.test(path)
            )
        case "shopee": {
            const affiliateId = url.searchParams.get("af")?.trim()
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
        case "aliexpress":
            return (
                (host === "s.click.aliexpress.com" &&
                    /^\/e\/[A-Za-z0-9_-]{5,128}$/u.test(path)) ||
                (host === "a.aliexpress.com" &&
                    /^\/[A-Za-z0-9_-]{5,128}$/u.test(path))
            )
    }
}
