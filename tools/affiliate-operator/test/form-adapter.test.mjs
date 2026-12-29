import test from "node:test"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import {
    claimedIdentity,
    loadFormConfig,
    runControlledFormOnce,
    saveFormConfig,
    saveFormAuthorization,
    loadFormAuthorization,
    consumeFormAuthorization,
    validateFormConfig,
    validateFormPageUrl,
} from "../form-adapter.mjs"

const config = {
    origin: "https://app.hotmart.com",
    path: "/affiliate/generator",
    ownerValue: "owner@example.test",
    eligibleValue: "approved",
    identityMode: "query:off",
    selectors: {
        source: "#source",
        identity: "#offer-id",
        owner: "#account-email",
        eligibility: "#eligibility",
        result: "#affiliate-link",
        challenge: "#challenge",
    },
}
const autoConfig = {
    ...config,
    submit: { selector: "#submit", label: "Generate link" },
}
const sourceUrl = "https://hotmart.com/pt-br/products/course?off=offer-321"
const browserExecutable = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
].find(path => path && existsSync(path))

const fakeBrowser = ({
    url = "https://app.hotmart.com/affiliate/generator",
    owner = config.ownerValue,
    identity = "offer-321",
    eligibility = "approved",
    result = "",
    afterWait = "https://go.hotmart.com/ISSUED-NEW",
    anchorResult = false,
    redirectedUrl,
    sourceAfterWait,
    afterWaitUrl,
    challengeAfterWait,
} = {}) => {
    const values = {
        "#source": "",
        "#offer-id": identity,
        "#account-email": owner,
        "#eligibility": eligibility,
        "#affiliate-link": result,
        "#challenge": null,
        "#submit": "Generate link",
    }
    let currentUrl = url
    let closed = false
    const page = {
        url: () => currentUrl,
        locator: selector => ({
            count: async () => (Object.hasOwn(values, selector) ? 1 : 0),
            inputValue: async () => {
                if (anchorResult && selector === "#affiliate-link")
                    throw new Error("not an input")
                if (values[selector] === null) throw new Error("not an input")
                return values[selector]
            },
            getAttribute: async name =>
                name === "type" && selector === "#submit"
                    ? "submit"
                    : anchorResult &&
                        selector === "#affiliate-link" &&
                        name === "href"
                      ? values[selector]
                      : null,
            textContent: async () => values[selector],
            evaluate: async () => selector === "#submit",
            fill: async value => {
                values[selector] = value
            },
            click: async () => {
                if (selector !== "#submit") throw new Error("unexpected click")
                values["#affiliate-link"] = afterWait
            },
        }),
    }
    return {
        browser: {
            open: async () => {
                if (redirectedUrl) currentUrl = redirectedUrl
                return page
            },
            close: async () => {
                closed = true
            },
        },
        values,
        isClosed: () => closed,
        updateResult: () => {
            values["#affiliate-link"] = afterWait
            if (sourceAfterWait !== undefined)
                values["#source"] = sourceAfterWait
            if (afterWaitUrl) currentUrl = afterWaitUrl
            if (challengeAfterWait) values["#challenge"] = challengeAfterWait
        },
    }
}

test("accepts only exact official HTTPS origins, paths, and selectors", () => {
    assert.equal(validateFormConfig("hotmart", config).origin, config.origin)
    assert.equal(
        validateFormPageUrl(
            config,
            "https://app.hotmart.com/affiliate/generator"
        ),
        true
    )
    assert.equal(
        validateFormPageUrl(
            config,
            "https://app.hotmart.com/affiliate/generator/other"
        ),
        false
    )
    assert.equal(
        validateFormPageUrl(
            config,
            "https://app.hotmart.com/affiliate/generator?unexpected=1"
        ),
        false
    )
    assert.throws(
        () =>
            validateFormConfig("hotmart", {
                ...config,
                origin: "https://hotmart.attacker.test",
            }),
        /official platform origin/u
    )
    assert.throws(
        () => validateFormConfig("hotmart", { ...config, path: "/login" }),
        /non-authentication path/u
    )
    assert.throws(
        () =>
            validateFormConfig("hotmart", {
                ...config,
                selectors: { ...config.selectors, result: " " },
            }),
        /exact selector/u
    )
})

test("derives offer identity from the exact claimed URL", () => {
    assert.equal(claimedIdentity(sourceUrl, "query:off"), "offer-321")
    assert.equal(
        claimedIdentity("https://mercadolivre.com.br/item/MLB123", "path-tail"),
        "MLB123"
    )
})

