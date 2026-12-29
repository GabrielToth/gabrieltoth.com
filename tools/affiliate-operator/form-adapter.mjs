import { mkdir, readFile, writeFile, chmod, rename } from "node:fs/promises"
import { dirname, join } from "node:path"
import {
    PLATFORM_RULES,
    validatePair,
    validateSourceUrl,
} from "./platforms.mjs"

const MAX_SELECTOR_LENGTH = 256
const FORM_PLATFORMS = Object.freeze(["mercado-livre", "hotmart"])
const BLOCKED_PATHS = [
    "/login",
    "/signin",
    "/auth",
    "/checkout",
    "/cart",
    "/challenge",
    "/captcha",
    "/agreement",
    "/terms",
]

function officialHost(platform, hostname) {
    const host = hostname.toLowerCase().replace(/\.$/u, "")
    if (platform === "mercado-livre") {
        const roots = [
            "mercadolivre.com.br",
            "mercadolivre.com",
            "mercadolibre.com",
            "mercadolibre.com.ar",
            "mercadolibre.com.mx",
            "mercadolibre.cl",
            "mercadolibre.com.co",
            "mercadolibre.com.uy",
            "mercadolibre.com.pe",
            "mercadolibre.com.ec",
            "mercadolibre.com.ve",
            "mercadolibre.com.bo",
        ]
        return roots.some(domain => host === domain || host === `www.${domain}`)
    }
    return [
        "hotmart.com",
        "www.hotmart.com",
        "app.hotmart.com",
        "pay.hotmart.com",
        "hotmart.com.br",
        "www.hotmart.com.br",
        "app.hotmart.com.br",
    ].includes(host)
}

function validateFormDestination(platform, affiliateUrl) {
    if (typeof affiliateUrl !== "string") return false
    try {
        const url = new URL(affiliateUrl)
        const exactHosts =
            platform === "mercado-livre"
                ? PLATFORM_RULES[platform].affiliateHosts.flatMap(host => [
                      host,
                      `www.${host}`,
                  ])
                : PLATFORM_RULES[platform]?.affiliateHosts
        return (
            url.protocol === "https:" &&
            !url.username &&
            !url.password &&
            !url.port &&
            !url.hash &&
            exactHosts?.includes(
                url.hostname.toLowerCase().replace(/\.$/u, "")
            ) === true
        )
    } catch {
        return false
    }
}

function strictSelector(value) {
    return (
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= MAX_SELECTOR_LENGTH &&
        value === value.trim() &&
        !/[\u0000-\u001f\u007f]/u.test(value)
    )
}

export function validateFormConfig(platform, config) {
    if (
        !FORM_PLATFORMS.includes(platform) ||
        !config ||
        typeof config !== "object" ||
        Array.isArray(config) ||
        Object.keys(config).some(
            key =>
                ![
                    "origin",
                    "path",
                    "ownerValue",
                    "eligibleValue",
                    "identityMode",
                    "selectors",
                ].includes(key)
        )
    )
        throw new Error("Invalid controlled form configuration")

    let parsed
    try {
        parsed = new URL(config.origin)
    } catch {
        throw new Error("Generator origin must be an exact HTTPS origin")
    }
    if (
        parsed.protocol !== "https:" ||
        parsed.origin !== config.origin ||
        parsed.username ||
        parsed.password ||
        parsed.port ||
        !officialHost(platform, parsed.hostname)
    )
        throw new Error(
            "Generator origin is not an approved official platform origin"
        )
    if (
        typeof config.path !== "string" ||
        !config.path.startsWith("/") ||
        config.path.startsWith("//") ||
        config.path.includes("?") ||
        config.path.includes("#") ||
        config.path.length > 512 ||
        BLOCKED_PATHS.some(part => config.path.toLowerCase().includes(part))
    )
        throw new Error(
            "Generator path must be one exact approved non-authentication path"
        )

    const selectors = config.selectors
    const required = [
        "source",
        "identity",
        "owner",
        "eligibility",
        "result",
        "challenge",
    ]
    if (
        !selectors ||
        typeof selectors !== "object" ||
        Array.isArray(selectors) ||
        Object.keys(selectors).some(key => !required.includes(key)) ||
        required.some(key => !strictSelector(selectors[key]))
    )
        throw new Error(
            "Configure one exact selector for each required form check"
        )
    if (
        typeof config.ownerValue !== "string" ||
        !config.ownerValue.trim() ||
        config.ownerValue.length > 256 ||
        typeof config.eligibleValue !== "string" ||
        !config.eligibleValue.trim() ||
        config.eligibleValue.length > 128 ||
        typeof config.identityMode !== "string" ||
        !["path-tail", "query:off", "query:offer", "query:id"].includes(
            config.identityMode
        )
    )
        throw new Error(
            "Configure the expected owner and a supported product identity source"
        )

    return Object.freeze({
        origin: parsed.origin,
        path: config.path,
        ownerValue: config.ownerValue,
        eligibleValue: config.eligibleValue,
        identityMode: config.identityMode,
        selectors: Object.freeze({ ...selectors }),
    })
}

