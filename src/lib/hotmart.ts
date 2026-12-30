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
export const HOTMART_CATALOG_ENV = "HOTMART_AFFILIATE_CATALOG"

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
    | "inactive_offer"
    | "ambiguous_offer"
    | "enrollment_required"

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

export interface HotmartAllowlist extends Map<string, string> {
    ambiguousAliases: Set<string>
}

export type HotmartOfferLinkKind =
    | "standard"
    | "producer_alternative"
    | "dynamic_destination"
    | "sales_page"
    | "marketplace"
    | "checkout"

export interface HotmartCatalogLink {
    url: string
    aliases: string[]
    kind: HotmartOfferLinkKind
    status: "active" | "inactive"
    ownerVerified: true
    dynamicDestinationAuthorized?: true
    producerAlternativeAuthorized?: true
    issuedHotlinkUrl?: string
}

export interface HotmartCatalogOffer {
    offerId: string
    aliases: string[]
    status: "active" | "inactive"
    links: HotmartCatalogLink[]
}

export interface HotmartCatalogProduct {
    productId: string
    slug: string
    aliases: string[]
    affiliationStatus: "approved" | "pending" | "not_affiliated"
    offers: HotmartCatalogOffer[]
}

export interface HotmartOfferCatalog {
    version: 1
    externalHosts: string[]
    products: HotmartCatalogProduct[]
}

export type HotmartCatalogResolution =
    | {
          status: "matched"
          affiliateUrl: string
          productId: string
          productSlug: string
          offerId: string
          linkKind: HotmartOfferLinkKind
      }
    | {
          status: "pending"
          productId: string
          productSlug: string
          reason: "affiliation" | "offer"
      }
    | { status: "enrollment_required"; productId: string; productSlug: string }
    | { status: "no_match"; productSlug: string }
    | {
          status: "inactive"
          productId: string
          productSlug: string
          offerId: string
      }
    | { status: "ambiguous"; productSlug: string }

const OFFER_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/
const LINK_KINDS = new Set<HotmartOfferLinkKind>([
    "standard",
    "producer_alternative",
    "dynamic_destination",
    "sales_page",
    "marketplace",
    "checkout",
])
const HOTMART_LINK_HOSTS = new Set([
    "go.hotmart.com",
    "hotmart.com",
    "www.hotmart.com",
    "pay.hotmart.com",
])
const ISSUED_HOTLINK_KINDS = new Set<HotmartOfferLinkKind>([
    "standard",
    "producer_alternative",
    "dynamic_destination",
])

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype
    )
}

function parseSafeHttpsUrl(
    value: unknown,
    code: "invalid_config" | "invalid_url"
): URL {
    if (
        typeof value !== "string" ||
        !value ||
        value.length > HOTMART_PRODUCT_URL_MAX_LENGTH ||
        /[\u0000-\u0020\u007F]/.test(value)
    ) {
        throw new HotmartLookupError(code)
    }
    let parsed: URL
    try {
        parsed = new URL(value)
    } catch {
        throw new HotmartLookupError(code)
    }
    if (
        parsed.protocol !== "https:" ||
        parsed.username ||
        parsed.password ||
        parsed.hostname.endsWith(".") ||
        parsed.hostname === "localhost" ||
        parsed.hostname.endsWith(".localhost") ||
        /^\d+(?:\.\d+){3}$/.test(parsed.hostname) ||
        parsed.hostname.includes(":")
    ) {
        throw new HotmartLookupError(code)
    }
    return parsed
}

function normalizeCatalogAlias(
    value: unknown,
    externalHosts: Set<string>
): string {
    if (typeof value !== "string") {
        throw new HotmartLookupError("invalid_config")
    }
    if (value.startsWith("slug:")) {
        const slug = value.slice(5).toLowerCase()
        if (!SLUG_PATTERN.test(slug)) {
            throw new HotmartLookupError("invalid_config")
        }
        return `slug:${slug}`
    }
    if (value.startsWith("slug:")) {
        const slug = value.slice(5).toLowerCase()
        if (!SLUG_PATTERN.test(slug)) {
            throw new HotmartLookupError("invalid_config")
        }
        return `slug:${slug}`
    }
    const parsed = parseSafeHttpsUrl(value, "invalid_config")
    try {
        const product = normalizeHotmartProductUrl(value)
        const offers = parsed.searchParams.getAll("off")
        if (
            offers.length > 1 ||
            (offers.length === 1 && !OFFER_ID_PATTERN.test(offers[0]))
        ) {
            throw new HotmartLookupError("invalid_config")
        }
        return `${product.canonicalUrl}${parsed.search}${parsed.hash}`
    } catch (error) {
        if (
            error instanceof HotmartLookupError &&
            error.code === "invalid_config"
        ) {
            throw error
        }
    }
    if (!externalHosts.has(parsed.hostname.toLowerCase())) {
        throw new HotmartLookupError("invalid_config")
    }
    return parsed.toString()
}

