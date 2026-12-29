import { mkdir, readFile, writeFile, rename, chmod } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import {
    PLATFORM_RULES,
    validatePair,
    validateSourceUrl,
    validateAffiliateUrl,
} from "./platforms.mjs"

const API_PATH = "/api/affiliates/requests"
const MAX_RESPONSE_BYTES = 32 * 1024
const CLAIM_MAX_AGE_MS = 30 * 60 * 1000
const AUTOMATIC_PARTNER_PLATFORMS = Object.freeze(["aliexpress", "shopee"])

export const safeApiOrigins = Object.freeze([
    "https://www.gabrieltoth.com",
    "https://gabrieltoth.com",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
])

export function validateApiOrigin(raw) {
    if (typeof raw !== "string") return null
    try {
        const url = new URL(raw)
        if (url.origin !== raw || !safeApiOrigins.includes(url.origin))
            return null
        return url.origin
    } catch {
        return null
    }
}

export function dataDirectory(env = process.env) {
    return (
        env.AFFILIATE_OPERATOR_DATA_DIR ||
        join(homedir(), ".local", "share", "gabrieltoth-affiliate-operator")
    )
}

export function settingsPath(dataDir) {
    return join(dataDir, "settings.json")
}

export async function loadSettings(dataDir, env = process.env) {
    const environmentOrigin = env.AFFILIATE_OPERATOR_API_ORIGIN
    let approvedEnvironmentOrigin
    if (environmentOrigin) {
        approvedEnvironmentOrigin = validateApiOrigin(environmentOrigin)
        if (!approvedEnvironmentOrigin)
            throw new Error(
                "AFFILIATE_OPERATOR_API_ORIGIN is not an approved exact origin"
            )
    }

    try {
        const parsed = JSON.parse(await readFile(settingsPath(dataDir), "utf8"))
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Settings must be a JSON object")
        }
        if (
            Object.keys(parsed).some(
                key => !["apiOrigin", "automaticPlatforms"].includes(key)
            )
        ) {
            throw new Error("Settings may contain only apiOrigin")
        }
        const apiOrigin =
            approvedEnvironmentOrigin || validateApiOrigin(parsed.apiOrigin)
        if (!apiOrigin)
            throw new Error(
                "Settings apiOrigin is not an approved exact origin"
            )
        const automaticPlatforms = parsed.automaticPlatforms ?? []
        if (
            !Array.isArray(automaticPlatforms) ||
            automaticPlatforms.some(
                platform => !AUTOMATIC_PARTNER_PLATFORMS.includes(platform)
            ) ||
            new Set(automaticPlatforms).size !== automaticPlatforms.length
        ) {
            throw new Error("Settings automaticPlatforms value is invalid")
        }
        return { apiOrigin, automaticPlatforms }
    } catch (error) {
        if (error.code === "ENOENT")
            return {
                apiOrigin: approvedEnvironmentOrigin || "http://localhost:3000",
                automaticPlatforms: [],
            }
        throw error
    }
}

export async function saveSettings(dataDir, settings) {
    const apiOrigin = validateApiOrigin(settings?.apiOrigin)
    if (!apiOrigin) throw new Error("Use an approved exact API origin")
    const automaticPlatforms = settings.automaticPlatforms ?? []
    if (
        !Array.isArray(automaticPlatforms) ||
        automaticPlatforms.some(
            platform => !AUTOMATIC_PARTNER_PLATFORMS.includes(platform)
        ) ||
        new Set(automaticPlatforms).size !== automaticPlatforms.length
    ) {
        throw new Error("Use only supported automatic partner platforms")
    }
    await mkdir(dataDir, { recursive: true, mode: 0o700 })
    const path = settingsPath(dataDir)
    const temporary = `${path}.${process.pid}.tmp`
    await writeFile(
        temporary,
        `${JSON.stringify({ apiOrigin, automaticPlatforms }, null, 2)}\n`,
        {
            mode: 0o600,
            flag: "wx",
        }
    )
    await rename(temporary, path)
    await chmod(path, 0o600)
}

