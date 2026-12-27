"use client"

import PageHeader from "@/components/layout/page-header"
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
    { key: "shopee", status: "comingSoon" },
    { key: "aliexpress", status: "comingSoon" },
    { key: "eduzz", status: "comingSoon" },
]

interface AffiliateLookupResponse {
    available?: boolean
    affiliateUrl?: string
    code?: string
    success?: boolean
    data?: { affiliateUrl?: string }
}

export default function AmazonAffiliatePage() {
    const { locale: _locale } = useLocale()
    const t = useTranslations("amazonAffiliate")
    const [inputUrl, setInputUrl] = useState("")
    const [affiliateUrl, setAffiliateUrl] = useState("")
    const [error, setError] = useState<string | null>(null)
    const [hotmartUrl, setHotmartUrl] = useState("")
    const [hotmartAffiliateUrl, setHotmartAffiliateUrl] = useState("")
    const [hotmartError, setHotmartError] = useState<string | null>(null)
    const [hotmartPending, setHotmartPending] = useState(false)

    const tag = process.env.NEXT_PUBLIC_AMAZON_ASSOCIATES_TAG || ""

    const onGenerate = async () => {
        setError(null)
        setAffiliateUrl("")

        let inputHostname: string
        try {
            inputHostname = new URL(inputUrl).hostname.toLowerCase()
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

        const isHotmart = [
            "hotmart.com",
            "www.hotmart.com",
            "pay.hotmart.com",
        ].includes(inputHostname)

        if (isMercadoLivre || isHotmart) {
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
                        body: JSON.stringify({ url: inputUrl }),
                    }
                )
                const data = (await response
                    .json()
                    .catch(() => null)) as AffiliateLookupResponse | null
                const link = isHotmart
                    ? data?.data?.affiliateUrl
                    : data?.affiliateUrl
                if (
                    response.ok &&
                    typeof link === "string" &&
                    link.startsWith("https://")
                ) {
                    setAffiliateUrl(link)
                    return
                }
                if (isHotmart) {
                    const code = data?.code
                    setError(
                        code === "not_configured" || code === "invalid_config"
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
            }
            return
        }

        if (
            inputHostname !== "amazon.com" &&
            !inputHostname.endsWith(".amazon.com") &&
            !/^amazon\.[a-z.]+$/.test(inputHostname)
        ) {
            setError(t("invalidUrl"))
            return
        }

        try {
            if (!tag) {
                setError(t("missingTagError"))
                return
            }

            const out = generateAmazonAffiliateLink({ url: inputUrl, tag })
            setAffiliateUrl(out)
        } catch {
            setError(t("invalidUrl"))
        }
    }

    const onGenerateHotmart = async () => {
        setHotmartError(null)
        setHotmartAffiliateUrl("")
        setHotmartPending(true)
        try {
            const response = await fetch("/api/affiliates/hotmart", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                },
                body: JSON.stringify({ url: hotmartUrl }),
            })
            const payload = (await response.json()) as {
                success?: boolean
                code?: string
                data?: { affiliateUrl?: string }
            }
            if (
                !response.ok ||
                !payload.success ||
                !payload.data?.affiliateUrl
            ) {
                if (
                    payload.code === "not_configured" ||
                    payload.code === "invalid_config"
                ) {
                    setHotmartError(t("hotmart.notConfigured"))
                } else if (payload.code === "not_found") {
                    setHotmartError(t("hotmart.notFound"))
                } else if (response.status === 429) {
                    setHotmartError(t("hotmart.rateLimited"))
                } else {
                    setHotmartError(t("hotmart.invalidUrl"))
                }
                return
            }
            setHotmartAffiliateUrl(payload.data.affiliateUrl)
        } catch {
            setHotmartError(t("hotmart.invalidUrl"))
        } finally {
            setHotmartPending(false)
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

            {/* Amazon link generator */}
            <section className="max-w-2xl mx-auto px-4 pb-16">
                <div className="rounded-xl border border-border bg-card p-6 space-y-4">
                    <div className="flex items-center gap-2">
                        <ExternalLink className="h-5 w-5 text-primary" />
                        <h2 className="text-xl font-semibold text-foreground">
                            {t("platforms.items.amazon.name")}
                        </h2>
                    </div>
                    <div className="space-y-3">
                        <input
                            type="url"
                            value={inputUrl}
                            onChange={e => setInputUrl(e.target.value)}
                            placeholder={t("urlPlaceholder")}
                            aria-label={t("sharedUrlLabel")}
                            className="w-full border border-input dark:border-border rounded-md p-2 bg-card text-foreground dark:text-foreground"
                        />
                        <button
                            onClick={onGenerate}
                            className="px-4 py-2 rounded-md bg-primary text-primary-foreground hover:bg-primary"
                        >
                            {t("generate")}
                        </button>
                        {error && (
                            <div className="text-sm text-red-600" role="alert">
                                {error}
                            </div>
                        )}
                        {affiliateUrl && (
                            <div className="mt-4 p-3 rounded-md border border-border dark:border-border">
                                <div className="text-sm text-foreground dark:text-foreground break-all">
                                    {affiliateUrl}
                                </div>
                                <a
                                    href={affiliateUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-block mt-2 text-primary hover:underline"
                                >
                                    {t("openLink")}
                                </a>
                            </div>
                        )}
                    </div>
                </div>
            </section>

            {/* Hotmart link generator */}
            <section className="max-w-2xl mx-auto px-4 pb-16">
                <div className="rounded-xl border border-border bg-card p-6 space-y-4">
                    <div className="flex items-center gap-2">
                        <ExternalLink className="h-5 w-5 text-primary" />
                        <h2 className="text-xl font-semibold text-foreground">
                            {t("platforms.items.hotmart.name")}
                        </h2>
                    </div>
                    <p className="text-sm text-muted-foreground">
                        {t("hotmart.helper")}
                    </p>
                    <div className="space-y-3">
                        <input
                            type="url"
                            value={hotmartUrl}
                            onChange={e => setHotmartUrl(e.target.value)}
                            placeholder="https://hotmart.com/pt-br/products/..."
                            aria-label={t("hotmart.urlLabel")}
                            className="w-full border border-input dark:border-border rounded-md p-2 bg-card text-foreground dark:text-foreground"
                        />
                        <button
                            type="button"
                            onClick={onGenerateHotmart}
                            disabled={hotmartPending}
                            className="px-4 py-2 rounded-md bg-primary text-primary-foreground hover:bg-primary disabled:opacity-60"
                        >
                            {hotmartPending
                                ? t("hotmart.generating")
                                : t("generate")}
                        </button>
                        {hotmartError && (
                            <div className="text-sm text-red-600" role="alert">
                                {hotmartError}
                            </div>
                        )}
                        {hotmartAffiliateUrl && (
                            <div className="mt-4 p-3 rounded-md border border-border dark:border-border">
                                <div className="text-sm text-foreground dark:text-foreground break-all">
                                    {hotmartAffiliateUrl}
                                </div>
                                <a
                                    href={hotmartAffiliateUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-block mt-2 text-primary hover:underline"
                                >
                                    {t("openLink")}
                                </a>
                            </div>
                        )}
                    </div>
                </div>
            </section>
        </main>
    )
}
