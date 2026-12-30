import test from "node:test"
import assert from "node:assert/strict"
import {
    assertNoSavedFormClaim,
    notifyLocal,
    runFormWorkerOnce,
    waitForFormRequest,
} from "../form-worker.mjs"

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

test("wait polls no faster than 30 seconds and stops after one handled request", async () => {
    let currentTime = 0
    const calls = []
    const result = await waitForFormRequest({
        maxWaitMs: 120_000,
        now: () => currentTime,
        sleep: async milliseconds => {
            calls.push(["sleep", milliseconds])
            currentTime += milliseconds
        },
        processOnce: async () => {
            calls.push(["claim", currentTime])
            return calls.filter(call => call[0] === "claim").length === 3
                ? { status: "completed", id: "claim-wait-1" }
                : { status: "empty" }
        },
    })
    assert.deepEqual(calls, [
        ["claim", 0],
        ["sleep", 30_000],
        ["claim", 30_000],
        ["sleep", 30_000],
        ["claim", 60_000],
    ])
    assert.deepEqual(result, { status: "completed", id: "claim-wait-1" })
})

test("wait times out without polling past its deadline", async () => {
    let currentTime = 0
    let attempts = 0
    const result = await waitForFormRequest({
        maxWaitMs: 65_000,
        now: () => currentTime,
        sleep: async milliseconds => {
            currentTime += milliseconds
        },
        processOnce: async () => {
            attempts += 1
            return { status: "empty" }
        },
    })
    assert.equal(result.status, "timeout")
    assert.equal(attempts, 3)
    assert.equal(currentTime, 65_000)
})

test("wait cancellation stops during the interval without another queue check", async () => {
    const controller = new AbortController()
    let attempts = 0
    const result = await waitForFormRequest({
        signal: controller.signal,
        processOnce: async () => {
            attempts += 1
            return { status: "empty" }
        },
        sleep: async () => {
            controller.abort()
            const error = new Error("cancelled")
            error.name = "AbortError"
            throw error
        },
    })
    assert.equal(result.status, "cancelled")
    assert.equal(attempts, 1)
})

test("cancellation after a claim releases it and ends the one-request flow", async () => {
    const controller = new AbortController()
    const actions = []
    const result = await waitForFormRequest({
        signal: controller.signal,
        processOnce: () =>
            runFormWorkerOnce({
                settings,
                platform: "mercado-livre",
                dataDir: "/fake/operator",
                signal: controller.signal,
                claim: async () => ({
                    status: "claimed",
                    id: "claim-cancelled",
                    url: sourceUrl,
                }),
                loadConfig: async () => ({}),
                runForm: async () => {
                    controller.abort()
                    const error = new Error("cancelled")
                    error.name = "AbortError"
                    throw error
                },
                finish: async options => {
                    actions.push(options.action)
                    return { status: options.action }
                },
            }),
    })
    assert.deepEqual(result, { status: "cancelled" })
    assert.deepEqual(actions, ["release"])
})

test("wait stops immediately on held, failed, or ambiguous processing", async () => {
    let sleeps = 0
    const held = await waitForFormRequest({
        processOnce: async () => ({ status: "held", id: "claim-held" }),
        sleep: async () => {
            sleeps += 1
        },
    })
    assert.deepEqual(held, { status: "held", id: "claim-held" })
    await assert.rejects(
        waitForFormRequest({
            processOnce: async () => {
                throw new Error("claim outcome is ambiguous")
            },
            sleep: async () => {
                sleeps += 1
            },
        }),
        /ambiguous/u
    )
    assert.equal(sleeps, 0)
})

test("wait rejects unsafe intervals and unbounded maximums", async () => {
    await assert.rejects(
        waitForFormRequest({
            intervalMs: 29_999,
            processOnce: async () => ({ status: "empty" }),
        }),
        /at least 30 seconds/u
    )
    await assert.rejects(
        waitForFormRequest({
            maxWaitMs: 3_600_001,
            processOnce: async () => ({ status: "empty" }),
        }),
        /between 1 second and 1 hour/u
    )
})

test("wait refuses an existing lease and accepts only the missing-claim state", async () => {
    await assert.doesNotReject(
        assertNoSavedFormClaim({
            platform: "hotmart",
            dataDir: "/fake/operator",
            readClaim: async () => {
                throw new Error("No local claim exists for this platform")
            },
        })
    )
    await assert.rejects(
        assertNoSavedFormClaim({
            platform: "hotmart",
            dataDir: "/fake/operator",
            readClaim: async () => ({ id: "claim-existing" }),
        }),
        /already exists/u
    )
})

test("empty queue checks do not load or consume one-shot authorization", async () => {
    let authorizationRead = false
    const result = await runFormWorkerOnce({
        settings,
        platform: "hotmart",
        dataDir: "/fake/operator",
        claim: async () => ({ status: "empty" }),
        loadAuthorization: async () => {
            authorizationRead = true
            return { sourceUrl }
        },
    })
    assert.deepEqual(result, { status: "empty" })
    assert.equal(authorizationRead, false)
})
