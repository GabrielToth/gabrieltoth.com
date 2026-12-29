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
        const config = await loadConfig(dataDir, platform)
        const authorization = await loadAuthorization(dataDir, platform)
        const controlledBrowser =
            typeof browser === "function" ? await browser() : browser
        generated = await runForm({
            platform,
            sourceUrl: current.url,
            config,
            browser: controlledBrowser,
            confirm,
            waitForOperator,
            authorization,
            consumeAuthorization: value =>
                consumeAuthorization(dataDir, platform, value),
        })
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
