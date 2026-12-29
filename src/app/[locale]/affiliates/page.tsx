"use client"

import PageHeader from "@/components/layout/page-header"
import {
    useAffiliateRequestStatus,
    type AffiliateRequestPlatform,
} from "@/hooks/use-affiliate-request-status"
import { useLocale } from "@/hooks/use-locale"
import { generateAmazonAffiliateLink } from "@/lib/amazon"
import { CheckCircle2, Clock, ExternalLink, Link2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { useState } from "react"

type PlatformStatus = "supported" | "comingSoon"

interface Platform {
    key: string
    status: PlatformStatus
}

const platforms: Platform[] = [
    { key: "amazon", status: "supported" },
    { key: "mercado-livre", status: "supported" },
    { key: "hotmart", status: "supported" },
    { key: "shopee", status: "supported" },
    { key: "aliexpress", status: "supported" },
    { key: "eduzz", status: "comingSoon" },
]

interface AffiliateLookupResponse {
    available?: boolean
    affiliateUrl?: string
    code?: string
    success?: boolean
    data?: { affiliateUrl?: string }
}

const MERCADO_LIVRE_HOSTS = [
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

function isOfficialHost(hostname: string, allowedHosts: string[]): boolean {
    const normalizedHost = hostname.toLowerCase().replace(/\.$/, "")
    return allowedHosts.some(
        allowedHost =>
            normalizedHost === allowedHost ||
            normalizedHost.endsWith(`.${allowedHost}`)
    )
}

function isPlausibleHotmartAliasUrl(value: string): boolean {
    if (
        value.length > 2048 ||
        value.trim() !== value ||
        /[\u0000-\u0020\u007f]/u.test(value)
    ) {
        return false
    }

    try {
        const url = new URL(value)
        const hostname = url.hostname.toLowerCase()
        return (
            url.protocol === "https:" &&
            !url.username &&
            !url.password &&
            !url.port &&
            !hostname.endsWith(".") &&
            hostname.includes(".") &&
            hostname !== "localhost" &&
            !hostname.endsWith(".localhost") &&
            !/^\d+(?:\.\d+){3}$/.test(hostname) &&
            !hostname.includes(":") &&
            url.pathname !== "/" &&
            !/(?:^|\/)(?:account|accounts|cart|checkout|login|logout|my-account|my-orders|order|orders|profile|settings|user|users|wishlist)(?:\/|$)/i.test(
                url.pathname
            ) &&
            ![...url.searchParams.keys()].some(key =>
                [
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
                    "phone",
                    "passphrase",
                    "session",
                    "signature",
                    "token",
                ].includes(key.toLowerCase())
            )
        )
    } catch {
        return false
    }
}

function isExpectedAffiliateUrl(platform: string, value: string): boolean {
    try {
        const url = new URL(value)
        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            url.port
        ) {
            return false
        }

        switch (platform) {
            case "mercado-livre":
                return isOfficialHost(url.hostname, MERCADO_LIVRE_HOSTS)
            case "hotmart":
                return url.hostname.toLowerCase() === "go.hotmart.com"
            case "shopee":
                return isOfficialHost(url.hostname, ["shopee.com.br"])
            case "aliexpress":
                return ["s.click.aliexpress.com", "a.aliexpress.com"].includes(
                    url.hostname.toLowerCase()
                )
            default:
                return false
        }
    } catch {
        return false
    }
}

function isRequestableProductUrl(
    platform: AffiliateRequestPlatform,
    value: string
): boolean {
    if (
        value.length > 2048 ||
        value.trim() !== value ||
        /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(
            value
        )
    ) {
        return false
    }
    try {
        const url = new URL(value)
        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            url.hash ||
            url.port ||
            [...url.searchParams.keys()].some(key =>
                [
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
                ].includes(key.toLowerCase())
            ) ||
            /(?:^|\/)(?:account|accounts|cart|carrinho|checkout|login|logout|meus-pedidos|minha-conta|my-account|my-orders|order|orders|pedido|pedidos|perfil|profile|settings|user|users|wishlist)(?:\/|$)/i.test(
                url.pathname
            )
        ) {
            return false
        }

        switch (platform) {
            case "mercado-livre":
                return (
                    isOfficialHost(url.hostname, MERCADO_LIVRE_HOSTS) &&
                    /(?:^|\/)ML[A-Z]-?\d{6,}(?:[-/.]|$)/i.test(url.pathname)
                )
            case "hotmart":
                if (
                    ["hotmart.com", "www.hotmart.com"].includes(
                        url.hostname.toLowerCase()
                    )
                ) {
                    return /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:products|product)\/[^/]+(?:\/|$)/i.test(
                        url.pathname
                    )
                }
                return (
                    url.hostname.toLowerCase() === "pay.hotmart.com" &&
                    /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?[a-z0-9][a-z0-9-]{0,127}\/?$/i.test(
                        url.pathname
                    )
                )
            case "shopee":
                return (
                    isOfficialHost(url.hostname, ["shopee.com.br"]) &&
                    (/^\/product\/\d+\/\d+(?:\/|$)/i.test(url.pathname) ||
                        /^\/i\.\d+\.\d+(?:\/|$)/i.test(url.pathname))
                )
            case "aliexpress":
                return (
                    [
                        "aliexpress.com",
                        "www.aliexpress.com",
                        "m.aliexpress.com",
                        "pt.aliexpress.com",
                    ].includes(url.hostname.toLowerCase()) &&
                    /^\/item\/\d+(?:\.html)?(?:\/|$)/i.test(url.pathname)
                )
            default:
                return false
        }
    } catch {
        return false
    }
}

