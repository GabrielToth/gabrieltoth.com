import { validateApiOrigin } from "./client.mjs"
import { validatePair, validateSourceUrl } from "./platforms.mjs"

const MAX_RESPONSE_BYTES = 8192

const PARTNER_ROUTES = Object.freeze({
    aliexpress: Object.freeze({
        path: "/api/affiliates/aliexpress",
        body: sourceUrl => ({ url: sourceUrl }),
        outputField: "affiliateUrl",
    }),
    shopee: Object.freeze({
        path: "/api/affiliates/shopee/short-link",
        body: sourceUrl => ({ originUrl: sourceUrl }),
        outputField: "shortLink",
    }),
})

/**
 * Build a reusable adapter only after an officially licensed transport exists.
 * The caller supplies the transport and exact HTTPS origin; this module does
 * not invent or contact a marketplace endpoint.
 */
export function createLicensedPartnerAdapter({ platform, origin, transport }) {
    let approvedOrigin
    try {
        const parsed = new URL(origin)
        if (
            parsed.protocol !== "https:" ||
            parsed.origin !== origin ||
            parsed.username ||
            parsed.password ||
            parsed.port
        )
            throw new Error()
        approvedOrigin = parsed.origin
    } catch {
        throw new Error("Licensed adapter requires one exact HTTPS origin")
    }
    if (!PARTNER_PLATFORMS.includes(platform))
        throw new Error("Unsupported licensed partner platform")
    if (typeof transport !== "function")
        throw new Error("Licensed adapter requires an injected transport")
    return async ({ sourceUrl, approved = false }) => {
        if (approved !== true || !validateSourceUrl(platform, sourceUrl))
            throw new Error(
                "Licensed partner generation requires an approved exact source"
            )
        const result = await transport({
            origin: approvedOrigin,
            platform,
            sourceUrl,
        })
        if (
            result?.origin !== approvedOrigin ||
            result?.platform !== platform ||
            result?.sourceUrl !== sourceUrl ||
            !validatePair(platform, sourceUrl, result?.affiliateUrl)
        ) {
            throw new Error(
                "Licensed partner result did not match its approved origin and source"
            )
        }
        return {
            platform,
            sourceUrl,
            affiliateUrl: result.affiliateUrl,
        }
    }
}

const PARTNER_PLATFORMS = Object.freeze([
    "mercado-livre",
    "hotmart",
    "aliexpress",
    "shopee",
])

async function readPartnerJson(response) {
    if (
        !(response.headers.get("content-type") || "")
            .toLowerCase()
            .includes("application/json")
    ) {
        throw new Error("Licensed partner adapter returned a non-JSON response")
    }
    const reader = response.body?.getReader()
    if (!reader)
        throw new Error("Licensed partner adapter returned an empty response")
    const chunks = []
    let size = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_RESPONSE_BYTES) {
            await reader.cancel()
            throw new Error("Licensed partner response exceeded the size limit")
        }
        chunks.push(Buffer.from(value))
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"))
    } catch {
        throw new Error("Licensed partner adapter returned invalid JSON")
    }
}

/**
 * Resolve an exact claimed product through the site's documented affiliate API.
 * Only the existing AliExpress and Shopee routes are supported. Their partner
 * credentials remain on the site; this local adapter never accepts or forwards
 * marketplace credentials.
 */
export async function generatePartnerLink({
    apiOrigin,
    platform,
    sourceUrl,
    approved = false,
    fetchImpl = fetch,
}) {
    const origin = validateApiOrigin(apiOrigin)
    const route = PARTNER_ROUTES[platform]
    if (
        !origin ||
        !route ||
        approved !== true ||
        !validateSourceUrl(platform, sourceUrl)
    ) {
        throw new Error(
            "Automatic partner generation is not enabled for this request"
        )
    }

    let response
    try {
        response = await fetchImpl(`${origin}${route.path}`, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            credentials: "omit",
            signal: AbortSignal.timeout(10_000),
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
            },
            body: JSON.stringify(route.body(sourceUrl)),
        })
    } catch {
        throw new Error(
            "Licensed partner request failed; no credentials or response were logged"
        )
    }

    const result = await readPartnerJson(response)
    if (!response.ok) {
        throw new Error(
            `Licensed partner adapter rejected the request with HTTP ${response.status}`
        )
    }
    const affiliateUrl = result?.[route.outputField]
    const responseSource = result?.sourceUrl ?? result?.originUrl
    if (
        result?.success !== true ||
        (platform === "shopee" && result.available !== true) ||
        (responseSource !== undefined && responseSource !== sourceUrl) ||
        !validatePair(platform, sourceUrl, affiliateUrl)
    ) {
        throw new Error(
            "Licensed partner adapter did not return a valid link for the claimed source"
        )
    }
    return { platform, sourceUrl, affiliateUrl }
}

export function automaticPartnerPlatforms() {
    return Object.freeze(Object.keys(PARTNER_ROUTES))
}