function requiredString(value: unknown, pattern?: RegExp): string {
    if (
        typeof value !== "string" ||
        !value ||
        value.length > 128 ||
        (pattern && !pattern.test(value))
    ) {
        throw new HotmartLookupError("invalid_config")
    }
    return value
}

function normalizeIssuedHotlinkUrl(value: unknown): string {
    const parsed = parseSafeHttpsUrl(value, "invalid_config")
    const path = parsed.pathname
    const pathMatch = /^\/([A-Za-z0-9][A-Za-z0-9_-]{5,127})\/?$/.exec(path)
    if (
        parsed.hostname.toLowerCase() !== "go.hotmart.com" ||
        !pathMatch ||
        !/\d/.test(pathMatch[1])
    ) {
        throw new HotmartLookupError("invalid_config")
    }
    return parsed.toString()
}

function isIssuedHotlink(link: HotmartCatalogLink): boolean {
    return (
        ISSUED_HOTLINK_KINDS.has(link.kind) &&
        link.ownerVerified &&
        (link.kind !== "producer_alternative" ||
            link.producerAlternativeAuthorized === true) &&
        (link.kind !== "dynamic_destination" ||
            link.dynamicDestinationAuthorized === true) &&
        (() => {
            try {
                return normalizeIssuedHotlinkUrl(link.url) === link.url
            } catch {
                return false
            }
        })()
    )
}

function loadVerifiedAliases(
    input: unknown,
    normalize: (value: unknown) => string
): string[] {
    if (!Array.isArray(input)) throw new HotmartLookupError("invalid_config")
    const aliases = input.map(alias => {
        if (!isPlainRecord(alias) || alias.ownerVerified !== true) {
            throw new HotmartLookupError("invalid_config")
        }
        return normalize(alias.value)
    })
    if (new Set(aliases).size !== aliases.length) {
        throw new HotmartLookupError("invalid_config")
    }
    return aliases
}

