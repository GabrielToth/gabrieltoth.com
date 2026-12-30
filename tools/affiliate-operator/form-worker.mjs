import {
    claimRequest,
    finishClaim,
    holdLocalClaim,
    readLocalClaim,
} from "./client.mjs"
import {
    consumeFormAuthorization,
    loadFormAuthorization,
    loadFormConfig,
    runControlledFormOnce,
} from "./form-adapter.mjs"

export function notifyLocal(
    message,
    { write = process.stdout.write, beep = false } = {}
) {
    write(`${message}\n${beep ? "\u0007" : ""}`)
}

const DEFAULT_FORM_WAIT_INTERVAL_MS = 30_000
const DEFAULT_FORM_WAIT_MAX_MS = 5 * 60_000
const MAX_FORM_WAIT_MS = 60 * 60_000

const abortError = () => {
    const error = new Error("Form wait was cancelled")
    error.name = "AbortError"
    return error
}

function delay(milliseconds, signal) {
    if (signal?.aborted) return Promise.reject(abortError())
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort)
            resolve()
        }, milliseconds)
        const onAbort = () => {
            clearTimeout(timer)
            signal.removeEventListener("abort", onAbort)
            reject(abortError())
        }
        signal?.addEventListener("abort", onAbort, { once: true })
    })
}

/** Poll at a bounded cadence until one request is handled, cancelled, or timed out. */
export async function waitForFormRequest({
    processOnce,
    intervalMs = DEFAULT_FORM_WAIT_INTERVAL_MS,
    maxWaitMs = DEFAULT_FORM_WAIT_MAX_MS,
    now = Date.now,
    sleep = delay,
    signal,
}) {
    if (typeof processOnce !== "function")
        throw new Error("Form wait requires a one-request processor")
    if (
        !Number.isInteger(intervalMs) ||
        intervalMs < DEFAULT_FORM_WAIT_INTERVAL_MS
    ) {
        throw new Error("Form wait interval must be at least 30 seconds")
    }
    if (
        !Number.isInteger(maxWaitMs) ||
        maxWaitMs < 1 ||
        maxWaitMs > MAX_FORM_WAIT_MS
    ) {
        throw new Error("Form wait maximum must be between 1 second and 1 hour")
    }

    const deadline = now() + maxWaitMs
    let attempted = false
    while (true) {
        if (signal?.aborted) return { status: "cancelled" }
        if (attempted && now() >= deadline) return { status: "timeout" }
        attempted = true
        let result
        try {
            result = await processOnce({ signal })
        } catch (error) {
            if (error?.name === "AbortError" || signal?.aborted)
                return { status: "cancelled" }
            throw error
        }
        if (result.status !== "empty") return result

        const remaining = deadline - now()
        if (remaining <= 0) return { status: "timeout" }
        try {
            await sleep(Math.min(intervalMs, remaining), signal)
        } catch (error) {
            if (error?.name === "AbortError" || signal?.aborted)
                return { status: "cancelled" }
            throw error
        }
    }
}

/** Refuse to resume any saved lease implicitly from a waiting command. */
export async function assertNoSavedFormClaim({ platform, dataDir, readClaim }) {
    try {
        await readClaim({ platform, dataDir })
    } catch (error) {
        if (String(error?.message).includes("No local claim exists")) return
        throw error
    }
    throw new Error(
        "A local claim already exists; use form once, form review, or form release to reconcile it explicitly"
    )
}

/** Process at most one existing claim using the operator's configured form. */
export async function runFormWorkerOnce({
    settings,
    platform,
    dataDir,
    env,
    fetchImpl = fetch,
    claim = claimRequest,
    finish = finishClaim,
    readClaim = readLocalClaim,
    hold = holdLocalClaim,
    onClaimed = () => {},
    loadConfig = loadFormConfig,
    loadAuthorization = loadFormAuthorization,
    consumeAuthorization = consumeFormAuthorization,
    runForm = runControlledFormOnce,
    browser,
    confirm,
    waitForOperator,
    signal,
}) {
    let current
    try {
        current = await readClaim({ platform, dataDir })
        if (current.heldReason && !current.reviewedAt) {
            throw new Error(
                "This request is on hold; use form review after owner or producer approval is resolved"
            )
        }
    } catch (error) {
        if (!String(error?.message).includes("No local claim exists"))
            throw error
        const result = await claim({
            ...settings,
            platform,
            dataDir,
            env,
            fetchImpl,
        })
        if (result.status === "empty") return result
        current = { ...result, heldReason: null, reviewedAt: null }
        onClaimed(current)
    }

    let generated
    try {
        if (signal?.aborted) throw abortError()
        const config = await loadConfig(dataDir, platform)
        const authorization = await loadAuthorization(dataDir, platform)
        const controlledBrowser =
            typeof browser === "function" ? await browser() : browser
        if (signal?.aborted) throw abortError()
        generated = await runForm({
            platform,
            sourceUrl: current.url,
            config,
            browser: controlledBrowser,
            confirm,
            waitForOperator,
            authorization,
            signal,
            consumeAuthorization: value =>
                consumeAuthorization(dataDir, platform, value),
        })
        if (signal?.aborted) throw abortError()
        if (generated.held) {
            await hold({
                platform,
                dataDir,
                reason:
                    generated.reason || "Manual eligibility review required",
            })
            return { status: "held", id: current.id, reason: generated.reason }
        }
        if (
            generated.platform !== platform ||
            generated.sourceUrl !== current.url ||
            typeof generated.affiliateUrl !== "string"
        ) {
            throw new Error(
                "Form adapter result does not match the exact claimed source"
            )
        }
    } catch (error) {
        try {
            await finish({
                ...settings,
                platform,
                action: "release",
                dataDir,
                env,
                fetchImpl,
            })
        } catch {
            // Keep the local lease file available for explicit reconciliation.
        }
        throw error
    }
    return finish({
        ...settings,
        platform,
        action: "complete",
        affiliateUrl: generated.affiliateUrl,
        dataDir,
        env,
        fetchImpl,
    })
}