test("stores only validated form configuration with owner-only permissions", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "affiliate-form-config-"))
    try {
        await saveFormConfig(dataDir, "hotmart", config)
        const loaded = await loadFormConfig(dataDir, "hotmart")
        const details = await stat(join(dataDir, "forms", "hotmart.json"))
        assert.equal(loaded.origin, config.origin)
        assert.equal(details.mode & 0o777, 0o600)
    } finally {
        await rm(dataDir, { recursive: true, force: true })
    }
})

test("accepts only backend-supported Hotmart sources and destinations", async () => {
    const { validatePair, validateSourceUrl, validateAffiliateUrl } =
        await import("../platforms.mjs")
    for (const source of [
        "https://hotmart.com/pt-br/products/example-course",
        "https://www.hotmart.com/products/example-course",
        "https://pay.hotmart.com/pt-br/example-course",
    ])
        assert.ok(validateSourceUrl("hotmart", source), source)
    for (const source of [
        "https://hotmart.com.br/products/example-course",
        "https://app.hotmart.com/products/example-course",
        "https://hotmart.com/products/UPPER_CASE",
        "https://hotmart.com/products/example?token=secret",
    ])
        assert.equal(validateSourceUrl("hotmart", source), null, source)
    assert.equal(
        validateAffiliateUrl("hotmart", "https://go.hotmart.com/ISSUED"),
        "https://go.hotmart.com/ISSUED"
    )
    for (const destination of [
        "https://hotmart.com.br/ISSUED",
        "https://www.hotmart.com/ISSUED",
    ])
        assert.equal(validateAffiliateUrl("hotmart", destination), null)
    assert.equal(
        validatePair(
            "hotmart",
            "https://hotmart.com.br/products/example-course",
            "https://go.hotmart.com/ISSUED"
        ),
        null
    )
})

test("fills only exact source selector and accepts only a fresh same-platform result", async () => {
    const fake = fakeBrowser()
    const result = await runControlledFormOnce({
        platform: "hotmart",
        sourceUrl,
        config,
        browser: fake.browser,
        confirm: async () => true,
        waitForOperator: async () => fake.updateResult(),
    })
    assert.equal(fake.values["#source"], sourceUrl)
    assert.equal(result.affiliateUrl, "https://go.hotmart.com/ISSUED-NEW")
    assert.equal(fake.isClosed(), true)
})

test("reads a freshly generated destination from an exact result anchor", async () => {
    const fake = fakeBrowser({ anchorResult: true })
    const result = await runControlledFormOnce({
        platform: "hotmart",
        sourceUrl,
        config,
        browser: fake.browser,
        confirm: async () => true,
        waitForOperator: async () => fake.updateResult(),
    })
    assert.equal(result.affiliateUrl, "https://go.hotmart.com/ISSUED-NEW")
})

test(
    "drives a deterministic local fake generator page in Chromium without submitting",
    { skip: !browserExecutable },
    async () => {
        const browser = await chromium.launch({
            headless: true,
            executablePath: browserExecutable,
            args: process.platform === "linux" ? ["--no-sandbox"] : [],
        })
        const page = await browser.newPage()
        await page.setContent(`
        <form onsubmit="window.submitted = true; return false">
            <input id="source" />
            <span id="offer-id">offer-321</span>
            <span id="account-email">owner@example.test</span>
            <span id="eligibility">approved</span>
            <a id="affiliate-link"></a>
            <span id="challenge"></span>
            <button type="submit">Generate</button>
        </form>
        <script>window.submitted = false</script>
    `)
        let browserClosed = false
        let observedSource
        let observedSubmitted
        const controlledBrowser = {
            open: async () => ({
                url: () => "https://app.hotmart.com/affiliate/generator",
                locator: selector => page.locator(selector),
            }),
            close: async () => {
                if (!browserClosed) await browser.close()
                browserClosed = true
            },
        }
        try {
            const result = await runControlledFormOnce({
                platform: "hotmart",
                sourceUrl,
                config,
                browser: controlledBrowser,
                confirm: async () => true,
                waitForOperator: async () => {
                    observedSource = await page.locator("#source").inputValue()
                    observedSubmitted = await page.evaluate(
                        () => window.submitted
                    )
                    await page.locator("#affiliate-link").evaluate(element => {
                        element.href =
                            "https://go.hotmart.com/LOCAL-FAKE-ISSUED"
                    })
                },
            })
            assert.equal(
                result.affiliateUrl,
                "https://go.hotmart.com/LOCAL-FAKE-ISSUED"
            )
            assert.equal(observedSource, sourceUrl)
            assert.equal(observedSubmitted, false)
        } finally {
            if (!browserClosed) await browser.close()
        }
    }
)

