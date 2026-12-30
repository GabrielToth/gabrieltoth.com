import { createHash } from "node:crypto"
import {
    normalizeShopeeAffiliateUrl,
    normalizeShopeeSourceUrl,
} from "@/lib/shopee"

/**
 * Official Shopee Brazil Affiliate Open API.
 *
 * Endpoint and operation come from Shopee-hosted docs
 * (https://affiliate.shopee.com.br/openapi and the open_api assets):
 * POST https://open-api.affiliate.shopee.com.br/graphql
 * generateShortLink(input: { originUrl: String!, subIds: [String] }) { shortLink }
 *
 * Authorization header:
 *   SHA256 Credential={AppId}, Timestamp={Unix seconds}, Signature={lowercase sha256}
 * Signature payload (exact, no separators):
 *   SHA256(AppId + Timestamp + exact serialized JSON request body + Secret)
 *
 * Credentials are server-only (`SHOPEE_AFFILIATE_APP_ID` / `SHOPEE_AFFILIATE_SECRET`).
 * The secret is never logged, returned, or sent to the client. Shopee documents a
 * 2000 requests/hour quota and error code 10030 for rate limiting. Account
 * eligibility and how to obtain AppId/Secret are not documented on that page.
 */

export const SHOPEE_AFFILIATE_GRAPHQL_URL =
    "https://open-api.affiliate.shopee.com.br/graphql"

export function buildShopeeGraphqlQuery(input: GenerateShortLinkInput): string {
    const subIds = input.subIds ?? []
    const subIdsLiteral = subIds.length
        ? `[${subIds.map(id => JSON.stringify(id)).join(",")}]`
        : "[]"
    return `mutation { generateShortLink(input: { originUrl: ${JSON.stringify(input.originUrl)}, subIds: ${subIdsLiteral} }) { shortLink } }`
}

const MAX_SUB_IDS = 5
const MAX_SUB_ID_LENGTH = 50
const MAX_URL_LENGTH = 2048

export interface ShopeeAffiliateCredentials {
    appId: string
    secret: string
}

export interface GenerateShortLinkInput {
    originUrl: string
    subIds?: string[]
}

export type GenerateShortLinkResult =
    | { ok: true; shortLink: string }
    | {
          ok: false
          reason:
              | "unavailable"
              | "invalid_url"
              | "rejected"
              | "rate_limited"
              | "upstream"
      }

export function getShopeeAffiliateCredentials(): ShopeeAffiliateCredentials | null {
    const appId = process.env.SHOPEE_AFFILIATE_APP_ID?.trim() || ""
    const secret = process.env.SHOPEE_AFFILIATE_SECRET?.trim() || ""
    if (!appId || !secret) return null
    if (appId.length > 128 || secret.length > 256) return null
    return { appId, secret }
}

export function buildShopeeAuthorization(params: {
    appId: string
    secret: string
    timestamp: string
    body: string
}): string {
    const signature = createHash("sha256")
        .update(params.appId + params.timestamp + params.body + params.secret)
        .digest("hex")
    return `SHA256 Credential=${params.appId}, Timestamp=${params.timestamp}, Signature=${signature}`
}

function isSafeSubId(value: string): boolean {
    return (
        value.length > 0 &&
        value.length <= MAX_SUB_ID_LENGTH &&
        /^[A-Za-z0-9_-]+$/.test(value)
    )
}

interface GraphQLError {
    message?: string
    extensions?: { code?: number | string }
}

function isRateLimited(errors: GraphQLError[] | undefined): boolean {
    return (errors || []).some(error => {
        const code = error.extensions?.code
        const message = (error.message || "").toLowerCase()
        return (
            code === 10030 ||
            code === "10030" ||
            message.includes("rate") ||
            message.includes("10030")
        )
    })
}

/**
 * Calls the official generateShortLink mutation.
 * `fetchImpl` is injectable so tests never hit Shopee.
 * Returns `unavailable` when server credentials are absent.
 */
export async function generateShopeeShortLink(
    input: GenerateShortLinkInput,
    options: {
        fetchImpl?: typeof fetch
        now?: () => number
        credentials?: ShopeeAffiliateCredentials | null
    } = {}
): Promise<GenerateShortLinkResult> {
    if (input.originUrl.length > MAX_URL_LENGTH) {
        return { ok: false, reason: "invalid_url" }
    }
    const originUrl = normalizeShopeeSourceUrl(input.originUrl)
    if (!originUrl) return { ok: false, reason: "invalid_url" }

    const subIds = input.subIds ?? []
    if (
        subIds.length > MAX_SUB_IDS ||
        subIds.some(id => typeof id !== "string" || !isSafeSubId(id))
    ) {
        return { ok: false, reason: "invalid_url" }
    }

    const credentials =
        options.credentials === undefined
            ? getShopeeAffiliateCredentials()
            : options.credentials
    if (!credentials) return { ok: false, reason: "unavailable" }

    const payload = { query: buildShopeeGraphqlQuery({ originUrl, subIds }) }
    const body = JSON.stringify(payload)
    const timestamp = String(
        Math.floor((options.now ? options.now() : Date.now()) / 1000)
    )
    const authorization = buildShopeeAuthorization({
        appId: credentials.appId,
        secret: credentials.secret,
        timestamp,
        body,
    })

    const fetchImpl = options.fetchImpl ?? fetch
    let response: Response
    try {
        response = await fetchImpl(SHOPEE_AFFILIATE_GRAPHQL_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: authorization,
            },
            body,
            cache: "no-store",
        })
    } catch {
        return { ok: false, reason: "upstream" }
    }

    if (response.status === 429) return { ok: false, reason: "rate_limited" }
    if (!response.ok) return { ok: false, reason: "upstream" }

    let json: unknown
    try {
        json = await response.json()
    } catch {
        return { ok: false, reason: "upstream" }
    }

    if (!json || typeof json !== "object") {
        return { ok: false, reason: "upstream" }
    }
    const record = json as {
        data?: { generateShortLink?: { shortLink?: unknown } | null }
        errors?: GraphQLError[]
    }
    if (isRateLimited(record.errors)) {
        return { ok: false, reason: "rate_limited" }
    }
    const shortLink = record.data?.generateShortLink?.shortLink
    if (typeof shortLink !== "string") {
        return { ok: false, reason: "rejected" }
    }
    const destination = normalizeShopeeAffiliateUrl(shortLink)
    if (!destination) return { ok: false, reason: "rejected" }
    return { ok: true, shortLink: destination }
}
