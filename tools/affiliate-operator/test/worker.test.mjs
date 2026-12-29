import test from "node:test"
import assert from "node:assert/strict"
import { runAutomaticWorkerOnce } from "../worker.mjs"

const settings = {
    apiOrigin: "http://localhost:3000",
    automaticPlatforms: ["shopee"],
}
const sourceUrl = "https://shopee.com.br/product/1/2"
const affiliateUrl = "https://s.shopee.com.br/owner-issued"

test("claims one exact item, obtains a fresh source-bound result, and completes the same lease", async () => {
    const calls = []
    const result = await runAutomaticWorkerOnce({
        settings,
        platform: "shopee",
        dataDir: "/fake/operator",
        claim: async options => {
            calls.push(["claim", options.platform])
            return { status: "claimed", id: "request-7", url: sourceUrl }
        },
        generate: async options => {
            calls.push(["generate", options.sourceUrl, options.approved])
            return { platform: "shopee", sourceUrl, affiliateUrl }
        },
        finish: async options => {
            calls.push(["finish", options.action, options.affiliateUrl])
            return { action: options.action, id: "request-7" }
        },
    })
    assert.deepEqual(calls, [
        ["claim", "shopee"],
        ["generate", sourceUrl, true],
        ["finish", "complete", affiliateUrl],
    ])
    assert.equal(result.action, "complete")
})

test("does not claim unless the platform was explicitly enabled", async () => {
    let claimCalled = false
    await assert.rejects(
        runAutomaticWorkerOnce({
            settings: { ...settings, automaticPlatforms: [] },
            platform: "shopee",
            dataDir: "/fake/operator",
            claim: async () => {
                claimCalled = true
                return { status: "empty" }
            },
            finish: async () => ({}),
        }),
        /not explicitly enabled/u
    )
    assert.equal(claimCalled, false)
})

test("releases a lease after generation failure and propagates the safe error", async () => {
    const actions = []
    await assert.rejects(
        runAutomaticWorkerOnce({
            settings,
            platform: "shopee",
            dataDir: "/fake/operator",
            claim: async () => ({
                status: "claimed",
                id: "request-8",
                url: sourceUrl,
            }),
            generate: async () => {
                throw new Error("Partner API unavailable")
            },
            finish: async options => {
                actions.push(options.action)
                return { action: options.action }
            },
        }),
        /Partner API unavailable/u
    )
    assert.deepEqual(actions, ["release"])
})

test("rejects an adapter result associated with a different claimed source", async () => {
    const actions = []
    await assert.rejects(
        runAutomaticWorkerOnce({
            settings,
            platform: "shopee",
            dataDir: "/fake/operator",
            claim: async () => ({
                status: "claimed",
                id: "request-9",
                url: sourceUrl,
            }),
            generate: async () => ({
                platform: "shopee",
                sourceUrl: "https://shopee.com.br/product/other/2",
                affiliateUrl,
            }),
            finish: async options => {
                actions.push(options.action)
                return { action: options.action }
            },
        }),
        /does not match/u
    )
    assert.deepEqual(actions, ["release"])
})