test(
    "uses one authorized Generate link button in a synthetic Chromium fixture and blocks a mismatched label",
    { skip: !browserExecutable },
    async () => {
        const browser = await chromium.launch({
            headless: true,
            executablePath: browserExecutable,
            args: process.platform === "linux" ? ["--no-sandbox"] : [],
        })
        const page = await browser.newPage()
        await page.setContent(`
        <form id="generator">
            <input id="source" />
            <span id="offer-id">offer-321</span>
            <span id="account-email">owner@example.test</span>
            <span id="eligibility">approved</span>
            <a id="affiliate-link"></a>
            <span id="challenge"></span>
            <button id="generate" type="submit">Generate link</button>
            <button id="unrelated" type="button">Delete offer</button>
        </form>
        <script>
            window.clicked = []
            document.querySelector("#generator").addEventListener("submit", event => {
                event.preventDefault()
                window.clicked.push(event.submitter.id)
                document.querySelector("#affiliate-link").textContent = "https://go.hotmart.com/LOCAL-CHROMIUM-ISSUED"
            })
        </script>
    `)
        const controlledBrowser = {
            open: async () => ({
                url: () => "https://app.hotmart.com/affiliate/generator",
                locator: selector => page.locator(selector),
            }),
            close: async () => {},
        }
        const chromiumConfig = {
            ...autoConfig,
            submit: { selector: "#generate", label: "Generate link" },
        }
        const makeAuthorization = () => ({
            authorizationId: "synthetic-auth",
            platform: "hotmart",
            sourceUrl,
            identity: "offer-321",
            origin: autoConfig.origin,
            path: autoConfig.path,
            ownerValue: autoConfig.ownerValue,
            expiresAt: Date.now() + 60_000,
        })
        try {
            let consumed = false
            const result = await runControlledFormOnce({
                platform: "hotmart",
                sourceUrl,
                config: chromiumConfig,
                browser: controlledBrowser,
                authorization: makeAuthorization(),
                consumeAuthorization: async () => {
                    consumed = true
                    return true
                },
            })
            assert.equal(
                result.affiliateUrl,
                "https://go.hotmart.com/LOCAL-CHROMIUM-ISSUED"
            )
            assert.equal(consumed, true)
            assert.deepEqual(await page.evaluate(() => window.clicked), [
                "generate",
            ])

            const mismatched = {
                ...chromiumConfig,
                submit: {
                    selector: "#generate",
                    label: "Generate affiliate link",
                },
            }
            let consumedMismatch = false
            await assert.rejects(
                runControlledFormOnce({
                    platform: "hotmart",
                    sourceUrl,
                    config: mismatched,
                    browser: controlledBrowser,
                    authorization: makeAuthorization(),
                    consumeAuthorization: async () => {
                        consumedMismatch = true
                    },
                }),
                /exact button with the authorized label/u
            )
            assert.equal(consumedMismatch, false)
            assert.deepEqual(await page.evaluate(() => window.clicked), [
                "generate",
            ])
        } finally {
            await browser.close()
        }
    }
)

test("rejects stale results, unsafe hosts, and mismatched product identity", async () => {
    const cases = [
        [
            "stale",
            fakeBrowser({
                result: "https://go.hotmart.com/OLD",
                afterWait: "https://go.hotmart.com/OLD",
            }),
            /not freshly changed/u,
        ],
        [
            "unsafe",
            fakeBrowser({ afterWait: "https://evil.test/issued" }),
            /unsafe/u,
        ],
        [
            "identity",
            fakeBrowser({ identity: "other-offer" }),
            /identity does not match/u,
        ],
        [
            "redirect",
            fakeBrowser({
                redirectedUrl: "https://app.hotmart.com/affiliate/other",
            }),
            /redirected/u,
        ],
    ]
    for (const [name, fake, expected] of cases) {
        await assert.rejects(
            runControlledFormOnce({
                platform: "hotmart",
                sourceUrl,
                config,
                browser: fake.browser,
                confirm: async () => true,
                waitForOperator: async () => fake.updateResult(),
            }),
            error => {
                assert.match(error.message, expected, name)
                assert.equal(fake.isClosed(), true)
                return true
            }
        )
    }
})

