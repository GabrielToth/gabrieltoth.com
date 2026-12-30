import test from "node:test"
import assert from "node:assert/strict"
import {
    isOfficialOperatorPage,
    validateAffiliateUrl,
    validatePair,
    validateSourceUrl,
} from "../validation.mjs"

test("accepts exact Mercado Livre and Hotmart source/result pairs", () => {
    const mercadoSource =
        "https://www.mercadolivre.com.br/MLB-1234567890-product"
    const hotmartSource =
        "https://hotmart.com/pt-br/products/example-course?off=offer123"
    assert.deepEqual(
        validatePair(
            "mercado-livre",
            mercadoSource,
            "https://mercadolivre.com.br/sec/owner-issued"
        ),
        {
            platform: "mercado-livre",
            sourceUrl: mercadoSource,
            affiliateUrl: "https://mercadolivre.com.br/sec/owner-issued",
        }
    )
    assert.deepEqual(
        validatePair(
            "hotmart",
            hotmartSource,
            "https://go.hotmart.com/OWNERISSUED?ap=abc"
        ),
        {
            platform: "hotmart",
            sourceUrl: hotmartSource,
            affiliateUrl: "https://go.hotmart.com/OWNERISSUED?ap=abc",
        }
    )
})

test("rejects unsafe, malformed, control-character and oversized URLs", () => {
    for (const value of [
        "http://www.mercadolivre.com.br/p/123",
        "https://user@www.mercadolivre.com.br/p/123",
        "https://www.mercadolivre.com.br:444/p/123",
        "https://www.mercadolivre.com.br/p/123#fragment",
        "https://www.mercadolivre.com.br.evil.example/p/123",
        `https://www.mercadolivre.com.br/${"x".repeat(2049)}`,
        "https://www.mercadolivre.com.br/p/abc\u0000",
        "https://www.mercadolivre.com.br/p/abc\nhttps://evil.example",
        "not a URL",
    ])
        assert.equal(validateSourceUrl(value), null, value)
})

test("rejects cross-platform and untrusted affiliate destinations", () => {
    assert.equal(
        validatePair(
            "mercado-livre",
            "https://mercadolivre.com.br/item/1",
            "https://go.hotmart.com/ISSUED"
        ),
        null
    )
    assert.equal(
        validatePair(
            "hotmart",
            "https://hotmart.com/products/course",
            "https://mercadolivre.com.br/sec/ISSUED"
        ),
        null
    )
    assert.equal(validateAffiliateUrl("hotmart", "javascript:alert(1)"), null)
    assert.equal(
        validateAffiliateUrl(
            "mercado-livre",
            "https://mercadolivre.com.br.evil.test/sec/issued"
        ),
        null
    )
    assert.equal(
        validatePair(
            "aliexpress",
            "https://aliexpress.com/item/1",
            "https://s.click.aliexpress.com/issued"
        ),
        null
    )
})

test("accepts supported owner-issued extension destinations", () => {
    for (const [platform, destination] of [
        ["mercado-livre", "https://mercadolivre.com.br/sec/owner-issued"],
        [
            "mercado-livre",
            "https://produto.mercadolivre.com.br/MLB-1234567890-product-_JM?matt_tool=12345678",
        ],
        ["hotmart", "https://go.hotmart.com/OWNER123?ap=offer-1"],
    ]) {
        assert.equal(
            validateAffiliateUrl(destination, platform),
            destination,
            `${platform}: ${destination}`
        )
    }
})

test("rejects ordinary product and listing URLs as extension results", () => {
    for (const [platform, destination] of [
        [
            "mercado-livre",
            "https://www.mercadolivre.com.br/MLB-1234567890-product",
        ],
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
    ]) {
        assert.equal(
            validateAffiliateUrl(destination, platform),
            null,
            `${platform}: ${destination}`
        )
    }
})

test("matches the queue API's exact Hotmart source and destination rules", () => {
    for (const source of [
        "https://hotmart.com/pt-br/products/example-course",
        "https://www.hotmart.com/products/example-course",
        "https://pay.hotmart.com/pt-br/example-course",
    ])
        assert.equal(validateSourceUrl(source)?.platform, "hotmart", source)
    for (const source of [
        "https://hotmart.com.br/products/example-course",
        "https://app.hotmart.com/products/example-course",
        "https://hotmart.com/products/not_valid",
        "https://hotmart.com/products/course?token=secret",
        "https://hotmart.com./products/course",
        "https://hotmart.com/products/course\u200e",
        "https://hotmart.com/products/course\ufeff",
    ])
        assert.equal(validateSourceUrl(source), null, source)
    assert.equal(
        validatePair(
            "hotmart",
            "https://hotmart.com/products/example-course",
            "https://go.hotmart.com/ISSUED"
        )?.platform,
        "hotmart"
    )
    assert.equal(
        validatePair(
            "hotmart",
            "https://hotmart.com/products/example-course",
            "https://hotmart.com.br/ISSUED"
        ),
        null
    )
})

test("allows a user-triggered operator action only on supported official domains", () => {
    assert.equal(
        isOfficialOperatorPage(
            "https://affiliate.mercadolivre.com.br/generator"
        ),
        true
    )
    assert.equal(isOfficialOperatorPage("https://app.hotmart.com/tools"), true)
    assert.equal(isOfficialOperatorPage("https://go.hotmart.com/ISSUED"), false)
    assert.equal(isOfficialOperatorPage("https://app.hotmart.com/login"), false)
    assert.equal(
        isOfficialOperatorPage("https://www.mercadolivre.com.br/checkout"),
        false
    )
    assert.equal(isOfficialOperatorPage("https://app.hotmart.com/terms"), false)
    assert.equal(
        isOfficialOperatorPage("https://hotmart.com.evil.test/"),
        false
    )
    assert.equal(
        isOfficialOperatorPage("http://hotmart.com/products/course"),
        false
    )
    assert.equal(isOfficialOperatorPage("https://example.com/"), false)
})