function requiredToken(platform, env) {
    const name = PLATFORM_RULES[platform]?.tokenEnv
    if (!name) throw new Error("Unsupported platform")
    const token = env[name]
    if (
        typeof token !== "string" ||
        token.length < 20 ||
        token.length > 4096 ||
        /[\r\n]/u.test(token)
    ) {
        throw new Error(`Set a valid ${name} environment variable`)
    }
    return token
}

async function readBoundedJson(response) {
    const contentType = response.headers.get("content-type") || ""
    if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("Operator API returned a non-JSON response")
    }
    const reader = response.body?.getReader()
    if (!reader) throw new Error("Operator API returned an empty response")
    const chunks = []
    let size = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_RESPONSE_BYTES) {
            await reader.cancel()
            throw new Error("Operator API response exceeded the size limit")
        }
        chunks.push(value)
    }
    const text = Buffer.concat(
        chunks.map(chunk => Buffer.from(chunk))
    ).toString("utf8")
    try {
        return JSON.parse(text)
    } catch {
        throw new Error("Operator API returned invalid JSON")
    }
}

export async function postOperatorRequest({
    apiOrigin,
    platform,
    body,
    env = process.env,
    fetchImpl = fetch,
}) {
    const origin = validateApiOrigin(apiOrigin)
    if (!origin || !PLATFORM_RULES[platform])
        throw new Error("Invalid operator API configuration")
    const token = requiredToken(platform, env)
    let response
    try {
        response = await fetchImpl(`${origin}${API_PATH}`, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
        })
    } catch {
        throw new Error(
            "Operator API request failed; the token and response were not logged"
        )
    }

    const result = await readBoundedJson(response)
    if (!response.ok)
        throw new Error(
            `Operator API rejected the request with HTTP ${response.status}`
        )
    if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new Error("Operator API returned an invalid response shape")
    }
    return result
}

export async function claimRequest({
    apiOrigin,
    platform,
    dataDir,
    env,
    fetchImpl = fetch,
    now = Date.now,
}) {
    const path = join(dataDir, "claims", `${platform}.json`)
    try {
        const previous = JSON.parse(await readFile(path, "utf8"))
        if (
            previous &&
            Number.isFinite(previous.claimedAt) &&
            now() - previous.claimedAt < CLAIM_MAX_AGE_MS
        ) {
            throw new Error(
                "A local claim is still active; complete, release, or reject it first"
            )
        }
        throw new Error(
            "A local claim is stale; release or reject it before claiming another request"
        )
    } catch (error) {
        if (error.code !== "ENOENT") throw error
    }

    const result = await postOperatorRequest({
        apiOrigin,
        platform,
        body: { action: "claim", platform },
        env,
        fetchImpl,
    })
    if (result.status === "empty") return { status: "empty" }
    if (
        result.status !== "claimed" ||
        typeof result.id !== "string" ||
        !result.id ||
        result.id.length > 128 ||
        typeof result.leaseToken !== "string" ||
        result.leaseToken.length < 16 ||
        result.leaseToken.length > 4096 ||
        result.platform !== platform ||
        !validateSourceUrl(platform, result.url)
    ) {
        throw new Error(
            "Operator API returned an invalid claim; no local claim was saved"
        )
    }

    const claim = {
        id: result.id,
        leaseToken: result.leaseToken,
        platform,
        url: result.url,
        claimedAt: now(),
    }
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, `${JSON.stringify(claim)}\n`, {
        mode: 0o600,
        flag: "wx",
    })
    await chmod(path, 0o600)
    return { status: "claimed", id: claim.id, platform, url: claim.url }
}