test("rejects a changed source, navigation, or challenge after operator wait", async () => {
    const cases = [
        [
            "changed source",
            fakeBrowser({
                sourceAfterWait: "https://hotmart.com/products/other",
            }),
            /source changed/u,
        ],
        [
            "navigation",
            fakeBrowser({
                afterWaitUrl: "https://app.hotmart.com/affiliate/other",
            }),
            /left the approved origin or path/u,
        ],
        [
            "challenge",
            fakeBrowser({ challengeAfterWait: "Verify your account" }),
            /challenge/u,
        ],
    ]
    for (const [name, fake, expected] of cases) {
        await assert.rejects(
            runControlledFormOnce({
                platform: "hotmart",
                sourceUrl,
                config,
                browser: fake.browser,
                confirm: async () => true,
                waitForOperator: async () => fake.updateResult(),
            }),
            error => {
                assert.match(error.message, expected, name)
                assert.equal(fake.isClosed(), true)
                return true
            }
        )
    }
})

test("runs one authorized exact-source submit and consumes authorization before clicking", async () => {
    const fake = fakeBrowser()
    const authorization = {
        authorizationId: "fixture-auth",
        platform: "hotmart",
        sourceUrl,
        identity: "offer-321",
        origin: autoConfig.origin,
        path: autoConfig.path,
        ownerValue: autoConfig.ownerValue,
        expiresAt: Date.now() + 60_000,
    }
    let consumed = false
    let clicks = 0
    const click = fake.browser.open
    fake.browser.open = async url => {
        const page = await click(url)
        const locator = page.locator
        page.locator = selector => {
            const target = locator(selector)
            if (selector === "#submit")
                target.click = async () => {
                    assert.equal(consumed, true)
                    clicks += 1
                    fake.updateResult()
                }
            return target
        }
        return page
    }
    const result = await runControlledFormOnce({
        platform: "hotmart",
        sourceUrl,
        config: autoConfig,
        browser: fake.browser,
        authorization,
        consumeAuthorization: async value => {
            assert.equal(value.authorizationId, authorization.authorizationId)
            consumed = true
            return true
        },
    })
    assert.equal(result.affiliateUrl, "https://go.hotmart.com/ISSUED-NEW")
    assert.equal(clicks, 1)
    assert.equal(consumed, true)
})

test("blocks automatic submit on a mismatched authorization or unsafe configured control", async () => {
    const fake = fakeBrowser()
    const authorization = {
        authorizationId: "fixture-auth",
        platform: "hotmart",
        sourceUrl: "https://hotmart.com/pt-br/products/other?off=offer-321",
        identity: "offer-321",
        origin: autoConfig.origin,
        path: autoConfig.path,
        ownerValue: autoConfig.ownerValue,
        expiresAt: Date.now() + 60_000,
    }
    await assert.rejects(
        runControlledFormOnce({
            platform: "hotmart",
            sourceUrl,
            config: autoConfig,
            browser: fake.browser,
            authorization,
            consumeAuthorization: async () => assert.fail("must not consume"),
        }),
        /does not match this exact owner/u
    )

    const badControlConfig = {
        ...autoConfig,
        submit: { selector: "#submit", label: "Generate affiliate link" },
    }
    const goodAuthorization = { ...authorization, sourceUrl }
    await assert.rejects(
        runControlledFormOnce({
            platform: "hotmart",
            sourceUrl,
            config: badControlConfig,
            browser: fake.browser,
            authorization: goodAuthorization,
            consumeAuthorization: async () => assert.fail("must not consume"),
        }),
        /exact button with the authorized label/u
    )
})

test("blocks the click unless authorization consumption is explicitly confirmed", async () => {
    const fake = fakeBrowser()
    let clicked = false
    const open = fake.browser.open
    fake.browser.open = async url => {
        const page = await open(url)
        const locator = page.locator
        page.locator = selector => {
            const target = locator(selector)
            if (selector === "#submit")
                target.click = async () => {
                    clicked = true
                }
            return target
        }
        return page
    }
    const authorization = {
        authorizationId: "fixture-auth",
        platform: "hotmart",
        sourceUrl,
        identity: "offer-321",
        origin: autoConfig.origin,
        path: autoConfig.path,
        ownerValue: autoConfig.ownerValue,
        expiresAt: Date.now() + 60_000,
    }
    await assert.rejects(
        runControlledFormOnce({
            platform: "hotmart",
            sourceUrl,
            config: autoConfig,
            browser: fake.browser,
            authorization,
            consumeAuthorization: async () => false,
        }),
        /not consumed; submit was blocked/u
    )
    assert.equal(clicked, false)
})

