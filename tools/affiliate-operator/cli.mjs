#!/usr/bin/env node
import { createInterface } from "node:readline/promises"
import { stdin, stdout } from "node:process"
import { basename } from "node:path"
import {
    claimRequest,
    dataDirectory,
    finishClaim,
    importCatalogFile,
    loadCatalog,
    loadSettings,
    registerPair,
    revokePair,
    saveSettings,
} from "./client.mjs"
import { automaticPartnerPlatforms } from "./partner-adapter.mjs"
import { runAutomaticWorkerOnce } from "./worker.mjs"
import { PLATFORMS } from "./platforms.mjs"

const CONFIRMATION = "I VERIFIED AND APPROVE"
const args = process.argv.slice(2)
const root = dataDirectory()

const confirm = async message => {
    if (!stdin.isTTY || !stdout.isTTY)
        throw new Error(
            "This action requires an interactive terminal for owner approval"
        )
    const readline = createInterface({ input: stdin, output: stdout })
    try {
        const answer = await readline.question(
            `${message}\nType ${CONFIRMATION} to continue: `
        )
        if (answer !== CONFIRMATION)
            throw new Error("Operator approval was not confirmed")
    } finally {
        readline.close()
    }
}

const usage = () => {
    stdout.write(`Affiliate Operator Toolkit (Node 24+)

Usage:
  node ${basename(import.meta.filename)} settings <approved-api-origin>
  node ${basename(import.meta.filename)} claim <platform>
  node ${basename(import.meta.filename)} complete <platform> <owner-issued-affiliate-url>
  node ${basename(import.meta.filename)} release|reject <platform>
  node ${basename(import.meta.filename)} register <platform> <exact-source-url> <owner-issued-affiliate-url>
  node ${basename(import.meta.filename)} revoke <platform> <exact-source-url>
  node ${basename(import.meta.filename)} catalog import <verified-json-file>
  node ${basename(import.meta.filename)} catalog list
  node ${basename(import.meta.filename)} catalog register <platform>
  node ${basename(import.meta.filename)} worker enable <aliexpress|shopee>
  node ${basename(import.meta.filename)} worker disable <aliexpress|shopee>
  node ${basename(import.meta.filename)} worker once <aliexpress|shopee>

Platforms: ${PLATFORMS.join(", ")}
Tokens are read from the per-platform AFFILIATE_OPERATOR_TOKEN_* environment variables.
`)
}

