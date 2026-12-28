const SHOPEE_HOST_SUFFIXES = ["shopee.com.br"]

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

    const destination = parseShopeeUrl(entry[1])
    return destination ? destination.toString() : null
}
