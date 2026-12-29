import test from "node:test"
import assert from "node:assert/strict"
import { notifyLocal, runFormWorkerOnce } from "../form-worker.mjs"

const sourceUrl = "https://www.mercadolivre.com.br/MLB123"
const affiliateUrl = "https://mercadolivre.com.br/sec/OWNER-ISSUED"
const settings = { apiOrigin: "http://localhost:3000" }

test("completes the same lease only after fresh exact-source form output", async () => {
    const calls = []
    const result = await runFormWorkerOnce({
        settings,
        platform: "mercado-livre",
        dataDir: "/fake/operator",
        claim: async () => {
            calls.push("claim")
            return { status: "claimed", id: "claim-1", url: sourceUrl }
        },
        loadConfig: async () => ({}),
        runForm: async options => {
            calls.push(["form", options.sourceUrl])
            return { platform: "mercado-livre", sourceUrl, affiliateUrl }
        },
        finish: async options => {
            calls.push(["finish", options.action, options.affiliateUrl])
            return { action: options.action, id: "claim-1" }
        },
    })
    assert.deepEqual(calls, [
        "claim",
        ["form", sourceUrl],
        ["finish", "complete", affiliateUrl],
    ])
    assert.equal(result.action, "complete")
})

test("holds requests needing enrollment or producer approval without completing", async () => {
    const actions = []
    const result = await runFormWorkerOnce({
        settings,
        platform: "mercado-livre",
        dataDir: "/fake/operator",
        claim: async () => ({
            status: "claimed",
            id: "claim-2",
            url: sourceUrl,
        }),
        loadConfig: async () => ({}),
        runForm: async () => ({
            held: true,
            reason: "Manual producer approval required",
        }),
        hold: async options => actions.push([options.platform, options.reason]),
        finish: async options => actions.push(options.action),
    })
    assert.equal(result.status, "held")
    assert.deepEqual(actions, [
        ["mercado-livre", "Manual producer approval required"],
    ])
})

test("releases the same claim after form errors and leaves it for reconciliation if release fails", async () => {
    let releaseAttempted = false
    await assert.rejects(
        runFormWorkerOnce({
            settings,
            platform: "mercado-livre",
            dataDir: "/fake/operator",
            claim: async () => ({
                status: "claimed",
                id: "claim-3",
                url: sourceUrl,
            }),
            loadConfig: async () => ({}),
            runForm: async () => {
                throw new Error("unsafe host rejected")
            },
            finish: async options => {
                releaseAttempted = options.action === "release"
                throw new Error("queue unavailable")
            },
        }),
        /unsafe host rejected/u
    )
    assert.equal(releaseAttempted, true)
})

test("leaves the lease for explicit reconciliation if completion response fails", async () => {
    const actions = []
    await assert.rejects(
        runFormWorkerOnce({
            settings,
            platform: "mercado-livre",
            dataDir: "/fake/operator",
            claim: async () => ({
                status: "claimed",
                id: "claim-6",
                url: sourceUrl,
            }),
            loadConfig: async () => ({}),
            runForm: async () => ({
                platform: "mercado-livre",
                sourceUrl,
                affiliateUrl,
            }),
            finish: async options => {
                actions.push(options.action)
                throw new Error("completion response was lost")
            },
        }),
        /completion response was lost/u
    )
    assert.deepEqual(actions, ["complete"])
})

test("does not continue a held request before explicit review", async () => {
    let browserStarted = false
    await assert.rejects(
        runFormWorkerOnce({
            settings,
            platform: "mercado-livre",
            dataDir: "/fake/operator",
            readClaim: async () => ({
                id: "claim-4",
                url: sourceUrl,
                heldReason: "Approval required",
                reviewedAt: null,
            }),
            browser: async () => {
                browserStarted = true
            },
        }),
        /on hold/u
    )
    assert.equal(browserStarted, false)
})

test("sends optional pending-request notifications only to the local writer", () => {
    let output = ""
    notifyLocal("Pending request claim-5", {
        write: text => (output += text),
        beep: true,
    })
    assert.equal(output, "Pending request claim-5\n\u0007")
})
