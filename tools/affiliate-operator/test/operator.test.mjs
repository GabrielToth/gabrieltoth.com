import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { request as httpRequest } from "node:http"
import { createOperatorBridge } from "../bridge.mjs"
import {
    claimRequest,
    finishClaim,
    importCatalogFile,
    loadSettings,
    loadCatalog,
    parseCatalog,
    postOperatorRequest,
    registerPair,
    revokePair,
    saveSettings,
    validateApiOrigin,
} from "../client.mjs"
import {
    validateAffiliateUrl,
    validatePair,
    validateSourceUrl,
} from "../platforms.mjs"

const tokenEnv = {
    AFFILIATE_OPERATOR_TOKEN_MERCADO_LIVRE:
        "fictitious-operator-token-mercado-livre-12345",
    AFFILIATE_OPERATOR_TOKEN_HOTMART:
        "fictitious-operator-token-hotmart-123456",
    AFFILIATE_OPERATOR_TOKEN_ALIEXPRESS:
        "fictitious-operator-token-aliexpress-123456",
    AFFILIATE_OPERATOR_TOKEN_SHOPEE: "fictitious-operator-token-shopee-123456",
}

const jsonResponse = (
    value,
    status = 200,
    headers = { "content-type": "application/json" }
) => new Response(JSON.stringify(value), { status, headers })
const source = "https://produto.mercadolivre.com.br/MLB-1234567890-example"
const affiliate = "https://mercadolivre.com.br/sec/owner-issued-example"

test("validates exact trusted API origins", () => {
    assert.equal(
        validateApiOrigin("http://localhost:3000"),
        "http://localhost:3000"
    )
    assert.equal(
        validateApiOrigin("https://www.gabrieltoth.com"),
        "https://www.gabrieltoth.com"
    )
    for (const origin of [
        "https://gabrieltoth.com.evil.test",
        "https://www.gabrieltoth.com:444",
        "http://127.0.0.1:3000/path",
        "https://user@www.gabrieltoth.com",
        "http://example.com:3000",
    ])
        assert.equal(validateApiOrigin(origin), null, origin)
})