/** Validate and normalize an offline, owner-curated product and offer catalog. */
export function loadHotmartOfferCatalog(
    raw: string | undefined = process.env[HOTMART_CATALOG_ENV]
): HotmartOfferCatalog {
    if (!raw?.trim()) {
        throw new HotmartLookupError("not_configured")
    }
    if (raw.length > 1_048_576) {
        throw new HotmartLookupError("invalid_config")
    }
    let input: unknown
    try {
        input = JSON.parse(raw)
    } catch {
        throw new HotmartLookupError("invalid_config")
    }
    if (
        !isPlainRecord(input) ||
        input.version !== 1 ||
        !Array.isArray(input.products) ||
        !Array.isArray(input.externalHosts)
    ) {
        throw new HotmartLookupError("invalid_config")
    }
    const externalHosts = new Set<string>()
    for (const host of input.externalHosts) {
        if (
            typeof host !== "string" ||
            host !== host.toLowerCase() ||
            host.length > 253 ||
            host
                .split(".")
                .some(label => !/^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(label))
        ) {
            throw new HotmartLookupError("invalid_config")
        }
        externalHosts.add(host)
    }
    const products: HotmartCatalogProduct[] = []
    const productIds = new Set<string>()
    const productAliases = new Set<string>()
    const offerAliases = new Set<string>()
    for (const rawProduct of input.products) {
        if (
            !isPlainRecord(rawProduct) ||
            !Array.isArray(rawProduct.aliases) ||
            !Array.isArray(rawProduct.offers)
        ) {
            throw new HotmartLookupError("invalid_config")
        }
        const productId = requiredString(rawProduct.productId, OFFER_ID_PATTERN)
        const slug = requiredString(rawProduct.slug, SLUG_PATTERN).toLowerCase()
        if (productIds.has(productId))
            throw new HotmartLookupError("invalid_config")
        productIds.add(productId)
        const affiliationStatus = rawProduct.affiliationStatus
        if (
            affiliationStatus !== "approved" &&
            affiliationStatus !== "pending" &&
            affiliationStatus !== "not_affiliated"
        ) {
            throw new HotmartLookupError("invalid_config")
        }
        const aliases = loadVerifiedAliases(rawProduct.aliases, value =>
            normalizeCatalogAlias(value, externalHosts)
        )
        for (const alias of aliases) {
            if (productAliases.has(alias))
                throw new HotmartLookupError("invalid_config")
            productAliases.add(alias)
        }
        const offers: HotmartCatalogOffer[] = []
        const offerIds = new Set<string>()
        const offerMatchKeys = new Set<string>()
        for (const rawOffer of rawProduct.offers) {
            if (
                !isPlainRecord(rawOffer) ||
                !Array.isArray(rawOffer.aliases) ||
                !Array.isArray(rawOffer.links)
            ) {
                throw new HotmartLookupError("invalid_config")
            }
            const offerId = requiredString(rawOffer.offerId, OFFER_ID_PATTERN)
            if (offerIds.has(offerId))
                throw new HotmartLookupError("invalid_config")
            if (offerMatchKeys.has(offerId))
                throw new HotmartLookupError("invalid_config")
            offerIds.add(offerId)
            offerMatchKeys.add(offerId)
            if (rawOffer.status !== "active" && rawOffer.status !== "inactive")
                throw new HotmartLookupError("invalid_config")
            const normalizedOfferAliases = loadVerifiedAliases(
                rawOffer.aliases,
                value => requiredString(value, OFFER_ID_PATTERN)
            )
            for (const alias of normalizedOfferAliases) {
                if (offerMatchKeys.has(alias))
                    throw new HotmartLookupError("invalid_config")
                offerMatchKeys.add(alias)
                const key = `${productId}:${alias}`
                if (offerAliases.has(key))
                    throw new HotmartLookupError("invalid_config")
                offerAliases.add(key)
            }
            const links: HotmartCatalogLink[] = rawOffer.links.map(rawLink => {
                if (
                    !isPlainRecord(rawLink) ||
                    !Array.isArray(rawLink.aliases) ||
                    rawLink.ownerVerified !== true ||
                    !LINK_KINDS.has(rawLink.kind as HotmartOfferLinkKind) ||
                    (rawLink.status !== "active" &&
                        rawLink.status !== "inactive")
                ) {
                    throw new HotmartLookupError("invalid_config")
                }
                if (
                    rawLink.kind === "dynamic_destination" &&
                    rawLink.dynamicDestinationAuthorized !== true
                ) {
                    throw new HotmartLookupError("invalid_config")
                }
                if (
                    rawLink.kind === "producer_alternative" &&
                    rawLink.producerAlternativeAuthorized !== true
                ) {
                    throw new HotmartLookupError("invalid_config")
                }
                const parsed = parseSafeHttpsUrl(rawLink.url, "invalid_config")
                const host = parsed.hostname.toLowerCase()
                if (!HOTMART_LINK_HOSTS.has(host) && !externalHosts.has(host)) {
                    throw new HotmartLookupError("invalid_config")
                }
                if (
                    host === "go.hotmart.com" &&
                    ISSUED_HOTLINK_KINDS.has(
                        rawLink.kind as HotmartOfferLinkKind
                    )
                ) {
                    normalizeIssuedHotlinkUrl(parsed.toString())
                }
                const linkAliases = loadVerifiedAliases(
                    rawLink.aliases,
                    value => normalizeCatalogAlias(value, externalHosts)
                )
                for (const linkAlias of linkAliases) {
                    const key = `${productId}:${offerId}:${linkAlias}`
                    if (offerAliases.has(key))
                        throw new HotmartLookupError("invalid_config")
                    offerAliases.add(key)
                }
                return {
                    url: parsed.toString(),
                    aliases: linkAliases,
                    kind: rawLink.kind as HotmartOfferLinkKind,
                    status: rawLink.status,
                    ownerVerified: true,
                    ...(rawLink.kind === "dynamic_destination"
                        ? { dynamicDestinationAuthorized: true as const }
                        : {}),
                    ...(rawLink.kind === "producer_alternative"
                        ? { producerAlternativeAuthorized: true as const }
                        : {}),
                    ...(rawLink.issuedHotlinkUrl !== undefined
                        ? {
                              issuedHotlinkUrl: normalizeIssuedHotlinkUrl(
                                  rawLink.issuedHotlinkUrl
                              ),
                          }
                        : {}),
                }
            })
            if (links.length === 0)
                throw new HotmartLookupError("invalid_config")
            for (const link of links) {
                if (link.issuedHotlinkUrl === undefined) continue
                const mappedLinks = links.filter(
                    candidate => candidate.url === link.issuedHotlinkUrl
                )
                if (
                    mappedLinks.length !== 1 ||
                    !isIssuedHotlink(mappedLinks[0])
                ) {
                    throw new HotmartLookupError("invalid_config")
                }
            }
            offers.push({
                offerId,
                aliases: normalizedOfferAliases,
                status: rawOffer.status,
                links,
            })
        }
        products.push({ productId, slug, aliases, affiliationStatus, offers })
    }
    if (!products.length) throw new HotmartLookupError("not_configured")
    return { version: 1, externalHosts: [...externalHosts], products }
}

