import { createHmac } from "node:crypto"

const API_NAME = "aliexpress.affiliate.link.generate"
const API_GATEWAY = "https://api-sg.aliexpress.com/sync"
const ALIEXPRESS_HOSTS = new Set([
    "aliexpress.com",
    "www.aliexpress.com",
    "m.aliexpress.com",
    "pt.aliexpress.com",
])
const AFFILIATE_HOSTS = new Set(["s.click.aliexpress.com", "a.aliexpress.com"])

export interface AliExpressAffiliateConfig {
    appKey: string
    appSecret: string
    trackingId: string
}

export interface AliExpressAffiliateFallback {
    sourceUrl: string
    affiliateUrl: string
}

export class AliExpressAffiliateError extends Error {
    constructor(message: string) {
        super(message)
        this.name = "AliExpressAffiliateError"
    }
}

export function getAliExpressAffiliateFallbacks(): AliExpressAffiliateFallback[] {
    const value = process.env.ALIEXPRESS_OWNER_ISSUED_LINKS?.trim()
    if (!value) return []
    try {
        const parsed: unknown = JSON.parse(value)
        if (!Array.isArray(parsed)) return []
        return parsed.filter(
            (item): item is AliExpressAffiliateFallback =>
                Boolean(item) &&
                typeof item === "object" &&
                typeof (item as AliExpressAffiliateFallback).sourceUrl ===
                    "string" &&
                typeof (item as AliExpressAffiliateFallback).affiliateUrl ===
                    "string"
        )
    } catch {
        return []
    }
}

function getValidatedOwnerIssuedFallback(
    sourceUrl: string,
    fallbacks: AliExpressAffiliateFallback[]
): string | null {
    const match = fallbacks.find(item => item.sourceUrl === sourceUrl)
    if (!match) return null
    try {
        const target = new URL(match.affiliateUrl)
        if (
            target.protocol !== "https:" ||
            !AFFILIATE_HOSTS.has(target.hostname.toLowerCase()) ||
            target.username ||
            target.password
        ) {
            return null
        }
        return target.toString()
    } catch {
        return null
    }
}

export function getAliExpressAffiliateConfig(): AliExpressAffiliateConfig | null {
    const appKey = process.env.ALIEXPRESS_APP_KEY?.trim()
    const appSecret = process.env.ALIEXPRESS_APP_SECRET?.trim()
    const trackingId = process.env.ALIEXPRESS_TRACKING_ID?.trim()
    if (!appKey || !appSecret || !trackingId) return null
    return { appKey, appSecret, trackingId }
}

export function validateAliExpressProductUrl(value: string): URL {
    if (typeof value !== "string" || value.length > 2048) {
        throw new AliExpressAffiliateError("Invalid AliExpress product URL")
    }
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new AliExpressAffiliateError("Invalid AliExpress product URL")
    }
    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        !ALIEXPRESS_HOSTS.has(url.hostname.toLowerCase())
    ) {
        throw new AliExpressAffiliateError("Invalid AliExpress product URL")
    }
    return url
}

function signRequest(params: Record<string, string>, secret: string): string {
    const canonical = Object.keys(params)
        .sort()
        .map(key => `${key}${params[key]}`)
        .join("")
    return createHmac("sha256", secret)
        .update(canonical)
        .digest("hex")
        .toUpperCase()
}

interface PromotionLink {
    promotion_link?: unknown
    source_value?: unknown
}

interface AffiliateResponse {
    aliexpress_affiliate_link_generate_response?: {
        resp_result?: AffiliateResponseResult
    }
    resp_result?: {
        resp_code?: unknown
        result?: AffiliateResponseData
    }
}

interface AffiliateResponseResult {
    resp_code?: unknown
    result?: AffiliateResponseData
}

interface AffiliateResponseData {
    tracking_id?: unknown
    promotion_links?: PromotionLink[] | { promotion_link?: PromotionLink[] }
}

