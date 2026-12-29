import test from "node:test"
import assert from "node:assert/strict"
import {
    createLicensedPartnerAdapter,
    automaticPartnerPlatforms,
    generatePartnerLink,
} from "../partner-adapter.mjs"

const jsonResponse = (body, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    })

test("exposes only documented licensed partner adapters", () => {
    assert.deepEqual(automaticPartnerPlatforms(), ["aliexpress", "shopee"])
})

test("reusable licensed adapter binds injected Mercado Livre transport to exact origin and source", async () => {
    const calls = []
    const adapter = createLicensedPartnerAdapter({
        platform: "mercado-livre",
        origin: "https://partner.example.test",
        transport: async request => {
            calls.push(request)
            return {
                origin: request.origin,
                platform: request.platform,
                sourceUrl: request.sourceUrl,
                affiliateUrl: "https://mercadolivre.com.br/sec/OWNER-ISSUED",
            }
        },
    })
    const sourceUrl = "https://www.mercadolivre.com.br/item/MLB123"
    const result = await adapter({ sourceUrl, approved: true })
    assert.deepEqual(calls, [
        {
            origin: "https://partner.example.test",
            platform: "mercado-livre",
            sourceUrl,
        },
    ])
    assert.equal(result.sourceUrl, sourceUrl)
    assert.equal(result.platform, "mercado-livre")
})

test("future licensed adapter rejects unsafe origin, unapproved use, and mismatched results", async () => {
    assert.throws(
        () =>
            createLicensedPartnerAdapter({
                platform: "mercado-livre",
                origin: "http://partner.example.test",
                transport: async () => ({}),
            }),
        /HTTPS origin/u
    )
    const adapter = createLicensedPartnerAdapter({
        platform: "mercado-livre",
        origin: "https://partner.example.test",
        transport: async request => ({
            origin: request.origin,
            platform: request.platform,
            sourceUrl: "https://www.mercadolivre.com.br/item/OTHER",
            affiliateUrl: "https://mercadolivre.com.br/sec/OWNER-ISSUED",
        }),
    })
    await assert.rejects(
        adapter({
            sourceUrl: "https://www.mercadolivre.com.br/item/MLB123",
            approved: false,
        }),
        /approved exact source/u
    )
    await assert.rejects(
        adapter({
            sourceUrl: "https://www.mercadolivre.com.br/item/MLB123",
            approved: true,
        }),
        /did not match/u
    )
})

test("requires explicit approval and a valid exact source before transport", async () => {
    let calls = 0
    const fetchImpl = async () => {
        calls += 1
        return jsonResponse({})
    }
    await assert.rejects(
        generatePartnerLink({
            apiOrigin: "http://localhost:3000",
            platform: "shopee",
            sourceUrl: "https://shopee.com.br/product/1/2",
            fetchImpl,
        }),
        /not enabled/u
    )
    await assert.rejects(
        generatePartnerLink({
            apiOrigin: "http://localhost:3000",
            platform: "shopee",
            sourceUrl: "https://evil.example/item",
            approved: true,
            fetchImpl,
        }),
        /not enabled/u
    )
    await assert.rejects(
        generatePartnerLink({
            apiOrigin: "https://gabrieltoth.com.evil.test",
            platform: "shopee",
            sourceUrl: "https://shopee.com.br/product/1/2",
            approved: true,
            fetchImpl,
        }),
        /not enabled/u
    )
    assert.equal(calls, 0)
})

test("calls the documented Shopee route with the exact claimed source and no credentials", async () => {
    const sourceUrl = "https://shopee.com.br/product/1/2"
    let observed
    const result = await generatePartnerLink({
        apiOrigin: "http://localhost:3000",
        platform: "shopee",
        sourceUrl,
        approved: true,
        fetchImpl: async (url, options) => {
            observed = { url, options }
            return jsonResponse({
                success: true,
                available: true,
                shortLink: "https://s.shopee.com.br/owner-issued",
            })
        },
    })
    assert.equal(
        observed.url,
        "http://localhost:3000/api/affiliates/shopee/short-link"
    )
    assert.equal(observed.options.method, "POST")
    assert.equal(observed.options.redirect, "error")
    assert.equal(observed.options.cache, "no-store")
    assert.equal(observed.options.credentials, "omit")
    assert.deepEqual(JSON.parse(observed.options.body), {
        originUrl: sourceUrl,
    })
    assert.deepEqual(result, {
        platform: "shopee",
        sourceUrl,
        affiliateUrl: "https://s.shopee.com.br/owner-issued",
    })
})

test("calls the documented AliExpress route and binds its response to the exact claim source", async () => {
    const sourceUrl = "https://www.aliexpress.com/item/1005001234567890.html"
    let observed
    const result = await generatePartnerLink({
        apiOrigin: "https://www.gabrieltoth.com",
        platform: "aliexpress",
        sourceUrl,
        approved: true,
        fetchImpl: async (url, options) => {
            observed = { url, options }
            return jsonResponse({
                success: true,
                affiliateUrl: "https://s.click.aliexpress.com/e/owner-issued",
            })
        },
    })
    assert.equal(
        observed.url,
        "https://www.gabrieltoth.com/api/affiliates/aliexpress"
    )
    assert.deepEqual(JSON.parse(observed.options.body), { url: sourceUrl })
    assert.equal(result.sourceUrl, sourceUrl)
    assert.equal(
        result.affiliateUrl,
        "https://s.click.aliexpress.com/e/owner-issued"
    )
})

test("rejects stale, unavailable, cross-platform and malformed partner results", async () => {
    const cases = [
        { success: false, available: false, error: "UNAVAILABLE" },
        {
            success: true,
            available: true,
            shortLink: "https://go.hotmart.com/OTHER",
        },
        {
            success: true,
            available: true,
            shortLink: "https://s.shopee.com.br/old",
            sourceUrl: "https://shopee.com.br/other",
        },
    ]
    for (const body of cases) {
        await assert.rejects(
            generatePartnerLink({
                apiOrigin: "http://localhost:3000",
                platform: "shopee",
                sourceUrl: "https://shopee.com.br/product/1/2",
                approved: true,
                fetchImpl: async () => jsonResponse(body),
            }),
            /valid link/u
        )
    }
    await assert.rejects(
        generatePartnerLink({
            apiOrigin: "http://localhost:3000",
            platform: "shopee",
            sourceUrl: "https://shopee.com.br/product/1/2",
            approved: true,
            fetchImpl: async () => jsonResponse({ success: true }, 502),
        }),
        /HTTP 502/u
    )
    await assert.rejects(
        generatePartnerLink({
            apiOrigin: "http://localhost:3000",
            platform: "shopee",
            sourceUrl: "https://shopee.com.br/product/1/2",
            approved: true,
            fetchImpl: async () =>
                new Response("no", {
                    headers: { "content-type": "text/plain" },
                }),
        }),
        /non-JSON/u
    )
})