/** Resolve only an exact owner-approved product, offer, and active link. */
export function resolveHotmartOffer(
    rawUrl: string,
    rawCatalog: string | undefined = process.env[HOTMART_CATALOG_ENV]
): HotmartCatalogResolution {
    const parsed = parseSafeHttpsUrl(rawUrl, "invalid_url")
    const catalog = loadHotmartOfferCatalog(rawCatalog)
    let alias: string
    let productSlug: string
    try {
        const product = normalizeHotmartProductUrl(rawUrl)
        const offerIds = parsed.searchParams.getAll("off")
        if (
            offerIds.length > 1 ||
            (offerIds.length === 1 && !OFFER_ID_PATTERN.test(offerIds[0]))
        ) {
            throw new HotmartLookupError("invalid_url")
        }
        alias = `${product.canonicalUrl}${parsed.search}${parsed.hash}`
        productSlug = product.productSlug
    } catch (error) {
        if (error instanceof HotmartLookupError && error.code === "invalid_url")
            throw error
        if (error instanceof HotmartLookupError) {
            alias = parsed.toString()
            productSlug = ""
        } else {
            throw error
        }
    }
    const matches = catalog.products.filter(
        product =>
            product.aliases.includes(alias) ||
            product.offers.some(offer =>
                offer.links.some(
                    link => link.url === alias || link.aliases.includes(alias)
                )
            ) ||
            (!parsed.hash &&
                (parsed.searchParams.size === 0 ||
                    [...parsed.searchParams.keys()].every(
                        key => key === "off"
                    )) &&
                product.aliases.includes(`slug:${productSlug}`))
    )
    if (matches.length !== 1)
        return {
            status: matches.length ? "ambiguous" : "no_match",
            productSlug,
        }
    const product = matches[0]
    if (product.affiliationStatus === "pending")
        return {
            status: "pending",
            productId: product.productId,
            productSlug: product.slug,
            reason: "affiliation",
        }
    if (product.affiliationStatus === "not_affiliated")
        return {
            status: "enrollment_required",
            productId: product.productId,
            productSlug: product.slug,
        }
    const requestedOffer = parsed.searchParams.getAll("off")
    if (requestedOffer.length > 1)
        return { status: "ambiguous", productSlug: product.slug }
    const offers = requestedOffer.length
        ? product.offers.filter(
              offer =>
                  offer.aliases.includes(requestedOffer[0]) ||
                  offer.offerId === requestedOffer[0]
          )
        : product.offers.filter(offer =>
                offer.links.some(
                    link => link.url === alias || link.aliases.includes(alias)
                )
            ).length
          ? product.offers.filter(offer =>
                offer.links.some(
                    link => link.url === alias || link.aliases.includes(alias)
                )
            )
          : product.offers
    if (offers.length > 1)
        return { status: "ambiguous", productSlug: product.slug }
    if (offers.length === 0)
        return {
            status: "pending",
            productId: product.productId,
            productSlug: product.slug,
            reason: "offer",
        }
    const offer = offers[0]
    if (offer.status !== "active")
        return {
            status: "inactive",
            productId: product.productId,
            productSlug: product.slug,
            offerId: offer.offerId,
        }
    const linksForAlias = offer.links.filter(
        link => link.url === alias || link.aliases.includes(alias)
    )
    let links: HotmartCatalogLink[]
    if (linksForAlias.length) {
        if (linksForAlias.length !== 1) {
            return { status: "ambiguous", productSlug: product.slug }
        }
        const matchedLink = linksForAlias[0]
        if (matchedLink.status !== "active") {
            return {
                status: "inactive",
                productId: product.productId,
                productSlug: product.slug,
                offerId: offer.offerId,
            }
        }
        const targetUrl = isIssuedHotlink(matchedLink)
            ? matchedLink.url
            : matchedLink.issuedHotlinkUrl
        if (!targetUrl) return { status: "no_match", productSlug: product.slug }
        links = offer.links.filter(
            link => link.url === targetUrl && isIssuedHotlink(link)
        )
    } else {
        links = offer.links.filter(isIssuedHotlink)
    }
    links = links.filter(link => link.status === "active")
    if (links.length !== 1)
        return links.length
            ? { status: "ambiguous", productSlug: product.slug }
            : {
                  status: "inactive",
                  productId: product.productId,
                  productSlug: product.slug,
                  offerId: offer.offerId,
              }
    return {
        status: "matched",
        affiliateUrl: links[0].url,
        productId: product.productId,
        productSlug: product.slug,
        offerId: offer.offerId,
        linkKind: links[0].kind,
    }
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
): HotmartAllowlist {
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

    const allowlist: HotmartAllowlist = Object.assign(
        new Map<string, string>(),
        { ambiguousAliases: new Set<string>() }
    )
    const addAlias = (alias: string, hotlink: string) => {
        if (allowlist.ambiguousAliases.has(alias)) return
        const existing = allowlist.get(alias)
        if (existing && existing !== hotlink) {
            allowlist.delete(alias)
            allowlist.ambiguousAliases.add(alias)
            return
        }
        allowlist.set(alias, hotlink)
    }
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
            addAlias(`slug:${slug}`, hotlink)
            continue
        }
        const product = normalizeHotmartProductUrl(key)
        addAlias(product.canonicalUrl, hotlink)
        addAlias(`slug:${product.productSlug}`, hotlink)
    }

    if (allowlist.size === 0 && allowlist.ambiguousAliases.size === 0) {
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
    if (
        allowlist.ambiguousAliases.has(product.canonicalUrl) ||
        allowlist.ambiguousAliases.has(`slug:${product.productSlug}`)
    ) {
        throw new HotmartLookupError("ambiguous_offer")
    }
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

/**
 * Resolve a runtime Hotmart request through the opt-in verified offer catalog.
 * The legacy allowlist remains active when no catalog is configured. Once a
 * catalog is configured, unresolved catalog entries never fall through to a
 * product-only legacy mapping that could select the wrong offer.
 */
export function lookupHotmartRuntimeAffiliateLink(
    rawUrl: string,
    rawCatalog: string | undefined = process.env[HOTMART_CATALOG_ENV],
    rawAllowlist: string | undefined = process.env[HOTMART_LINKS_ENV]
): HotmartLookupResult {
    if (!rawCatalog?.trim()) {
        return lookupHotmartAffiliateLink(rawUrl, rawAllowlist)
    }

    const resolution = resolveHotmartOffer(rawUrl, rawCatalog)
    if (resolution.status === "matched") {
        return {
            affiliateUrl: resolution.affiliateUrl,
            productSlug: resolution.productSlug,
            source: "operator_allowlist",
        }
    }
    if (resolution.status === "inactive") {
        throw new HotmartLookupError("inactive_offer")
    }
    if (resolution.status === "ambiguous") {
        throw new HotmartLookupError("ambiguous_offer")
    }
    if (resolution.status === "enrollment_required") {
        throw new HotmartLookupError("enrollment_required")
    }

    // Pending affiliation/offers and absent products are valid misses. A later
    // queue integration can handle these without ever returning a wrong link.
    throw new HotmartLookupError("not_found")
}