async function readClaim(
    dataDir,
    platform,
    now = Date.now,
    allowStale = false
) {
    if (!PLATFORM_RULES[platform]) throw new Error("Unsupported platform")
    const path = join(dataDir, "claims", `${platform}.json`)
    let claim
    try {
        claim = JSON.parse(await readFile(path, "utf8"))
    } catch (error) {
        if (error.code === "ENOENT")
            throw new Error("No local claim exists for this platform")
        throw new Error("The local claim file is invalid")
    }
    if (
        claim.platform !== platform ||
        typeof claim.id !== "string" ||
        typeof claim.leaseToken !== "string" ||
        !validateSourceUrl(platform, claim.url)
    )
        throw new Error("The local claim file is invalid")
    if (
        !Number.isFinite(claim.claimedAt) ||
        (!allowStale && now() - claim.claimedAt > CLAIM_MAX_AGE_MS)
    ) {
        throw new Error(
            "The local claim is stale; release or reject it instead of completing it"
        )
    }
    return { path, claim }
}

export async function finishClaim({
    apiOrigin,
    platform,
    action,
    dataDir,
    affiliateUrl,
    env,
    fetchImpl = fetch,
    now = Date.now,
}) {
    if (!["complete", "release", "reject"].includes(action))
        throw new Error("Unsupported claim action")
    const { path, claim } = await readClaim(
        dataDir,
        platform,
        now,
        action !== "complete"
    )
    if (action === "complete" && claim.heldReason && !claim.reviewedAt) {
        throw new Error(
            "This claim is on hold; review it after resolving enrollment or producer approval"
        )
    }
    const body = {
        action,
        platform,
        id: claim.id,
        leaseToken: claim.leaseToken,
    }
    if (action === "complete") {
        if (!validatePair(platform, claim.url, affiliateUrl)) {
            throw new Error(
                "Affiliate URL is invalid or does not belong to the claimed platform"
            )
        }
        body.affiliateUrl = affiliateUrl
    }
    await postOperatorRequest({ apiOrigin, platform, body, env, fetchImpl })
    const { unlink } = await import("node:fs/promises")
    await unlink(path)
    return { action, platform, id: claim.id }
}

export async function readLocalClaim({ platform, dataDir, now = Date.now }) {
    const { claim } = await readClaim(dataDir, platform, now)
    return {
        id: claim.id,
        platform: claim.platform,
        url: claim.url,
        claimedAt: claim.claimedAt,
        heldReason: claim.heldReason ?? null,
        reviewedAt: claim.reviewedAt ?? null,
    }
}

export async function holdLocalClaim({ platform, dataDir, reason }) {
    const { path, claim } = await readClaim(dataDir, platform)
    claim.heldReason = String(reason).slice(0, 256)
    delete claim.reviewedAt
    await writeFile(path, `${JSON.stringify(claim)}\n`, { mode: 0o600 })
    await chmod(path, 0o600)
    return { id: claim.id, platform, held: true }
}

export async function reviewLocalClaim({ platform, dataDir }) {
    const { path, claim } = await readClaim(dataDir, platform)
    if (!claim.heldReason) throw new Error("The local claim is not on hold")
    claim.reviewedAt = Date.now()
    await writeFile(path, `${JSON.stringify(claim)}\n`, { mode: 0o600 })
    await chmod(path, 0o600)
    return { id: claim.id, platform, reviewed: true }
}

export async function registerPair({
    apiOrigin,
    platform,
    sourceUrl,
    affiliateUrl,
    env,
    fetchImpl = fetch,
}) {
    const pair = validatePair(platform, sourceUrl, affiliateUrl)
    if (!pair)
        throw new Error(
            "The source and owner-issued affiliate URLs are invalid or cross-platform"
        )
    await postOperatorRequest({
        apiOrigin,
        platform,
        body: {
            action: "register",
            platform,
            url: pair.sourceUrl,
            affiliateUrl: pair.affiliateUrl,
        },
        env,
        fetchImpl,
    })
    return pair
}

export async function revokePair({
    apiOrigin,
    platform,
    sourceUrl,
    env,
    fetchImpl = fetch,
}) {
    const url = validateSourceUrl(platform, sourceUrl)
    if (!url) throw new Error("Source URL is invalid for the selected platform")
    await postOperatorRequest({
        apiOrigin,
        platform,
        body: { action: "revoke", platform, url },
        env,
        fetchImpl,
    })
    return { platform, url }
}

