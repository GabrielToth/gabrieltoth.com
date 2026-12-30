import {
    canonicalMercadoLivreAffiliateUrl,
    canonicalMercadoLivreProductUrl,
} from "@/lib/affiliates/mercado-livre-mapping"
import { validateAliExpressProductUrl } from "@/lib/aliexpress-affiliate"
import { normalizeHotmartProductUrl } from "@/lib/hotmart"
import {
    normalizeShopeeAffiliateUrl,
    normalizeShopeeSourceUrl,
} from "@/lib/shopee"

export const AFFILIATE_REQUEST_PLATFORMS = [
    "mercado-livre",
    "hotmart",
    "aliexpress",
    "shopee",
] as const

export type AffiliateRequestPlatform =
    (typeof AFFILIATE_REQUEST_PLATFORMS)[number]

const MAX_URL_LENGTH = 2048
const CONTROL_OR_FORMAT_CHARACTERS =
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

const MERCADO_LIVRE_ITEM_PATH =
    /(?:\/p\/ML[A-Z0-9]+|\/ML[A-Z]{2}-?\d{6,}|(?:product|produto|item)[/-][^/]+|\/[^/]+-[^/]+_JM)/i
const ALIEXPRESS_ITEM_PATH = /\/item\/\d{8,}(?:\.html)?\/?$/i
const SHOPEE_ITEM_PATH =
    /(?:\/product\/\d+\/\d+|(?:^|\/)\S+-i\.\d+\.\d+)(?:\/|$)/i

function parseSafeHttpsUrl(value: string): URL | null {
    if (
        !value ||
        value.length > MAX_URL_LENGTH ||
        value.trim() !== value ||
        CONTROL_OR_FORMAT_CHARACTERS.test(value)
    ) {
        return null
    }

    let parsed: URL
    try {
        parsed = new URL(value)
    } catch {
        return null
    }

    if (
        parsed.protocol !== "https:" ||
        parsed.username ||
        parsed.password ||
        parsed.hash ||
        (parsed.port && parsed.port !== "443")
    ) {
        return null
    }

    for (const key of parsed.searchParams.keys()) {
        if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) return null
    }

    return parsed
}

export function isAffiliateRequestPlatform(
    value: unknown
): value is AffiliateRequestPlatform {
    return (
        typeof value === "string" &&
        (AFFILIATE_REQUEST_PLATFORMS as readonly string[]).includes(value)
    )
}

export function validateAffiliateProductUrl(
    platform: AffiliateRequestPlatform,
    value: string
): boolean {
    const parsed = parseSafeHttpsUrl(value)
    if (!parsed) return false

    try {
        switch (platform) {
            case "mercado-livre":
                return (
                    canonicalMercadoLivreProductUrl(value) !== null &&
                    MERCADO_LIVRE_ITEM_PATH.test(parsed.pathname)
                )
            case "hotmart":
                normalizeHotmartProductUrl(value)
                return true
            case "aliexpress":
                validateAliExpressProductUrl(value)
                return ALIEXPRESS_ITEM_PATH.test(parsed.pathname)
            case "shopee":
                return (
                    normalizeShopeeSourceUrl(value) !== null &&
                    SHOPEE_ITEM_PATH.test(parsed.pathname)
                )
        }
    } catch {
        return false
    }
}

export function validateAffiliateDestination(
    platform: AffiliateRequestPlatform,
    value: string
): boolean {
    const parsed = parseSafeHttpsUrl(value)
    if (!parsed) return false

    const host = parsed.hostname.toLowerCase().replace(/\.$/, "")
    switch (platform) {
        case "mercado-livre":
            return canonicalMercadoLivreAffiliateUrl(value) !== null
        case "hotmart":
            return (
                host === "go.hotmart.com" &&
                /^\/[A-Za-z0-9_-]{5,128}\/?$/.test(parsed.pathname)
            )
        case "aliexpress":
            return (
                (host === "s.click.aliexpress.com" &&
                    /^\/e\/[A-Za-z0-9_-]{5,128}\/?$/.test(parsed.pathname)) ||
                (host === "a.aliexpress.com" &&
                    /^\/[A-Za-z0-9_-]{5,128}\/?$/.test(parsed.pathname))
            )
        case "shopee":
            return normalizeShopeeAffiliateUrl(value) !== null
    }
}
