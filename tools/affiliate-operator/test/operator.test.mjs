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
            "https://s.click.aliexpress.com/e/owner-issued"
        ),
        "https://s.click.aliexpress.com/e/owner-issued"
    )
    assert.equal(
        validateAffiliateUrl("shopee", "https://shopee.com.br.evil.test/a"),
        null
    )
})

test("accepts documented owner-issued destinations for each marketplace", () => {
    const issued = [
        ["mercado-livre", "https://mercadolivre.com/sec/owner-issued"],
        [
            "mercado-livre",
            "https://produto.mercadolivre.com.br/MLB-1234567890-product-_JM?matt_tool=12345678",
        ],
        ["hotmart", "https://go.hotmart.com/OWNER123?ap=offer-1"],
        ["aliexpress", "https://s.click.aliexpress.com/e/owner-issued"],
        ["aliexpress", "https://a.aliexpress.com/owner-issued"],
        ["shopee", "https://s.shopee.com.br/owner-issued"],
        ["shopee", "https://shopee.com.br/universal-link?af=owner-issued"],
    ]

    for (const [platform, destination] of issued) {
        assert.equal(
            validateAffiliateUrl(platform, destination),
            destination,
            `${platform}: ${destination}`
        )
    }
})

test("rejects ordinary product and listing URLs as affiliate destinations", () => {
    const ordinary = [
        ["mercado-livre", source],
        [
            "mercado-livre",
            "https://www.mercadolivre.com.br/categorias/celulares",
        ],
        [
            "mercado-livre",
            "https://www.mercadolivre.com.br/MLB-1234567890-product-_JM",
        ],
        ["hotmart", "https://hotmart.com/pt-br/products/example-course"],
        ["hotmart", "https://go.hotmart.com/pt-br/products/example-course"],
        ["aliexpress", "https://aliexpress.com/item/1005001234567890.html"],
        ["aliexpress", "https://s.click.aliexpress.com/ordinary-listing"],
        ["shopee", "https://shopee.com.br/product/123/456"],
        ["shopee", "https://shopee.com.br/u/ordinary-listing"],
    ]

    for (const [platform, destination] of ordinary) {
        assert.equal(
            validateAffiliateUrl(platform, destination),
            null,
            `${platform}: ${destination}`
        )
    }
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

test("Hotmart client validation matches the queue API host and product rules", () => {
    assert.equal(
        validateSourceUrl("hotmart", "https://hotmart.com.br/products/course"),
        null
    )
    assert.equal(
        validateAffiliateUrl("hotmart", "https://hotmart.com.br/ISSUED"),
        null
    )
    assert.equal(
        validatePair(
            "hotmart",
            "https://hotmart.com/pt-br/products/example-course?off=offer-1",
            "https://go.hotmart.com/ISSUED?ap=offer-1"
        )?.platform,
        "hotmart"
    )
    for (const url of [
        "https://hotmart.com/products/not_valid",
        "https://app.hotmart.com/products/course",
        "https://hotmart.com/products/course?token=secret",
        "https://hotmart.com./products/course",
        "https://hotmart.com/products/course\u200e",
        "https://hotmart.com/products/course\ufeff",
    ])
        assert.equal(validateSourceUrl("hotmart", url), null, url)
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
    assert.equal(observed.url, "http://localhost:3000/api/affiliates/requests/")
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

test("serializes simultaneous local claims before either remote request can race", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-race-"))
    let started
    const requestStarted = new Promise(resolve => {
        started = resolve
    })
    let unblock
    const remoteGate = new Promise(resolve => {
        unblock = resolve
    })
    let calls = 0
    try {
        const first = claimRequest({
            apiOrigin: "http://localhost:3000",
            platform: "mercado-livre",
            dataDir: directory,
            env: tokenEnv,
            fetchImpl: async () => {
                calls += 1
                started()
                await remoteGate
                return jsonResponse({ status: "empty" })
            },
        })
        await requestStarted
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "mercado-livre",
                dataDir: directory,
                env: tokenEnv,
                fetchImpl: async () => {
                    calls += 1
                    return jsonResponse({ status: "empty" })
                },
            }),
            /prior claim attempt/u
        )
        assert.equal(calls, 1)
        unblock()
        assert.deepEqual(await first, { status: "empty" })
        const retry = await claimRequest({
            apiOrigin: "http://localhost:3000",
            platform: "mercado-livre",
            dataDir: directory,
            env: tokenEnv,
            fetchImpl: async () => jsonResponse({ status: "empty" }),
        })
        assert.deepEqual(retry, { status: "empty" })
    } finally {
        unblock?.()
        await rm(directory, { recursive: true, force: true })
    }
})