export function parseCatalog(raw) {
    if (
        typeof raw !== "string" ||
        Buffer.byteLength(raw, "utf8") > 2 * 1024 * 1024
    ) {
        throw new Error("Catalog file exceeds the 2 MiB limit")
    }
    let parsed
    try {
        parsed = JSON.parse(raw.replace(/^\uFEFF/u, ""))
    } catch {
        throw new Error("Catalog file must be valid JSON")
    }
    if (!Array.isArray(parsed) || parsed.length > 5000)
        throw new Error("Catalog must be an array with at most 5000 entries")

    const seen = new Set()
    const entries = parsed.map((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            throw new Error(`Catalog entry ${index + 1} must be an object`)
        }
        const allowed = new Set([
            "platform",
            "url",
            "affiliateUrl",
            "label",
            "offerId",
            "verified",
        ])
        if (Object.keys(entry).some(key => !allowed.has(key))) {
            throw new Error(
                `Catalog entry ${index + 1} contains an unsupported field`
            )
        }
        if (entry.verified !== true)
            throw new Error(
                `Catalog entry ${index + 1} must be marked verified by the operator`
            )
        const pair = validatePair(entry.platform, entry.url, entry.affiliateUrl)
        if (!pair)
            throw new Error(
                `Catalog entry ${index + 1} has an invalid or cross-platform URL pair`
            )
        for (const key of ["label", "offerId"]) {
            if (
                entry[key] !== undefined &&
                (typeof entry[key] !== "string" ||
                    entry[key].length > 256 ||
                    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(
                        entry[key]
                    ))
            ) {
                throw new Error(
                    `Catalog entry ${index + 1} has an invalid ${key}`
                )
            }
        }
        const identity = `${pair.platform}\n${pair.sourceUrl}`
        if (seen.has(identity))
            throw new Error(
                `Catalog contains a duplicate source URL at entry ${index + 1}`
            )
        seen.add(identity)
        return {
            ...pair,
            ...(entry.label ? { label: entry.label } : {}),
            ...(entry.offerId ? { offerId: entry.offerId } : {}),
            verified: true,
        }
    })
    return entries
}

export async function importCatalogFile(dataDir, filePath) {
    const raw = await readFile(filePath, "utf8")
    const imported = parseCatalog(raw)
    const path = join(dataDir, "catalog.json")
    let previous = []
    try {
        previous = JSON.parse(await readFile(path, "utf8"))
        if (!Array.isArray(previous))
            throw new Error("Local catalog is invalid")
    } catch (error) {
        if (error.code !== "ENOENT") throw error
    }
    const merged = new Map(
        previous.map(entry => [`${entry.platform}\n${entry.url}`, entry])
    )
    for (const entry of imported) {
        const key = `${entry.platform}\n${entry.url}`
        const existing = merged.get(key)
        if (existing && existing.affiliateUrl !== entry.affiliateUrl) {
            throw new Error(
                "Catalog import conflicts with an existing owner-issued link; resolve it manually first"
            )
        }
        merged.set(key, entry)
    }
    await mkdir(dataDir, { recursive: true, mode: 0o700 })
    const temporary = `${path}.${process.pid}.tmp`
    await writeFile(
        temporary,
        `${JSON.stringify([...merged.values()], null, 2)}\n`,
        { mode: 0o600, flag: "wx" }
    )
    await rename(temporary, path)
    await chmod(path, 0o600)
    return imported.length
}

export async function loadCatalog(dataDir) {
    try {
        const parsed = JSON.parse(
            await readFile(join(dataDir, "catalog.json"), "utf8")
        )
        if (!Array.isArray(parsed)) throw new Error("Local catalog is invalid")
        return parsed
    } catch (error) {
        if (error.code === "ENOENT") return []
        throw error
    }
}
