"use client"

import { useCallback, useEffect, useRef, useState } from "react"

export type AffiliateRequestPlatform =
    | "mercado-livre"
    | "hotmart"
    | "aliexpress"
    | "shopee"

export type AffiliateRequestState =
    | { status: "idle" }
    | { status: "submitting" }
    | { status: "pending" }
    | { status: "ready"; affiliateUrl: string }
    | { status: "unavailable" }
    | { status: "expired" }
    | { status: "disabled" }
    | { status: "timeout" }
    | { status: "error" }
    | { status: "cancelled" }

export interface SubmitAffiliateRequestInput {
    platform: AffiliateRequestPlatform
    url: string
}

const ENDPOINT = "/api/affiliates/requests"
const MAX_ATTEMPTS = 12
const DEFAULT_RETRY_MS = 5000
const MAX_RETRY_MS = 15000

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

function officialHost(hostname: string, hosts: string[]): boolean {
    const normalized = hostname.toLowerCase().replace(/\.$/, "")
    return hosts.some(host => normalized === host || normalized.endsWith(`.${host}`))
}

function isValidAffiliateUrl(platform: AffiliateRequestPlatform, value: unknown): value is string {
    if (typeof value !== "string" || value.length > 2048) return false
    try {
        const url = new URL(value)
        if (url.protocol !== "https:" || url.username || url.password || url.port) return false
        switch (platform) {
            case "mercado-livre":
                return officialHost(url.hostname, MERCADO_LIVRE_HOSTS)
            case "hotmart":
                return url.hostname.toLowerCase() === "go.hotmart.com"
            case "shopee":
                return officialHost(url.hostname, ["shopee.com.br"])
            case "aliexpress":
                return ["s.click.aliexpress.com", "a.aliexpress.com"].includes(url.hostname.toLowerCase())
        }
    } catch {
        return false
    }
}

function retryDelay(value: unknown): number {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return DEFAULT_RETRY_MS
    }
    return Math.min(MAX_RETRY_MS, Math.max(1000, Math.round(value * 1000)))
}

function wait(delay: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new DOMException("Aborted", "AbortError"))
            return
        }
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", onAbort)
            resolve()
        }, delay)
        const onAbort = () => {
            clearTimeout(timer)
            reject(new DOMException("Aborted", "AbortError"))
        }
        signal.addEventListener("abort", onAbort, { once: true })
    })
}

async function post(body: Record<string, string>, signal: AbortSignal): Promise<Record<string, unknown>> {
    const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal,
        credentials: "same-origin",
    })
    if (response.status === 404 || response.status === 503) {
        return { status: "disabled" }
    }
    if (!response.ok) throw new Error("Affiliate request failed")
    const data: unknown = await response.json()
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Invalid affiliate response")
    }
    return data as Record<string, unknown>
}

export function useAffiliateRequestStatus() {
    const [state, setState] = useState<AffiliateRequestState>({ status: "idle" })
    const generation = useRef(0)
    const controller = useRef<AbortController | null>(null)
    const mounted = useRef(true)

    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
            generation.current += 1
            controller.current?.abort()
            controller.current = null
        }
    }, [])

    const cancelRequest = useCallback(() => {
        if (!controller.current) return
        generation.current += 1
        controller.current.abort()
        controller.current = null
        if (mounted.current) setState({ status: "cancelled" })
    }, [])

    const submitRequest = useCallback(async ({ platform, url }: SubmitAffiliateRequestInput): Promise<void> => {
        controller.current?.abort()
        const requestController = new AbortController()
        controller.current = requestController
        const current = ++generation.current
        const isCurrent = () => mounted.current && generation.current === current
        setState({ status: "submitting" })

        try {
            const submitted = await post({ action: "submit", platform, url }, requestController.signal)
            if (!isCurrent()) return
            if (submitted.status === "pending") {
                if (typeof submitted.token !== "string" || !submitted.token || submitted.token.length > 4096) {
                    throw new Error("Invalid affiliate response")
                }
                let delay = retryDelay(submitted.retryAfterSeconds)
                setState({ status: "pending" })
                for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
                    await wait(delay, requestController.signal)
                    if (!isCurrent()) return
                    const result = await post({ action: "status", token: submitted.token }, requestController.signal)
                    if (!isCurrent()) return
                    if (result.status === "pending") {
                        delay = retryDelay(result.retryAfterSeconds)
                        continue
                    }
                    if (result.status === "ready") {
                        if (!isValidAffiliateUrl(platform, result.affiliateUrl)) throw new Error("Invalid affiliate destination")
                        setState({ status: "ready", affiliateUrl: result.affiliateUrl })
                    } else if (result.status === "unavailable" || result.status === "expired" || result.status === "disabled") {
                        setState({ status: result.status })
                    } else {
                        throw new Error("Invalid affiliate response")
                    }
                    return
                }
                if (isCurrent()) setState({ status: "timeout" })
                return
            }
            if (submitted.status === "ready") {
                if (!isValidAffiliateUrl(platform, submitted.affiliateUrl)) throw new Error("Invalid affiliate destination")
                setState({ status: "ready", affiliateUrl: submitted.affiliateUrl })
                return
            }
            if (submitted.status === "unavailable" || submitted.status === "expired" || submitted.status === "disabled") {
                setState({ status: submitted.status })
                return
            }
            throw new Error("Invalid affiliate response")
        } catch {
            if (!isCurrent()) return
            setState({ status: "error" })
        } finally {
            if (generation.current === current) controller.current = null
        }
    }, [])

    return { state, submitRequest, cancelRequest }
}
