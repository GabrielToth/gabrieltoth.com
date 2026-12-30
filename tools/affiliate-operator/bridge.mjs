import { createServer } from "node:http"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { loadSettings, registerPair, dataDirectory } from "./client.mjs"
import { PLATFORM_RULES, validatePair } from "./platforms.mjs"

const MAX_BODY_BYTES = 8192
const BRIDGE_HOST = "127.0.0.1"
const BRIDGE_PORT = 4317

// Attack matrix: 2,3,4,5,6,7,8,9,13,14,15,19,20
// SKIP: 1 — loopback bridge has no account session; it authenticates the
// exact extension Origin and then uses a server-side per-platform bearer token.
// SKIP: 10 — the separately owned queue API enforces platform rate limits.
// SKIP: 11 — no cookies or ambient session credentials are accepted.
// SKIP: 12 — API lease and mapping state belongs to the queue service.
// SKIP: 16 — no purchases, terms acceptance, credits, or enrollment occur here.
// SKIP: 17 — the queue service owns resource authorization and lease checks.
// SKIP: 18 — no filesystem paths or filenames are accepted.
// SKIP: 21 — no secret comparisons are performed in this bridge.

function readExtensionId(env) {
    const id = env.AFFILIATE_OPERATOR_EXTENSION_ID
    if (typeof id !== "string" || !/^[a-p]{32}$/u.test(id)) {
        throw new Error(
            "Set AFFILIATE_OPERATOR_EXTENSION_ID to the exact 32-character local extension ID"
        )
    }
    return id
}

function sendJson(response, status, body, extensionOrigin) {
    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Access-Control-Allow-Origin": extensionOrigin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        Vary: "Origin",
    })
    response.end(JSON.stringify(body))
}

function skipWhitespace(raw, index) {
    while (index < raw.length && /\s/u.test(raw[index])) index += 1
    return index
}

function stringEnd(raw, start) {
    let escaped = false
    for (let index = start + 1; index < raw.length; index += 1) {
        const character = raw[index]
        if (escaped) escaped = false
        else if (character === "\\") escaped = true
        else if (character === '"') return index + 1
    }
    return -1
}

function duplicateTopLevelKey(raw) {
    let index = skipWhitespace(raw, 0)
    if (raw[index] !== "{") return null
    index += 1
    const seen = new Set()
    while (index < raw.length) {
        index = skipWhitespace(raw, index)
        if (raw[index] === "}") return null
        if (raw[index] !== '"') return null
        const end = stringEnd(raw, index)
        if (end < 0) return null
        let key
        try {
            key = JSON.parse(raw.slice(index, end))
        } catch {
            return null
        }
        if (seen.has(key)) return key
        seen.add(key)
        index = skipWhitespace(raw, end)
        if (raw[index] !== ":") return null
        index = skipWhitespace(raw, index + 1)

        const valueStart = index
        let depth = 0
        let inString = false
        let escaped = false
        for (; index < raw.length; index += 1) {
            const character = raw[index]
            if (inString) {
                if (escaped) escaped = false
                else if (character === "\\") escaped = true
                else if (character === '"') inString = false
                continue
            }
            if (character === '"') inString = true
            else if (character === "{" || character === "[") depth += 1
            else if (character === "}" || character === "]") {
                if (depth === 0) break
                depth -= 1
            } else if (character === "," && depth === 0) break
        }
        if (index === valueStart) return null
        if (raw[index] === ",") index += 1
        else if (raw[index] === "}") return null
        else return null
    }
    return null
}

function readBody(request) {
    return new Promise((resolve, reject) => {
        const chunks = []
        let size = 0
        let tooLarge = false
        request.on("data", chunk => {
            size += chunk.length
            if (size > MAX_BODY_BYTES) {
                tooLarge = true
                chunks.length = 0
                return
            }
            if (!tooLarge) chunks.push(chunk)
        })
        request.on("end", () => {
            if (tooLarge) reject(new Error("body_too_large"))
            else resolve(Buffer.concat(chunks).toString("utf8"))
        })
        request.on("error", () => reject(new Error("body_read_failed")))
    })
}

