/**
 * Operator-curated Hotmart Hotlink lookup.
 *
 * Hotmart issues an account-specific Hotlink only after the owner is an
 * approved affiliate of a product. There is no public API that resolves an
 * arbitrary product URL into that Hotlink, and a tracking code must not be
 * invented or appended here.
 *
 * This module never contacts Hotmart. It normalizes the pasted URL and looks
 * it up in HOTMART_AFFILIATE_LINKS, a server-only JSON object whose values are
 * Hotlinks already issued by Hotmart:
 *
 *   {
 *     "https://hotmart.com/pt-br/products/example-course": "https://go.hotmart.com/XXXX"
 *   }
 *
 * Keys may be a canonical product URL or `slug:<product-slug>`. Unknown
 * products return not_found. An empty or invalid map fails closed.
 */

export const HOTMART_PRODUCT_URL_MAX_LENGTH = 2048
export const HOTMART_LINKS_ENV = "HOTMART_AFFILIATE_LINKS"

const HOTMART_HOSTS = new Set([
    "hotmart.com",
    "www.hotmart.com",
    "pay.hotmart.com",
])

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,127}$/
const LOCALE_PATTERN = /^[a-z]{2}(?:-[a-z]{2})?$/

export type HotmartLookupCode =
    | "invalid_url"
    | "unsupported_host"
    | "unrecognized_product"
    | "not_configured"
    | "invalid_config"
    | "not_found"

export class HotmartLookupError extends Error {
    readonly code: HotmartLookupCode

    constructor(code: HotmartLookupCode) {
        super(code)
        this.name = "HotmartLookupError"
        this.code = code
    }
}

export interface HotmartLookupResult {
    affiliateUrl: string
    productSlug: string
    source: "operator_allowlist"
}

export interface NormalizedHotmartProduct {
    canonicalUrl: string
    productSlug: string
}

function assertIssuedHotlink(value: string): string {
    let parsed: URL
    try {
        parsed = new URL(value)
    } catch {
        throw new HotmartLookupError("invalid_config")
    }
    if (parsed.protocol !== "https:") {
        throw new HotmartLookupError("invalid_config")
    }
    if (parsed.username || parsed.password) {
        throw new HotmartLookupError("invalid_config")
    }
    const host = parsed.hostname.toLowerCase()
    if (host !== "go.hotmart.com" && host !== "hotmart.com") {
        throw new HotmartLookupError("invalid_config")
    }
    return parsed.toString()
}

export function loadHotmartAllowlist(
    raw: string | undefined = process.env[HOTMART_LINKS_ENV]
): Map<string, string> {
    const trimmed = (raw ?? "").trim()
    if (!trimmed) {
        throw new HotmartLookupError("not_configured")
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed)
    } catch {
        throw new HotmartLookupError("invalid_config")
    }
    if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        Object.getPrototypeOf(parsed) !== Object.prototype
    ) {
        throw new HotmartLookupError("invalid_config")
    }

    const allowlist = new Map<string, string>()
    for (const [key, value] of Object.entries(parsed)) {
        if (
            typeof value !== "string" ||
            value.length > HOTMART_PRODUCT_URL_MAX_LENGTH
        ) {
            throw new HotmartLookupError("invalid_config")
        }
        const hotlink = assertIssuedHotlink(value)
        if (key.startsWith("slug:")) {
            const slug = key.slice(5).toLowerCase()
            if (!SLUG_PATTERN.test(slug)) {
                throw new HotmartLookupError("invalid_config")
            }
            allowlist.set(`slug:${slug}`, hotlink)
            continue
        }
        const product = normalizeHotmartProductUrl(key)
        allowlist.set(product.canonicalUrl, hotlink)
        allowlist.set(`slug:${product.productSlug}`, hotlink)
    }

    if (allowlist.size === 0) {
        throw new HotmartLookupError("not_configured")
    }
    return allowlist
}

export function normalizeHotmartProductUrl(
    rawUrl: string
): NormalizedHotmartProduct {
    if (typeof rawUrl !== "string") {
        throw new HotmartLookupError("invalid_url")
    }
    const trimmed = rawUrl.trim()
    if (
        !trimmed ||
        trimmed.length > HOTMART_PRODUCT_URL_MAX_LENGTH ||
        /[\u0000-\u001F\u007F]/.test(trimmed)
    ) {
        throw new HotmartLookupError("invalid_url")
    }

    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        throw new HotmartLookupError("invalid_url")
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new HotmartLookupError("invalid_url")
    }
    if (parsed.username || parsed.password) {
        throw new HotmartLookupError("invalid_url")
    }

    const host = parsed.hostname.toLowerCase()
    if (!HOTMART_HOSTS.has(host)) {
        throw new HotmartLookupError("unsupported_host")
    }

    const segments = parsed.pathname
        .split("/")
        .filter(Boolean)
        .map(part => {
            try {
                return decodeURIComponent(part).toLowerCase()
            } catch {
                throw new HotmartLookupError("invalid_url")
            }
        })

    const productsIndex = segments.indexOf("products")
    let slug = ""
    if (productsIndex !== -1) {
        slug = segments[productsIndex + 1] || ""
    } else if (host === "pay.hotmart.com" && segments.length >= 1) {
        slug = LOCALE_PATTERN.test(segments[0])
            ? segments[1] || ""
            : segments[0]
    }

    if (!SLUG_PATTERN.test(slug) || slug.includes("..")) {
        throw new HotmartLookupError("unrecognized_product")
    }

    return {
        canonicalUrl: `https://hotmart.com/products/${slug}`,
        productSlug: slug,
    }
}

export function lookupHotmartAffiliateLink(
    rawUrl: string,
    rawAllowlist: string | undefined = process.env[HOTMART_LINKS_ENV]
): HotmartLookupResult {
    const product = normalizeHotmartProductUrl(rawUrl)
    const allowlist = loadHotmartAllowlist(rawAllowlist)
    const hotlink =
        allowlist.get(product.canonicalUrl) ||
        allowlist.get(`slug:${product.productSlug}`)
    if (!hotlink) {
        throw new HotmartLookupError("not_found")
    }
    return {
        affiliateUrl: hotlink,
        productSlug: product.productSlug,
        source: "operator_allowlist",
    }
}