export async function generateAliExpressAffiliateLink(
    productUrl: string,
    config: AliExpressAffiliateConfig,
    fetcher: typeof fetch = fetch
): Promise<string> {
    const validatedUrl = validateAliExpressProductUrl(productUrl)
    const params: Record<string, string> = {
        app_key: config.appKey,
        method: API_NAME,
        sign_method: "sha256",
        timestamp: Date.now().toString(),
        format: "json",
        v: "2.0",
        ship_to_country: "BR",
        promotion_link_type: "0",
        source_values: validatedUrl.toString(),
        tracking_id: config.trackingId,
    }
    const body = new URLSearchParams({
        ...params,
        sign: signRequest(params, config.appSecret),
    })
    let response: Response
    try {
        response = await fetcher(API_GATEWAY, {
            method: "POST",
            headers: {
                "Content-Type":
                    "application/x-www-form-urlencoded;charset=utf-8",
                Accept: "application/json",
            },
            body,
            signal: AbortSignal.timeout(10_000),
            cache: "no-store",
        })
    } catch {
        throw new AliExpressAffiliateError(
            "AliExpress affiliate service unavailable"
        )
    }
    if (!response.ok) {
        throw new AliExpressAffiliateError(
            "AliExpress affiliate service unavailable"
        )
    }
    const responseType = response.headers.get("content-type") || ""
    if (!responseType.toLowerCase().includes("application/json")) {
        throw new AliExpressAffiliateError(
            "AliExpress returned an invalid response"
        )
    }
    let result: AffiliateResponse
    try {
        result = (await response.json()) as AffiliateResponse
    } catch {
        throw new AliExpressAffiliateError(
            "AliExpress returned an invalid response"
        )
    }
    const apiResult =
        result.aliexpress_affiliate_link_generate_response?.resp_result ??
        result.resp_result
    const generated = apiResult?.result
    const promotionLinks = Array.isArray(generated?.promotion_links)
        ? generated.promotion_links
        : generated?.promotion_links?.promotion_link
    if (
        String(apiResult?.resp_code) !== "200" ||
        generated?.tracking_id !== config.trackingId ||
        !Array.isArray(promotionLinks)
    ) {
        throw new AliExpressAffiliateError(
            "AliExpress could not verify the affiliate link"
        )
    }
    const link = promotionLinks.find(
        item => item.source_value === validatedUrl.toString()
    )?.promotion_link
    if (typeof link !== "string") {
        throw new AliExpressAffiliateError(
            "AliExpress could not verify the affiliate link"
        )
    }
    let affiliateUrl: URL
    try {
        affiliateUrl = new URL(link)
    } catch {
        throw new AliExpressAffiliateError(
            "AliExpress returned an invalid affiliate link"
        )
    }
    if (
        affiliateUrl.protocol !== "https:" ||
        !AFFILIATE_HOSTS.has(affiliateUrl.hostname.toLowerCase())
    ) {
        throw new AliExpressAffiliateError(
            "AliExpress returned an invalid affiliate link"
        )
    }
    return affiliateUrl.toString()
}

export async function resolveAliExpressAffiliateLink(
    productUrl: string,
    config: AliExpressAffiliateConfig | null,
    fallbacks: AliExpressAffiliateFallback[],
    fetcher: typeof fetch = fetch
): Promise<string> {
    const validatedUrl = validateAliExpressProductUrl(productUrl).toString()
    if (config) {
        try {
            return await generateAliExpressAffiliateLink(
                validatedUrl,
                config,
                fetcher
            )
        } catch (error) {
            const fallback = getValidatedOwnerIssuedFallback(
                validatedUrl,
                fallbacks
            )
            if (fallback) return fallback
            throw error
        }
    }
    const fallback = getValidatedOwnerIssuedFallback(validatedUrl, fallbacks)
    if (fallback) return fallback
    throw new AliExpressAffiliateError(
        "AliExpress affiliate configuration is missing"
    )
}