export function createOperatorBridge({
    env = process.env,
    fetchImpl = fetch,
    dataDir = dataDirectory(env),
    onError = () => {},
    host = BRIDGE_HOST,
    port = BRIDGE_PORT,
} = {}) {
    const extensionOrigin = `chrome-extension://${readExtensionId(env)}`
    const server = createServer(async (request, response) => {
        if (
            request.headers.host !== `${host}:${request.socket.localPort}` ||
            (port !== 0 && request.socket.localPort !== port)
        ) {
            response.writeHead(403, { "Cache-Control": "no-store" }).end()
            return
        }
        if (request.headers.origin !== extensionOrigin) {
            response.writeHead(403, { "Cache-Control": "no-store" }).end()
            return
        }
        if (request.url !== "/affiliate-operator/submit") {
            sendJson(
                response,
                404,
                { ok: false, reason: "not_found" },
                extensionOrigin
            )
            return
        }
        if (request.method === "OPTIONS") {
            sendJson(response, 204, {}, extensionOrigin)
            return
        }
        if (request.method !== "POST") {
            sendJson(
                response,
                405,
                { ok: false, reason: "method_not_allowed" },
                extensionOrigin
            )
            return
        }
        if (
            !(request.headers["content-type"] || "")
                .toLowerCase()
                .startsWith("application/json")
        ) {
            sendJson(
                response,
                415,
                { ok: false, reason: "unsupported_media_type" },
                extensionOrigin
            )
            return
        }
        const declaredSize = Number(request.headers["content-length"] || 0)
        if (Number.isFinite(declaredSize) && declaredSize > MAX_BODY_BYTES) {
            sendJson(
                response,
                413,
                { ok: false, reason: "body_too_large" },
                extensionOrigin
            )
            return
        }

        let body
        try {
            const raw = await readBody(request)
            if (duplicateTopLevelKey(raw)) {
                sendJson(
                    response,
                    400,
                    { ok: false, reason: "duplicate_field" },
                    extensionOrigin
                )
                return
            }
            body = JSON.parse(raw)
        } catch (error) {
            sendJson(
                response,
                error.message === "body_too_large" ? 413 : 400,
                { ok: false, reason: "invalid_body" },
                extensionOrigin
            )
            return
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            sendJson(
                response,
                400,
                { ok: false, reason: "invalid_body" },
                extensionOrigin
            )
            return
        }
        const keys = Object.keys(body).sort()
        if (
            keys.join(",") !==
                "affiliateUrl,approved,platform,sourceUrl,termsReviewed" ||
            body.approved !== true ||
            body.termsReviewed !== true
        ) {
            sendJson(
                response,
                400,
                { ok: false, reason: "approval_required" },
                extensionOrigin
            )
            return
        }
        if (
            !PLATFORM_RULES[body.platform] ||
            !validatePair(body.platform, body.sourceUrl, body.affiliateUrl)
        ) {
            sendJson(
                response,
                400,
                { ok: false, reason: "invalid_pair" },
                extensionOrigin
            )
            return
        }

        try {
            const settings = await loadSettings(dataDir, env)
            await registerPair({
                ...settings,
                platform: body.platform,
                sourceUrl: body.sourceUrl,
                affiliateUrl: body.affiliateUrl,
                env,
                fetchImpl,
            })
            sendJson(
                response,
                200,
                { ok: true, status: "registered" },
                extensionOrigin
            )
        } catch {
            onError("The local bridge could not register the approved pair")
            sendJson(
                response,
                502,
                { ok: false, reason: "operator_api_unavailable" },
                extensionOrigin
            )
        }
    })

    return {
        server,
        listen() {
            return new Promise((resolve, reject) => {
                server.once("error", reject)
                server.listen(port, host, () => {
                    server.off("error", reject)
                    resolve(server)
                })
            })
        },
        close() {
            return new Promise((resolve, reject) =>
                server.close(error => (error ? reject(error) : resolve()))
            )
        },
    }
}

if (
    process.argv[1] &&
    fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
    try {
        const bridge = createOperatorBridge({
            onError: message => process.stderr.write(`${message}\n`),
        })
        await bridge.listen()
        process.stdout.write(
            `Affiliate operator bridge listening on http://${BRIDGE_HOST}:${BRIDGE_PORT}\n`
        )
    } catch (error) {
        process.stderr.write(`Bridge failed to start: ${error.message}\n`)
        process.exitCode = 1
    }
}