test("automatic partner generation settings are explicit and restricted", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-"))
    try {
        await saveSettings(directory, {
            apiOrigin: "http://localhost:3000",
            automaticPlatforms: ["shopee"],
        })
        assert.deepEqual(await loadSettings(directory, {}), {
            apiOrigin: "http://localhost:3000",
            automaticPlatforms: ["shopee"],
        })
        assert.deepEqual(
            await loadSettings(directory, {
                AFFILIATE_OPERATOR_API_ORIGIN: "https://www.gabrieltoth.com",
            }),
            {
                apiOrigin: "https://www.gabrieltoth.com",
                automaticPlatforms: ["shopee"],
            }
        )
        await assert.rejects(
            saveSettings(directory, {
                apiOrigin: "http://localhost:3000",
                automaticPlatforms: ["hotmart"],
            }),
            /supported automatic partner platforms/u
        )
        await writeFile(
            join(directory, "settings.json"),
            JSON.stringify({
                apiOrigin: "http://localhost:3000",
                automaticPlatforms: ["shopee", "shopee"],
            })
        )
        await assert.rejects(loadSettings(directory, {}), /automaticPlatforms/u)
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test("accepts only HTTPS URLs on the selected marketplace", () => {
    assert.equal(validateSourceUrl("mercado-livre", source), source)
    assert.ok(validateAffiliateUrl("mercado-livre", affiliate))
    assert.equal(
        validateSourceUrl(
            "mercado-livre",
            "https://mercadolivre.com.br.evil.test/item"
        ),
        null
    )
    assert.equal(
        validateSourceUrl(
            "mercado-livre",
            "https://user@mercadolivre.com.br/item"
        ),
        null
    )
    assert.equal(
        validateSourceUrl(
            "mercado-livre",
            "https://mercadolivre.com.br:444/item"
        ),
        null
    )
    assert.equal(
        validateSourceUrl("mercado-livre", "http://mercadolivre.com.br/item"),
        null
    )
    assert.equal(
        validateSourceUrl(
            "mercado-livre",
            `https://mercadolivre.com.br/${"x".repeat(2050)}`
        ),
        null
    )
    assert.equal(
        validateSourceUrl(
            "hotmart",
            "https://hotmart.com/products/course#fragment"
        ),
        null
    )
    assert.equal(
        validateSourceUrl(
            "hotmart",
            "https://hotmart.com/products/course\u202e"
        ),
        null
    )
    assert.equal(
        validateSourceUrl("hotmart", "https://pay.hotmart.com/A12345678B"),
        "https://pay.hotmart.com/A12345678B"
    )
    assert.equal(
        validateAffiliateUrl(
            "aliexpress",
            "https://s.click.aliexpress.com/deep/link"
        ),
        "https://s.click.aliexpress.com/deep/link"
    )
    assert.equal(
        validateAffiliateUrl("shopee", "https://shopee.com.br.evil.test/a"),
        null
    )
})

test("requires an exact same-platform source and issued result pair", () => {
    assert.deepEqual(validatePair("mercado-livre", source, affiliate), {
        platform: "mercado-livre",
        sourceUrl: source,
        affiliateUrl: affiliate,
    })
    assert.equal(
        validatePair("mercado-livre", source, "https://go.hotmart.com/ISSUED"),
        null
    )
    assert.equal(
        validatePair(
            "hotmart",
            "https://hotmart.com/products/course",
            "https://hotmart.com.evil.test/ISSUED"
        ),
        null
    )
})

test("requires platform token from environment and never sends it to another origin", async () => {
    let observed
    await postOperatorRequest({
        apiOrigin: "http://localhost:3000",
        platform: "hotmart",
        body: { action: "claim", platform: "hotmart" },
        env: tokenEnv,
        fetchImpl: async (url, options) => {
            observed = { url, options }
            return jsonResponse({ status: "empty" })
        },
    })
    assert.equal(observed.url, "http://localhost:3000/api/affiliates/requests")
    assert.equal(observed.options.redirect, "error")
    assert.equal(
        observed.options.headers.Authorization,
        `Bearer ${tokenEnv.AFFILIATE_OPERATOR_TOKEN_HOTMART}`
    )
    assert.equal(
        observed.options.headers.Authorization.includes("ALIEXPRESS"),
        false
    )
    await assert.rejects(
        postOperatorRequest({
            apiOrigin: "http://evil.test",
            platform: "hotmart",
            body: {},
            env: tokenEnv,
            fetchImpl: async () => jsonResponse({}),
        }),
        /Invalid operator API configuration/u
    )
    await assert.rejects(
        postOperatorRequest({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            body: {},
            env: {},
            fetchImpl: async () => jsonResponse({}),
        }),
        /AFFILIATE_OPERATOR_TOKEN_HOTMART/u
    )
})

test("rejects API errors, redirects, oversized and non-JSON responses without exposing token", async () => {
    await assert.rejects(
        postOperatorRequest({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            body: {},
            env: tokenEnv,
            fetchImpl: async () => jsonResponse({ error: "internal" }, 500),
        }),
        /HTTP 500/u
    )
    await assert.rejects(
        postOperatorRequest({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            body: {},
            env: tokenEnv,
            fetchImpl: async () =>
                new Response("not json", {
                    headers: { "content-type": "text/html" },
                }),
        }),
        /non-JSON/u
    )
    await assert.rejects(
        postOperatorRequest({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            body: {},
            env: tokenEnv,
            fetchImpl: async () =>
                new Response("x".repeat(32 * 1024 + 1), {
                    headers: { "content-type": "application/json" },
                }),
        }),
        /size limit/u
    )
})

test("claims are validated, saved with owner-only permissions, then completed with the same lease", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-"))
    const requests = []
    try {
        const claim = await claimRequest({
            apiOrigin: "http://localhost:3000",
            platform: "mercado-livre",
            dataDir: directory,
            env: tokenEnv,
            now: () => 1000,
            fetchImpl: async (_url, options) => {
                requests.push(JSON.parse(options.body))
                return jsonResponse({
                    status: "claimed",
                    id: "request-1",
                    leaseToken: "fictitious-lease-token-123456",
                    url: source,
                    platform: "mercado-livre",
                })
            },
        })
        assert.equal(claim.status, "claimed")
        assert.equal(claim.id, "request-1")
        const storedPath = join(directory, "claims", "mercado-livre.json")
        assert.equal((await stat(storedPath)).mode & 0o077, 0)
        assert.equal(
            (await readFile(storedPath, "utf8")).includes(
                "fictitious-lease-token-123456"
            ),
            true
        )
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "mercado-livre",
                dataDir: directory,
                env: tokenEnv,
                now: () => 1000,
                fetchImpl: async () => jsonResponse({ status: "empty" }),
            }),
            /claim is still active/u
        )

        await assert.rejects(
            finishClaim({
                apiOrigin: "http://localhost:3000",
                platform: "mercado-livre",
                action: "complete",
                dataDir: directory,
                affiliateUrl: "https://go.hotmart.com/WRONG",
                env: tokenEnv,
                now: () => 1000,
                fetchImpl: async () => jsonResponse({}),
            }),
            /invalid or does not belong/u
        )
        const done = await finishClaim({
            apiOrigin: "http://localhost:3000",
            platform: "mercado-livre",
            action: "complete",
            dataDir: directory,
            affiliateUrl: affiliate,
            env: tokenEnv,
            now: () => 1000,
            fetchImpl: async (_url, options) => {
                requests.push(JSON.parse(options.body))
                return jsonResponse({ status: "completed" })
            },
        })
        assert.equal(done.id, "request-1")
        assert.deepEqual(requests.at(-1), {
            action: "complete",
            platform: "mercado-livre",
            id: "request-1",
            leaseToken: "fictitious-lease-token-123456",
            affiliateUrl: affiliate,
        })
        await assert.rejects(readFile(storedPath), { code: "ENOENT" })
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test("release and reject use only the saved claim identity and token", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-"))
    try {
        const path = join(directory, "claims", "hotmart.json")
        await mkdir(join(directory, "claims"), { recursive: true })
        await writeFile(
            path,
            JSON.stringify({
                platform: "hotmart",
                id: "job-2",
                leaseToken: "fictitious-lease-token-987654",
                url: "https://hotmart.com/products/course",
                claimedAt: Date.now(),
            }),
            { mode: 0o600 }
        )
        let payload
        await finishClaim({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            action: "release",
            dataDir: directory,
            env: tokenEnv,
            fetchImpl: async (_url, options) => {
                payload = JSON.parse(options.body)
                return jsonResponse({ status: "released" })
            },
        })
        assert.deepEqual(payload, {
            action: "release",
            platform: "hotmart",
            id: "job-2",
            leaseToken: "fictitious-lease-token-987654",
        })
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test("register and revoke validate exact product/source identity before request", async () => {
    const requests = []
    const fetchImpl = async (_url, options) => {
        requests.push(JSON.parse(options.body))
        return jsonResponse({ status: "ok" })
    }
    await registerPair({
        apiOrigin: "http://localhost:3000",
        platform: "hotmart",
        sourceUrl: "https://hotmart.com/products/course",
        affiliateUrl: "https://go.hotmart.com/ISSUED",
        env: tokenEnv,
        fetchImpl,
    })
    await revokePair({
        apiOrigin: "http://localhost:3000",
        platform: "hotmart",
        sourceUrl: "https://hotmart.com/products/course",
        env: tokenEnv,
        fetchImpl,
    })
    assert.deepEqual(requests[0], {
        action: "register",
        platform: "hotmart",
        url: "https://hotmart.com/products/course",
        affiliateUrl: "https://go.hotmart.com/ISSUED",
    })
    assert.deepEqual(requests[1], {
        action: "revoke",
        platform: "hotmart",
        url: "https://hotmart.com/products/course",
    })
    await assert.rejects(
        registerPair({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            sourceUrl: "https://hotmart.com/products/course",
            affiliateUrl: "https://s.click.aliexpress.com/issued",
            env: tokenEnv,
            fetchImpl,
        }),
        /invalid or cross-platform/u
    )
})

test("bulk catalog rejects malformed, unverified, duplicate, and cross-platform entries", () => {
    const entry = {
        platform: "hotmart",
        url: "https://hotmart.com/products/course",
        affiliateUrl: "https://go.hotmart.com/ISSUED",
        verified: true,
        offerId: "offer-1",
    }
    assert.equal(parseCatalog(JSON.stringify([entry])).length, 1)
    for (const value of [
        "{not-json",
        JSON.stringify({ ...entry, verified: false }),
        JSON.stringify({
            ...entry,
            affiliateUrl: "https://s.click.aliexpress.com/issued",
        }),
        JSON.stringify([{ ...entry, extra: "role" }]),
        JSON.stringify([entry, entry]),
        JSON.stringify(["x".repeat(2 * 1024 * 1024)]),
    ])
        assert.throws(() => parseCatalog(value))
})

test("catalog imports stay local and conflicting links fail atomically", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-"))
    const input = join(directory, "offers.json")
    try {
        await writeFile(
            input,
            JSON.stringify([
                {
                    platform: "hotmart",
                    url: "https://hotmart.com/products/course",
                    affiliateUrl: "https://go.hotmart.com/ISSUED",
                    verified: true,
                },
            ])
        )
        assert.equal(await importCatalogFile(directory, input), 1)
        assert.equal((await loadCatalog(directory)).length, 1)
        await writeFile(
            input,
            JSON.stringify([
                {
                    platform: "hotmart",
                    url: "https://hotmart.com/products/course",
                    affiliateUrl: "https://go.hotmart.com/DIFFERENT",
                    verified: true,
                },
            ])
        )
        await assert.rejects(importCatalogFile(directory, input), /conflicts/u)
        assert.equal(
            (await loadCatalog(directory))[0].affiliateUrl,
            "https://go.hotmart.com/ISSUED"
        )
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test("stale claims cannot complete", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-"))
    try {
        await mkdir(join(directory, "claims"), { recursive: true })
        await writeFile(
            join(directory, "claims", "shopee.json"),
            JSON.stringify({
                platform: "shopee",
                id: "old",
                leaseToken: "fictitious-lease-token-123456",
                url: "https://shopee.com.br/product/1/2",
                claimedAt: 1000,
            })
        )
        const now = () => 1000 + 30 * 60 * 1000 + 1
        await assert.rejects(
            finishClaim({
                apiOrigin: "http://localhost:3000",
                platform: "shopee",
                action: "complete",
                affiliateUrl: "https://s.shopee.com.br/issued",
                dataDir: directory,
                env: tokenEnv,
                now,
                fetchImpl: async () => jsonResponse({}),
            }),
            /stale/u
        )
        const released = await finishClaim({
            apiOrigin: "http://localhost:3000",
            platform: "shopee",
            action: "release",
            dataDir: directory,
            env: tokenEnv,
            now,
            fetchImpl: async () => jsonResponse({ status: "released" }),
        })
        assert.equal(released.action, "release")
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test("loopback bridge accepts only approved extension pairs and rejects attack variants", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-"))
    const extensionId = "a".repeat(32)
    const env = { ...tokenEnv, AFFILIATE_OPERATOR_EXTENSION_ID: extensionId }
    const apiCalls = []
    const errors = []
    let failUpstream = false
    const bridge = createOperatorBridge({
        env,
        dataDir: directory,
        port: 0,
        fetchImpl: async (url, options) => {
            apiCalls.push({ url, options, body: JSON.parse(options.body) })
            if (failUpstream)
                return jsonResponse(
                    {
                        error: "internal trace",
                        token: tokenEnv.AFFILIATE_OPERATOR_TOKEN_HOTMART,
                    },
                    500
                )
            return jsonResponse({ status: "registered" })
        },
        onError: message => errors.push(message),
    })
    try {
        await bridge.listen()
        const address = bridge.server.address()
        const endpoint = `http://127.0.0.1:${address.port}/affiliate-operator/submit`
        const origin = `chrome-extension://${extensionId}`
        const baseHeaders = {
            Origin: origin,
            "Content-Type": "application/json",
        }
        const approved = {
            platform: "hotmart",
            sourceUrl: "https://hotmart.com/pt-br/products/course?off=offer123",
            affiliateUrl: "https://go.hotmart.com/OWNER_ISSUED?ap=offer123",
            approved: true,
            termsReviewed: true,
        }

        const valid = await fetch(endpoint, {
            method: "POST",
            headers: baseHeaders,
            body: JSON.stringify(approved),
        })
        assert.equal(valid.status, 200)
        assert.deepEqual(await valid.json(), { ok: true, status: "registered" })
        assert.equal(apiCalls.length, 1)
        assert.deepEqual(apiCalls[0].body, {
            action: "register",
            platform: "hotmart",
            url: approved.sourceUrl,
            affiliateUrl: approved.affiliateUrl,
        })
        assert.equal(
            apiCalls[0].options.headers.Authorization,
            `Bearer ${tokenEnv.AFFILIATE_OPERATOR_TOKEN_HOTMART}`
        )

        failUpstream = true
        const upstreamFailure = await fetch(endpoint, {
            method: "POST",
            headers: baseHeaders,
            body: JSON.stringify(approved),
        })
        assert.equal(upstreamFailure.status, 502)
        const safeError = await upstreamFailure.text()
        assert.equal(
            safeError.includes(tokenEnv.AFFILIATE_OPERATOR_TOKEN_HOTMART),
            false
        )
        assert.equal(safeError.includes("internal trace"), false)
        failUpstream = false

        const wrongOrigin = await fetch(endpoint, {
            method: "POST",
            headers: {
                ...baseHeaders,
                Origin: "chrome-extension://b".repeat(32),
            },
            body: JSON.stringify(approved),
        })
        assert.equal(wrongOrigin.status, 403)
        const missingOrigin = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(approved),
        })
        assert.equal(missingOrigin.status, 403)
        const unapproved = await fetch(endpoint, {
            method: "POST",
            headers: baseHeaders,
            body: JSON.stringify({ ...approved, termsReviewed: false }),
        })
        assert.equal(unapproved.status, 400)
        for (const invalidBody of [
            { ...approved, platform: 1 },
            { ...approved, sourceUrl: null },
            { ...approved, affiliateUrl: [] },
            { ...approved, extra: "isAdmin" },
            { platform: "hotmart" },
            {},
        ]) {
            const response = await fetch(endpoint, {
                method: "POST",
                headers: baseHeaders,
                body: JSON.stringify(invalidBody),
            })
            assert.equal(response.status, 400)
        }
        for (const invalidBody of [
            "[]",
            "null",
            "\uFEFF{}",
            "{broken json",
            '{"platform":"hotmart","__proto__":{"admin":true}}',
        ]) {
            const response = await fetch(endpoint, {
                method: "POST",
                headers: baseHeaders,
                body: invalidBody,
            })
            assert.equal(response.status, 400)
        }
        const crossPlatform = await fetch(endpoint, {
            method: "POST",
            headers: baseHeaders,
            body: JSON.stringify({
                ...approved,
                affiliateUrl: "https://s.click.aliexpress.com/issued",
            }),
        })
        assert.equal(crossPlatform.status, 400)
        const wrongType = await fetch(endpoint, {
            method: "POST",
            headers: { Origin: origin, "Content-Type": "text/plain" },
            body: JSON.stringify(approved),
        })
        assert.equal(wrongType.status, 415)
        const duplicate = await fetch(endpoint, {
            method: "POST",
            headers: baseHeaders,
            body: `{"platform":"hotmart","platform":"mercado-livre","sourceUrl":"${approved.sourceUrl}","affiliateUrl":"${approved.affiliateUrl}","approved":true,"termsReviewed":true}`,
        })
        assert.equal(duplicate.status, 400)
        const oversized = await fetch(endpoint, {
            method: "POST",
            headers: baseHeaders,
            body: JSON.stringify({ ...approved, label: "x".repeat(9000) }),
        })
        assert.equal(oversized.status, 413)
        const wrongMethod = await fetch(endpoint, {
            method: "GET",
            headers: { Origin: origin },
        })
        assert.equal(wrongMethod.status, 405)
        const wrongHost = await new Promise((resolve, reject) => {
            const request = httpRequest(
                endpoint,
                {
                    method: "POST",
                    headers: {
                        Origin: origin,
                        "Content-Type": "application/json",
                        Host: "127.0.0.1:9",
                    },
                },
                response => {
                    response.resume()
                    response.on("end", () => resolve(response))
                }
            )
            request.on("error", reject)
            request.end(JSON.stringify(approved))
        })
        assert.equal(wrongHost.statusCode, 403)
        assert.equal(apiCalls.length, 2)
        assert.deepEqual(errors, [
            "The local bridge could not register the approved pair",
        ])
    } finally {
        await bridge.close()
        await rm(directory, { recursive: true, force: true })
    }
})