test("serializes stale-lock recovery without replacing a fresh concurrent lock", async () => {
    const directory = await mkdtemp(
        join(tmpdir(), "affiliate-operator-recovery-race-")
    )
    const claimsDirectory = join(directory, "claims")
    await mkdir(claimsDirectory, { recursive: true, mode: 0o700 })
    await writeFile(
        join(claimsDirectory, "hotmart.json.lock"),
        JSON.stringify({
            startedAt: Date.now() - 60 * 60 * 1000 - 1,
            processId: process.pid,
            nonce: "expired-fixture-lock",
            state: "uncertain",
        }),
        { mode: 0o600 }
    )
    let started
    const requestStarted = new Promise(resolve => {
        started = resolve
    })
    let unblock
    const remoteGate = new Promise(resolve => {
        unblock = resolve
    })
    let calls = 0
    const now = () => Date.now() + 60 * 60 * 1000 + 2
    try {
        const first = claimRequest({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            dataDir: directory,
            env: tokenEnv,
            now,
            fetchImpl: async () => {
                calls += 1
                started()
                await remoteGate
                return jsonResponse({ status: "empty" })
            },
        })
        await requestStarted
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "hotmart",
                dataDir: directory,
                env: tokenEnv,
                now,
                fetchImpl: async () => {
                    calls += 1
                    return jsonResponse({ status: "empty" })
                },
            }),
            /prior claim attempt/u
        )
        assert.equal(calls, 1)
        unblock()
        assert.deepEqual(await first, { status: "empty" })
    } finally {
        unblock?.()
        await rm(directory, { recursive: true, force: true })
    }
})

test("holds the local retry guard after an ambiguous claim response", async () => {
    const directory = await mkdtemp(
        join(tmpdir(), "affiliate-operator-ambiguous-")
    )
    try {
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "hotmart",
                dataDir: directory,
                env: tokenEnv,
                fetchImpl: async () => {
                    throw new Error("connection reset")
                },
            }),
            /request failed/u
        )
        let calls = 0
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "hotmart",
                dataDir: directory,
                env: tokenEnv,
                fetchImpl: async () => {
                    calls += 1
                    return jsonResponse({ status: "empty" })
                },
            }),
            /bounded to one hour/u
        )
        assert.equal(calls, 0)
        const recovered = await claimRequest({
            apiOrigin: "http://localhost:3000",
            platform: "hotmart",
            dataDir: directory,
            env: tokenEnv,
            now: () => Date.now() + 60 * 60 * 1000 + 1,
            fetchImpl: async () => jsonResponse({ status: "empty" }),
        })
        assert.deepEqual(recovered, { status: "empty" })
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test("attempts exact lease release when private persistence fails after remote claim", async () => {
    const directory = await mkdtemp(
        join(tmpdir(), "affiliate-operator-persist-")
    )
    const calls = []
    try {
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "hotmart",
                dataDir: directory,
                env: tokenEnv,
                fetchImpl: async (_url, options) => {
                    const body = JSON.parse(options.body)
                    calls.push(body)
                    if (body.action === "claim") {
                        await mkdir(join(directory, "claims", "hotmart.json"))
                        return jsonResponse({
                            status: "claimed",
                            id: "remote-claim",
                            leaseToken: "fictitious-lease-token-123456",
                            url: "https://hotmart.com/products/example-course",
                            platform: "hotmart",
                        })
                    }
                    return jsonResponse({ status: "pending" })
                },
            }),
            /released because local persistence failed/u
        )
        assert.deepEqual(
            calls.map(call => call.action),
            ["claim", "release"]
        )
        assert.equal(calls[1].id, "remote-claim")
        assert.equal(calls[1].leaseToken, "fictitious-lease-token-123456")
        await assert.rejects(
            readFile(join(directory, "claims", "hotmart.json.lock")),
            { code: "ENOENT" }
        )
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

test("reports temporary 503 and leaves a conservative claim retry guard", async () => {
    const directory = await mkdtemp(join(tmpdir(), "affiliate-operator-503-"))
    try {
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "hotmart",
                dataDir: directory,
                env: tokenEnv,
                fetchImpl: async () =>
                    jsonResponse({ status: "unavailable" }, 503),
            }),
            /temporarily unavailable \(HTTP 503\).*no automatic retry/u
        )
        await assert.rejects(
            claimRequest({
                apiOrigin: "http://localhost:3000",
                platform: "hotmart",
                dataDir: directory,
                env: tokenEnv,
                fetchImpl: async () => jsonResponse({ status: "empty" }),
            }),
            /bounded to one hour/u
        )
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