async function main() {
    const [command, ...rest] = args
    if (!command || command === "help" || command === "--help") return usage()

    if (command === "settings") {
        if (rest.length !== 1)
            throw new Error("Provide one approved API origin")
        await saveSettings(root, { apiOrigin: rest[0] })
        stdout.write(`Saved approved API origin in ${root}/settings.json\n`)
        return
    }

    if (command === "worker") {
        const [action, platform] = rest
        if (
            rest.length !== 2 ||
            !automaticPartnerPlatforms().includes(platform)
        ) {
            throw new Error(
                `Use worker enable|disable|once with: ${automaticPartnerPlatforms().join(" or ")}`
            )
        }
        const settings = await loadSettings(root)
        const enabled = new Set(settings.automaticPlatforms || [])
        if (action === "enable") {
            await confirm(
                `Enable unattended one-at-a-time generation for ${platform}, using the site's documented licensed partner API and its configured credentials. This allows worker once to claim a matching request and complete it from a fresh response. No marketplace page, account, form, terms, or purchase will be automated.`
            )
            enabled.add(platform)
            await saveSettings(root, {
                apiOrigin: settings.apiOrigin,
                automaticPlatforms: [...enabled].sort(),
            })
            stdout.write(`Automatic partner worker enabled for ${platform}.\n`)
            return
        }
        if (action === "disable") {
            enabled.delete(platform)
            await saveSettings(root, {
                apiOrigin: settings.apiOrigin,
                automaticPlatforms: [...enabled].sort(),
            })
            stdout.write(`Automatic partner worker disabled for ${platform}.\n`)
            return
        }
        if (action !== "once")
            throw new Error("Use worker enable, disable, or once")
        if (!enabled.has(platform)) {
            throw new Error(
                `Automatic generation is not explicitly enabled for ${platform}`
            )
        }

        const completed = await runAutomaticWorkerOnce({
            settings,
            platform,
            dataDir: root,
        })
        if (completed.status === "empty") {
            stdout.write(`No ${platform} requests are ready.\n`)
            return
        }
        stdout.write(
            `Completed fresh ${platform} request ${completed.id} for the exact claimed source.\n`
        )
        return
    }

    if (command === "catalog") {
        const [subcommand, ...values] = rest
        if (subcommand === "import" && values.length === 1) {
            const count = await importCatalogFile(root, values[0])
            stdout.write(
                `Imported ${count} verified catalog entries locally. Nothing was sent to the API.\n`
            )
            return
        }
        if (subcommand === "list" && values.length === 0) {
            const entries = await loadCatalog(root)
            for (const entry of entries) {
                stdout.write(
                    `${entry.platform}\t${entry.url}\t${entry.affiliateUrl}${entry.label ? `\t${entry.label}` : ""}\n`
                )
            }
            stdout.write(`${entries.length} entries\n`)
            return
        }
        if (subcommand === "register" && values.length === 1) {
            const [platform] = values
            const entries = (await loadCatalog(root)).filter(
                entry => entry.platform === platform
            )
            if (!entries.length)
                throw new Error("No catalog entries exist for this platform")
            await confirm(
                `Register ${entries.length} exact owner-issued pair(s) for ${platform}. Confirm you reviewed product identity, offer identity, eligibility, and platform terms. The API may accept some entries before a later failure.`
            )
            const settings = await loadSettings(root)
            let registered = 0
            for (const entry of entries) {
                await registerPair({
                    ...settings,
                    platform,
                    sourceUrl: entry.url,
                    affiliateUrl: entry.affiliateUrl,
                })
                registered += 1
            }
            stdout.write(
                `Registered ${registered} catalog entries for ${platform}.\n`
            )
            return
        }
        throw new Error(
            "Use catalog import <file>, catalog list, or catalog register <platform>"
        )
    }

    if (command === "claim" && rest.length === 1) {
        const [platform] = rest
        const settings = await loadSettings(root)
        const result = await claimRequest({
            ...settings,
            platform,
            dataDir: root,
        })
        if (result.status === "empty")
            stdout.write(`No ${platform} requests are ready.\n`)
        else
            stdout.write(
                `Claimed ${result.id} for ${platform}: ${result.url}\nLease token saved with owner-only permissions.\n`
            )
        return
    }

    if (["complete", "release", "reject"].includes(command)) {
        const [platform, affiliateUrl] = rest
        if (
            (command === "complete" && rest.length !== 2) ||
            (command !== "complete" && rest.length !== 1)
        ) {
            throw new Error(
                command === "complete"
                    ? "Provide platform and owner-issued affiliate URL"
                    : "Provide a platform"
            )
        }
        if (command === "complete") {
            await confirm(
                "Complete the active request only if this affiliate URL was issued for the exact claimed product/offer and you reviewed eligibility and terms."
            )
        }
        const settings = await loadSettings(root)
        const result = await finishClaim({
            ...settings,
            platform,
            action: command,
            affiliateUrl,
            dataDir: root,
        })
        stdout.write(
            `${result.action} completed for ${result.id} (${platform}).\n`
        )
        return
    }

    if (command === "register" && rest.length === 3) {
        const [platform, sourceUrl, affiliateUrl] = rest
        await confirm(
            "Register this exact source product/offer to the owner-issued affiliate URL only after checking eligibility and the platform terms."
        )
        const settings = await loadSettings(root)
        const pair = await registerPair({
            ...settings,
            platform,
            sourceUrl,
            affiliateUrl,
        })
        stdout.write(
            `Registered ${pair.platform} pair for ${pair.sourceUrl}.\n`
        )
        return
    }

    if (command === "revoke" && rest.length === 2) {
        const [platform, sourceUrl] = rest
        await confirm(
            "Revoke the existing exact product/offer mapping. This removes it from future resolution."
        )
        const settings = await loadSettings(root)
        const result = await revokePair({ ...settings, platform, sourceUrl })
        stdout.write(`Revoked ${result.platform} mapping for ${result.url}.\n`)
        return
    }

    throw new Error("Unknown command or invalid arguments")
}

main().catch(error => {
    process.stderr.write(
        `Error: ${error instanceof Error ? error.message : "Operator action failed"}\n`
    )
    process.exitCode = 1
})