export default function AmazonAffiliatePage() {
    const { locale: _locale } = useLocale()
    const t = useTranslations("amazonAffiliate")
    const [inputUrl, setInputUrl] = useState("")
    const [affiliateUrl, setAffiliateUrl] = useState("")
    const [error, setError] = useState<string | null>(null)
    const [fallbackError, setFallbackError] = useState<string | null>(null)
    const [isGenerating, setIsGenerating] = useState(false)
    const [showRequestState, setShowRequestState] = useState(false)
    const {
        state: requestState,
        submitRequest,
        cancelRequest,
        resumeRequest,
    } = useAffiliateRequestStatus()

    const isWaitingForRequest =
        showRequestState &&
        (requestState.status === "submitting" ||
            requestState.status === "pending")
    const displayedAffiliateUrl =
        affiliateUrl ||
        (showRequestState && requestState.status === "ready"
            ? requestState.affiliateUrl
            : "")

    const copyAffiliateUrl = async () => {
        if (!displayedAffiliateUrl) return
        try {
            await navigator.clipboard.writeText(displayedAffiliateUrl)
            setError(t("request.copied"))
        } catch {
            setError(t("request.copyFailed"))
        }
    }

    const tag = process.env.NEXT_PUBLIC_AMAZON_ASSOCIATES_TAG || ""

    const onGenerate = async () => {
        cancelRequest()
        setError(null)
        setAffiliateUrl("")
        setFallbackError(null)
        setShowRequestState(false)

        const trimmedUrl = inputUrl.trim()
        let inputHostname: string
        try {
            inputHostname = new URL(trimmedUrl).hostname.toLowerCase()
        } catch {
            setError(t("invalidUrl"))
            return
        }

        const mercadoLivreHosts = [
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
        const isMercadoLivre = mercadoLivreHosts.some(
            host => inputHostname === host || inputHostname.endsWith(`.${host}`)
        )

        const isHotmartHost = [
            "hotmart.com",
            "www.hotmart.com",
            "pay.hotmart.com",
        ].includes(inputHostname)

        const isShopee =
            inputHostname === "shopee.com.br" ||
            inputHostname.endsWith(".shopee.com.br")
        const isAliExpress = [
            "aliexpress.com",
            "www.aliexpress.com",
            "m.aliexpress.com",
            "pt.aliexpress.com",
        ].includes(inputHostname)
        const isAmazon =
            inputHostname === "amazon.com" ||
            inputHostname.endsWith(".amazon.com") ||
            /^amazon\.[a-z.]+$/.test(inputHostname)

        const isHotmart =
            isHotmartHost ||
            (!isMercadoLivre &&
                !isShopee &&
                !isAliExpress &&
                !isAmazon &&
                isPlausibleHotmartAliasUrl(trimmedUrl))

        if (isShopee) {
            setIsGenerating(true)
            try {
                const response = await fetch(
                    "/api/affiliates/shopee/short-link",
                    {
                        method: "POST",
                        headers: {
                            "content-type": "application/json",
                            accept: "application/json",
                        },
                        body: JSON.stringify({ originUrl: trimmedUrl }),
                    }
                )
                const data = (await response.json().catch(() => null)) as {
                    available?: boolean
                    error?: string
                    shortLink?: string
                    success?: boolean
                } | null
                if (response.status === 429) {
                    setError(t("hotmart.rateLimited"))
                    return
                }
                if (
                    response.ok &&
                    data?.success &&
                    typeof data.shortLink === "string" &&
                    isExpectedAffiliateUrl("shopee", data.shortLink)
                ) {
                    setAffiliateUrl(data.shortLink)
                    return
                }
                if (
                    response.ok &&
                    data?.success === false &&
                    data.available === false &&
                    data.error === "UNAVAILABLE"
                ) {
                    if (isRequestableProductUrl("shopee", trimmedUrl)) {
                        setFallbackError(t("shopee.noMatchError"))
                        setShowRequestState(true)
                        await submitRequest({
                            platform: "shopee",
                            url: trimmedUrl,
                        })
                        return
                    }
                }
            } catch {
                // Preserve the existing fallback message after transport errors.
            } finally {
                setIsGenerating(false)
            }
            setError(t("shopee.noMatchError"))
            return
        }

        if (isAliExpress) {
            setIsGenerating(true)
            try {
                const response = await fetch("/api/affiliates/aliexpress", {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        accept: "application/json",
                    },
                    body: JSON.stringify({ url: trimmedUrl }),
                })
                const data = (await response.json().catch(() => null)) as {
                    success?: boolean
                    affiliateUrl?: string
                    error?: string
                } | null
                if (response.status === 429) {
                    setError(t("hotmart.rateLimited"))
                    return
                }
                if (
                    response.ok &&
                    data?.success &&
                    typeof data.affiliateUrl === "string" &&
                    isExpectedAffiliateUrl("aliexpress", data.affiliateUrl)
                ) {
                    setAffiliateUrl(data.affiliateUrl)
                    return
                }
                if (
                    response.status === 502 &&
                    data?.error ===
                        "AliExpress affiliate configuration is missing" &&
                    isRequestableProductUrl("aliexpress", trimmedUrl)
                ) {
                    setFallbackError(t("aliexpress.serviceUnavailable"))
                    setShowRequestState(true)
                    await submitRequest({
                        platform: "aliexpress",
                        url: trimmedUrl,
                    })
                    return
                }
            } catch {
                // API errors are reported with localized copy below.
            } finally {
                setIsGenerating(false)
            }
            setError(t("aliexpress.serviceUnavailable"))
            return
        }

        if (isMercadoLivre || isHotmart) {
            setIsGenerating(true)
            try {
                const response = await fetch(
                    isHotmart
                        ? "/api/affiliates/hotmart"
                        : "/api/affiliates/mercado-livre",
                    {
                        method: "POST",
                        headers: {
                            "content-type": "application/json",
                            accept: "application/json",
                        },
                        body: JSON.stringify({ url: trimmedUrl }),
                    }
                )
                const data = (await response
                    .json()
                    .catch(() => null)) as AffiliateLookupResponse | null
                if (response.status === 429) {
                    setError(t("hotmart.rateLimited"))
                    return
                }
                const link = isHotmart
                    ? data?.data?.affiliateUrl
                    : data?.affiliateUrl
                if (
                    response.ok &&
                    typeof link === "string" &&
                    isExpectedAffiliateUrl(
                        isHotmart ? "hotmart" : "mercado-livre",
                        link
                    )
                ) {
                    setAffiliateUrl(link)
                    return
                }
                if (
                    !isHotmart &&
                    response.ok &&
                    data?.available === false &&
                    data.code === "unavailable" &&
                    isRequestableProductUrl("mercado-livre", trimmedUrl)
                ) {
                    setFallbackError(t("mercadoLivreUnavailable"))
                    setShowRequestState(true)
                    await submitRequest({
                        platform: "mercado-livre",
                        url: trimmedUrl,
                    })
                    return
                }
                if (
                    isHotmart &&
                    ((data?.code === "not_found" && response.status === 404) ||
                        (data?.code === "not_configured" &&
                            response.status === 503)) &&
                    isRequestableProductUrl("hotmart", trimmedUrl)
                ) {
                    setFallbackError(
                        data?.code === "not_configured"
                            ? t("hotmart.notConfigured")
                            : t("hotmart.notFound")
                    )
                    setShowRequestState(true)
                    await submitRequest({
                        platform: "hotmart",
                        url: trimmedUrl,
                    })
                    return
                }
                if (isHotmart) {
                    const code = data?.code
                    setError(
                        code === "inactive_offer"
                            ? t("hotmart.inactiveOffer")
                            : code === "ambiguous_offer"
                              ? t("hotmart.ambiguousOffer")
                              : code === "enrollment_required"
                                ? t("hotmart.enrollmentRequired")
                                : code === "not_configured" ||
                                    code === "invalid_config"
                                  ? t("hotmart.notConfigured")
                                  : code === "not_found"
                                    ? t("hotmart.notFound")
                                    : t("hotmart.invalidUrl")
                    )
                } else {
                    setError(t("mercadoLivreUnavailable"))
                }
            } catch {
                setError(
                    isHotmart
                        ? t("hotmart.invalidUrl")
                        : t("mercadoLivreUnavailable")
                )
            } finally {
                setIsGenerating(false)
            }
            return
        }

        if (!isAmazon) {
            setError(t("invalidUrl"))
            return
        }

        try {
            if (!tag) {
                setError(t("missingTagError"))
                return
            }

            const out = generateAmazonAffiliateLink({ url: trimmedUrl, tag })
            setAffiliateUrl(out)
        } catch {
            setError(t("invalidUrl"))
        }
    }

    return (
        <main className="min-h-screen bg-card dark:bg-background">
            <PageHeader
                eyebrow={t("hero.badge")}
                title={t("hero.title")}
                subtitle={t("hero.subtitle")}
            />

            {/* Supported platforms */}
            <section className="max-w-5xl mx-auto px-4 py-12">
                <div className="text-center mb-8">
                    <h2 className="text-3xl font-bold text-foreground">
                        {t("platforms.title")}
                    </h2>
                    <p className="mt-3 text-muted-foreground max-w-2xl mx-auto">
                        {t("platforms.subtitle")}
                    </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {platforms.map(platform => (
                        <div
                            key={platform.key}
                            className={`rounded-xl border p-5 flex flex-col gap-3 transition-colors ${
                                platform.status === "supported"
                                    ? "border-primary/40 bg-primary/5"
                                    : "border-border bg-muted/30"
                            }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <Link2 className="h-5 w-5 text-primary" />
                                    <h3 className="font-semibold text-foreground">
                                        {t(
                                            `platforms.items.${platform.key}.name`
                                        )}
                                    </h3>
                                </div>
                                <span
                                    className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-full ${
                                        platform.status === "supported"
                                            ? "bg-primary/10 text-primary"
                                            : "bg-muted text-muted-foreground"
                                    }`}
                                >
                                    {platform.status === "supported" ? (
                                        <CheckCircle2 className="h-3 w-3" />
                                    ) : (
                                        <Clock className="h-3 w-3" />
                                    )}
                                    {t(`platforms.${platform.status}`)}
                                </span>
                            </div>
                            <p className="text-sm text-muted-foreground">
                                {t(
                                    `platforms.items.${platform.key}.description`
                                )}
                            </p>
                        </div>
                    ))}
                </div>
            </section>

            {/* Shared affiliate link generator */}
            <section className="max-w-2xl mx-auto px-4 pb-16">
                <div className="rounded-xl border border-border bg-card p-6 space-y-4">
                    <div className="flex items-center gap-2">
                        <ExternalLink className="h-5 w-5 text-primary" />
                        <h2 className="text-xl font-semibold text-foreground">
                            {t("generate")}
                        </h2>
                    </div>
                    <form
                        onSubmit={event => {
                            event.preventDefault()
                            void onGenerate()
                        }}
                        className="space-y-3"
                    >
                        <input
                            type="text"
                            inputMode="url"
                            value={inputUrl}
                            onChange={e => {
                                setInputUrl(e.target.value)
                                setFallbackError(null)
                                setShowRequestState(false)
                            }}
                            placeholder={t("urlPlaceholder")}
                            aria-label={t("sharedUrlLabel")}
                            aria-describedby="affiliate-hotmart-alias-note affiliate-request-status"
                            className="w-full border border-input dark:border-border rounded-md p-2 bg-card text-foreground dark:text-foreground"
                        />
                        <p
                            id="affiliate-hotmart-alias-note"
                            className="text-xs text-muted-foreground"
                        >
                            {t("hotmart.aliasNote")}
                        </p>
                        <button
                            type="submit"
                            disabled={isGenerating || isWaitingForRequest}
                            className="px-4 py-2 rounded-md bg-primary text-primary-foreground hover:bg-primary"
                        >
                            {isGenerating ||
                            (showRequestState &&
                                requestState.status === "submitting")
                                ? t("generating")
                                : t("generate")}
                        </button>
                        {error && (
                            <div className="text-sm text-red-600" role="alert">
                                {error}
                            </div>
                        )}
                        {displayedAffiliateUrl && (
                            <div className="mt-4 p-3 rounded-md border border-border dark:border-border">
                                <div className="text-sm text-foreground dark:text-foreground break-all">
                                    {displayedAffiliateUrl}
                                </div>
                                <a
                                    href={displayedAffiliateUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-block mt-2 text-primary hover:underline"
                                >
                                    {t("openLink")}
                                </a>
                                <button
                                    type="button"
                                    onClick={() => void copyAffiliateUrl()}
                                    className="inline-block mt-2 ml-4 text-primary hover:underline"
                                >
                                    {t("request.copy")}
                                </button>
                            </div>
                        )}
                        {showRequestState && (
                            <div
                                id="affiliate-request-status"
                                aria-live="polite"
                                aria-atomic="true"
                                className="space-y-2 text-sm"
                            >
                                {requestState.status === "submitting" && (
                                    <p role="status">{t("request.pending")}</p>
                                )}
                                {requestState.status === "pending" && (
                                    <div className="space-y-2">
                                        <h3 className="font-semibold">
                                            {t("request.pendingTitle")}
                                        </h3>
                                        <p role="status">
                                            {t("request.waiting")}
                                        </p>
                                        <p>{t("request.pending")}</p>
                                        <p className="text-muted-foreground">
                                            {t("request.commissionNote")}
                                        </p>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                cancelRequest()
                                            }}
                                            className="px-3 py-2 rounded-md border border-border text-foreground"
                                        >
                                            {t("request.cancel")}
                                        </button>
                                    </div>
                                )}
                                {requestState.status === "ready" && (
                                    <p role="status">
                                        {t("request.ready")}{" "}
                                        {t("request.commissionNote")}
                                    </p>
                                )}
                                {requestState.status === "unavailable" && (
                                    <p role="alert">
                                        {t("request.unavailable")}
                                    </p>
                                )}
                                {requestState.status === "expired" && (
                                    <p role="alert">{t("request.expired")}</p>
                                )}
                                {requestState.status === "disabled" && (
                                    <p role="alert">
                                        {fallbackError || t("request.disabled")}
                                    </p>
                                )}
                                {requestState.status === "timeout" && (
                                    <p role="alert">{t("request.timeout")}</p>
                                )}
                                {requestState.status === "error" && (
                                    <p role="alert">{t("request.error")}</p>
                                )}
                                {requestState.status === "cancelled" && (
                                    <p role="status">
                                        {t("request.cancelled")}
                                    </p>
                                )}
                                {[
                                    "unavailable",
                                    "expired",
                                    "disabled",
                                    "timeout",
                                    "error",
                                    "cancelled",
                                ].includes(requestState.status) && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (
                                                requestState.status ===
                                                "timeout"
                                            ) {
                                                void resumeRequest()
                                                return
                                            }
                                            void resumeRequest().then(
                                                resumed => {
                                                    if (!resumed)
                                                        void onGenerate()
                                                }
                                            )
                                        }}
                                        className="px-3 py-2 rounded-md border border-border text-foreground"
                                    >
                                        {t("request.retry")}
                                    </button>
                                )}
                            </div>
                        )}
                    </form>
                </div>
            </section>
        </main>
    )
}