test("stores an expiring one-shot authorization privately and consumes it once", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "affiliate-form-auth-"))
    try {
        const authNow = Date.now()
        const authorization = await saveFormAuthorization(
            dataDir,
            "hotmart",
            sourceUrl,
            autoConfig,
            () => authNow
        )
        const path = join(dataDir, "forms", "hotmart.authorization.json")
        assert.equal((await stat(path)).mode & 0o777, 0o600)
        assert.equal(
            (await loadFormAuthorization(dataDir, "hotmart", () => authNow + 1))
                .authorizationId,
            authorization.authorizationId
        )
        assert.equal(
            await consumeFormAuthorization(dataDir, "hotmart", authorization),
            true
        )
        assert.equal(await loadFormAuthorization(dataDir, "hotmart"), null)
        await assert.rejects(
            consumeFormAuthorization(dataDir, "hotmart", authorization),
            /already consumed/u
        )
    } finally {
        await rm(dataDir, { recursive: true, force: true })
    }
})

test("expires stale one-shot authorization so assisted mode can remain available", async () => {
    const dataDir = await mkdtemp(
        join(tmpdir(), "affiliate-form-auth-expired-")
    )
    try {
        const authNow = Date.now()
        await saveFormAuthorization(
            dataDir,
            "hotmart",
            sourceUrl,
            autoConfig,
            () => authNow
        )
        assert.equal(
            await loadFormAuthorization(
                dataDir,
                "hotmart",
                () => authNow + 10 * 60 * 1000 + 1
            ),
            null
        )
        await assert.rejects(
            stat(join(dataDir, "forms", "hotmart.authorization.json")),
            { code: "ENOENT" }
        )
    } finally {
        await rm(dataDir, { recursive: true, force: true })
    }
})

test("holds an unverified owner for manual review without filling the source", async () => {
    const fake = fakeBrowser({ owner: "different-owner" })
    const result = await runControlledFormOnce({
        platform: "hotmart",
        sourceUrl,
        config,
        browser: fake.browser,
        confirm: async () => assert.fail("owner must be verified first"),
        waitForOperator: async () =>
            assert.fail("owner must be verified first"),
    })
    assert.equal(result.held, true)
    assert.match(result.reason, /owner identity/u)
    assert.equal(fake.values["#source"], "")
    assert.equal(fake.isClosed(), true)
})

test("rejects a Mercado Livre result on an unapproved nested subdomain", async () => {
    const mercadoConfig = {
        ...config,
        origin: "https://www.mercadolivre.com.br",
        identityMode: "path-tail",
    }
    const fake = fakeBrowser({
        url: "https://www.mercadolivre.com.br/affiliate/generator",
        identity: "MLB123",
        afterWait: "https://customer.mercadolivre.com.br/sec/ISSUED",
    })
    await assert.rejects(
        runControlledFormOnce({
            platform: "mercado-livre",
            sourceUrl: "https://www.mercadolivre.com.br/item/MLB123",
            config: mercadoConfig,
            browser: fake.browser,
            confirm: async () => true,
            waitForOperator: async () => fake.updateResult(),
        }),
        /unsafe/u
    )
})

test("rejects an unsafe claimed input before opening Chromium", async () => {
    let opened = false
    await assert.rejects(
        runControlledFormOnce({
            platform: "hotmart",
            sourceUrl: "https://untrusted.example/product?off=offer-321",
            config,
            browser: {
                open: async () => {
                    opened = true
                    return {}
                },
                close: async () => {},
            },
            confirm: async () => true,
            waitForOperator: async () => {},
        }),
        /Claimed source URL is invalid/u
    )
    assert.equal(opened, false)
})

test("holds a product requiring manual enrollment approval without filling or submitting", async () => {
    const fake = fakeBrowser({ eligibility: "approval required" })
    const result = await runControlledFormOnce({
        platform: "hotmart",
        sourceUrl,
        config,
        browser: fake.browser,
        confirm: async () => true,
        waitForOperator: async () => assert.fail("must not prompt submission"),
    })
    assert.equal(result.held, true)
    assert.equal(fake.values["#source"], "")
    assert.equal(fake.isClosed(), true)
})