export function claimedIdentity(sourceUrl, mode) {
    const url = new URL(sourceUrl)
    if (mode === "path-tail") {
        const tail = url.pathname.split("/").filter(Boolean).at(-1)
        return tail || null
    }
    const key = mode.slice("query:".length)
    return url.searchParams.get(key)
}

export async function saveFormConfig(dataDir, platform, config) {
    const safe = validateFormConfig(platform, config)
    const path = join(dataDir, "forms", `${platform}.json`)
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const temporary = `${path}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(safe, null, 2)}\n`, {
        mode: 0o600,
        flag: "wx",
    })
    await rename(temporary, path)
    await chmod(path, 0o600)
    return safe
}

export async function loadFormConfig(dataDir, platform) {
    const path = join(dataDir, "forms", `${platform}.json`)
    try {
        const config = JSON.parse(await readFile(path, "utf8"))
        return validateFormConfig(platform, config)
    } catch (error) {
        if (error.code === "ENOENT")
            throw new Error(`No local ${platform} form configuration exists`)
        throw error
    }
}

export function validateFormPageUrl(config, raw) {
    let url
    try {
        url = new URL(raw)
    } catch {
        return false
    }
    return (
        url.origin === config.origin &&
        url.pathname === config.path &&
        !url.search &&
        !url.username &&
        !url.password &&
        !url.hash &&
        !BLOCKED_PATHS.some(part => url.pathname.toLowerCase().includes(part))
    )
}

const readLocator = async (locator, baseUrl) => {
    if ((await locator.count()) !== 1) return null
    try {
        return await locator.inputValue({ timeout: 1500 })
    } catch {
        if (typeof locator.getAttribute === "function") {
            const href = await locator.getAttribute("href", { timeout: 1500 })
            if (href) {
                try {
                    return new URL(href, baseUrl).href
                } catch {
                    return href
                }
            }
        }
        return (await locator.textContent({ timeout: 1500 }))?.trim() ?? null
    }
}

function hasChallenge(url, config, challengeValue) {
    return (
        !validateFormPageUrl(config, url) ||
        (typeof challengeValue === "string" && challengeValue.trim().length > 0)
    )
}

/**
 * Drive only configured selectors in one exact signed-in generator page. The
 * operator submits the form manually; no credentials, cookies, or page data
 * outside these selectors are read.
 */
export async function runControlledFormOnce({
    platform,
    sourceUrl,
    config,
    browser,
    confirm,
    waitForOperator,
}) {
    const safe = validateFormConfig(platform, config)
    if (!validateSourceUrl(platform, sourceUrl))
        throw new Error(
            "Claimed source URL is invalid for the selected platform"
        )
    const identity = claimedIdentity(sourceUrl, safe.identityMode)
    if (!identity)
        throw new Error("Claimed product or offer identity is missing")

    const page = await browser.open(`${safe.origin}${safe.path}`)
    try {
        if (!validateFormPageUrl(safe, page.url()))
            throw new Error(
                "Generator redirected away from the exact approved page"
            )

        const check = async () => {
            if (!validateFormPageUrl(safe, page.url()))
                throw new Error("Generator left the approved origin or path")
            const challenge = await readLocator(
                page.locator(safe.selectors.challenge)
            )
            if (hasChallenge(page.url(), safe, challenge))
                throw new Error(
                    "A login, challenge, or session gate requires manual attention"
                )
            const owner = await readLocator(page.locator(safe.selectors.owner))
            if (owner !== safe.ownerValue)
                return {
                    held: true,
                    reason: "Signed-in owner identity needs manual review",
                }
            const formIdentity = await readLocator(
                page.locator(safe.selectors.identity)
            )
            if (formIdentity !== identity)
                throw new Error(
                    "The generator product or offer identity does not match the claim"
                )
            const eligibility = await readLocator(
                page.locator(safe.selectors.eligibility)
            )
            if (eligibility !== safe.eligibleValue) {
                return {
                    held: true,
                    reason: "Enrollment or producer approval needs manual review",
                }
            }
            return { held: false }
        }

        const before = await check()
        if (before.held) return before
        const sourceField = page.locator(safe.selectors.source)
        if ((await sourceField.count()) !== 1)
            throw new Error(
                "Configured source field did not match exactly one element"
            )
        const previousResult = await readLocator(
            page.locator(safe.selectors.result),
            page.url()
        )
        if (!(await confirm({ platform, sourceUrl, identity })))
            throw new Error(
                "Operator did not approve the exact claimed product or offer"
            )
        await sourceField.fill(sourceUrl)
        if ((await readLocator(sourceField)) !== sourceUrl)
            throw new Error(
                "Generator did not retain the exact claimed source URL"
            )
        await waitForOperator({ page, sourceUrl, identity })
        const after = await check()
        if (after.held) return after
        const affiliateUrl = await readLocator(
            page.locator(safe.selectors.result),
            page.url()
        )
        if (!affiliateUrl || affiliateUrl === previousResult)
            throw new Error(
                "Generator result is missing or was not freshly changed"
            )
        if (
            !validatePair(platform, sourceUrl, affiliateUrl) ||
            !validateFormDestination(platform, affiliateUrl)
        )
            throw new Error(
                "Fresh generator result is unsafe or does not match the claimed platform"
            )
        return { held: false, platform, sourceUrl, affiliateUrl, identity }
    } finally {
        await browser.close()
    }
}

export async function openDedicatedChromiumProfile({ dataDir, platform, url }) {
    const { chromium } = await import("@playwright/test")
    const profile = join(dataDir, "profiles", platform)
    await mkdir(profile, { recursive: true, mode: 0o700 })
    const context = await chromium.launchPersistentContext(profile, {
        headless: false,
        acceptDownloads: false,
    })
    const page = context.pages()[0] || (await context.newPage())
    await page.route("**/*", async route => {
        const requestUrl = route.request().url()
        let allowed = false
        try {
            const requested = new URL(requestUrl)
            const approved = new URL(url)
            allowed =
                requested.origin === approved.origin &&
                (!route.request().isNavigationRequest() ||
                    (requested.pathname === approved.pathname &&
                        !requested.search &&
                        !requested.hash))
        } catch {
            allowed = false
        }
        if (allowed) await route.continue()
        else await route.abort("blockedbyclient")
    })
    page.on("popup", popup => void popup.close())
    try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 })
    } catch (error) {
        await context.close()
        throw error
    }
    return {
        open: async target => {
            await page.goto(target, {
                waitUntil: "domcontentloaded",
                timeout: 15_000,
            })
            return {
                url: () => page.url(),
                locator: selector => page.locator(selector),
            }
        },
        close: () => context.close(),
    }
}

export async function openDedicatedLoginProfile({ dataDir, platform, url }) {
    const { chromium } = await import("@playwright/test")
    const profile = join(dataDir, "profiles", platform)
    await mkdir(profile, { recursive: true, mode: 0o700 })
    const context = await chromium.launchPersistentContext(profile, {
        headless: false,
        acceptDownloads: false,
    })
    const page = context.pages()[0] || (await context.newPage())
    try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 })
        await new Promise(resolve => page.once("close", resolve))
    } finally {
        await context.close()
    }
}
