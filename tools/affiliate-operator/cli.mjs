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
    readLocalClaim,
    reviewLocalClaim,
    loadSettings,
    registerPair,
    revokePair,
    saveSettings,
} from "./client.mjs"
import { automaticPartnerPlatforms } from "./partner-adapter.mjs"
import { runAutomaticWorkerOnce } from "./worker.mjs"
import { PLATFORMS } from "./platforms.mjs"
import {
    loadFormConfig,
    loadFormAuthorization,
    openDedicatedChromiumProfile,
    openDedicatedLoginProfile,
    saveFormAuthorization,
    saveFormConfig,
} from "./form-adapter.mjs"
import {
    assertNoSavedFormClaim,
    notifyLocal,
    runFormWorkerOnce,
    waitForFormRequest,
} from "./form-worker.mjs"
import { readFile } from "node:fs/promises"

const CONFIRMATION = "I VERIFIED AND APPROVE"
const args = process.argv.slice(2)
const root = dataDirectory()

const ask = async (message, signal) => {
    if (signal?.aborted) {
        const error = new Error("Form wait was cancelled")
        error.name = "AbortError"
        throw error
    }
    const readline = createInterface({ input: stdin, output: stdout })
    try {
        return await new Promise((resolve, reject) => {
            const onAbort = () => {
                const error = new Error("Form wait was cancelled")
                error.name = "AbortError"
                readline.close()
                reject(error)
            }
            signal?.addEventListener("abort", onAbort, { once: true })
            readline
                .question(message)
                .then(answer => {
                    signal?.removeEventListener("abort", onAbort)
                    resolve(answer)
                })
                .catch(error => {
                    signal?.removeEventListener("abort", onAbort)
                    reject(error)
                })
        })
    } finally {
        readline.close()
    }
}

const confirm = async (message, { signal } = {}) => {
    if (!stdin.isTTY || !stdout.isTTY)
        throw new Error(
            "This action requires an interactive terminal for owner approval"
        )
    const answer = await ask(
        `${message}\nType ${CONFIRMATION} to continue: `,
        signal
    )
    if (answer !== CONFIRMATION)
        throw new Error("Operator approval was not confirmed")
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
  node ${basename(import.meta.filename)} form configure <mercado-livre|hotmart> <local-config.json>
  node ${basename(import.meta.filename)} form login <mercado-livre|hotmart>
  node ${basename(import.meta.filename)} form authorize <mercado-livre|hotmart> <exact-source-url>
  node ${basename(import.meta.filename)} form once <mercado-livre|hotmart>
  node ${basename(import.meta.filename)} form wait <mercado-livre|hotmart> [max-wait-seconds]
  node ${basename(import.meta.filename)} form review|release <mercado-livre|hotmart>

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

    if (command === "form") {
        const [action, platform, file] = rest
        if (!["mercado-livre", "hotmart"].includes(platform))
            throw new Error("Form actions support mercado-livre or hotmart")
        if (action === "configure" && rest.length === 3) {
            const config = JSON.parse(await readFile(file, "utf8"))
            const saved = await saveFormConfig(root, platform, config)
            stdout.write(
                `Saved the exact ${platform} generator origin, path, and selectors under ${root}/forms/.\n`
            )
            return saved
        }
        if (action === "login" && rest.length === 2) {
            const config = await loadFormConfig(root, platform)
            stdout.write(
                `Opening the dedicated local ${platform} profile. Sign in yourself, resolve any platform challenge manually, then close the browser window. The tool will not read credentials or cookies.\n`
            )
            await openDedicatedLoginProfile({
                dataDir: root,
                platform,
                url: `${config.origin}${config.path}`,
            })
            return
        }
        if (action === "authorize" && rest.length === 3) {
            const sourceUrl = file
            const config = await loadFormConfig(root, platform)
            if (!config.submit)
                throw new Error(
                    "Configure one exact submit selector and label before authorizing"
                )
            await confirm(
                `Authorize one form submission for ${platform} source ${sourceUrl} using owner ${config.ownerValue}, exact page ${config.origin}${config.path}, eligibility value ${config.eligibleValue}, and the single configured button label ${config.submit.label}. This authorization expires in 10 minutes and is consumed before the click.`
            )
            const authorization = await saveFormAuthorization(
                root,
                platform,
                sourceUrl,
                config
            )
            stdout.write(
                `Saved one-shot authorization for ${authorization.identity}; run form once to use it exactly once.\n`
            )
            return
        }
        if (action === "review" && rest.length === 2) {
            const claim = await readLocalClaim({ platform, dataDir: root })
            await confirm(
                `Review held request ${claim.id} for ${platform}. Confirm that you verified the signed-in owner and any required enrollment or producer approval manually in the official account, and no agreement was accepted by this tool.`
            )
            await reviewLocalClaim({ platform, dataDir: root })
            stdout.write(
                `Marked ${claim.id} reviewed. Run form once to continue.\n`
            )
            return
        }
        if (action === "release" && rest.length === 2) {
            const settings = await loadSettings(root)
            const result = await finishClaim({
                ...settings,
                platform,
                action: "release",
                dataDir: root,
            })
            stdout.write(`Released ${result.id} (${platform}).\n`)
            return
        }
        if (action === "once" && rest.length === 2) {
            const config = await loadFormConfig(root, platform)
            const authorization = await loadFormAuthorization(root, platform)
            const settings = await loadSettings(root)
            const open = () =>
                openDedicatedChromiumProfile({
                    dataDir: root,
                    platform,
                    url: `${config.origin}${config.path}`,
                })
            const result = await runFormWorkerOnce({
                settings,
                platform,
                dataDir: root,
                browser: open,
                loadAuthorization: async () => authorization,
                onClaimed: claim => {
                    notifyLocal(
                        `Pending request notification: ${claim.id} (${platform}) was claimed${authorization ? " for one-shot authorized processing" : " for local review"}.`,
                        {
                            write: text => stdout.write(text),
                            beep: stdout.isTTY,
                        }
                    )
                },
                confirm: authorization
                    ? undefined
                    : async ({ sourceUrl, identity }) => {
                          await confirm(
                              `Use the verified account and the configured ${platform} form for claimed source ${sourceUrl} (identity ${identity}). Only the exact source field will be filled; the platform form will not be submitted.`
                          )
                          return true
                      },
                waitForOperator: authorization
                    ? undefined
                    : async () => {
                          if (!stdin.isTTY || !stdout.isTTY)
                              throw new Error(
                                  "Form generation requires an interactive terminal"
                              )
                          const readline = createInterface({
                              input: stdin,
                              output: stdout,
                          })
                          try {
                              await readline.question(
                                  "Review the exact source and offer in Chromium, submit the official form yourself if eligible, then press Enter here.\n"
                              )
                          } finally {
                              readline.close()
                          }
                      },
            })
            if (result.status === "empty") {
                stdout.write(`No ${platform} requests are ready.\n`)
                return
            }
            if (result.status === "held") {
                notifyLocal(
                    `Local notification: request ${result.id} is on hold. ${result.reason}\nUse form review after manual approval, or form release.`,
                    { write: text => stdout.write(text), beep: stdout.isTTY }
                )
                return
            }
            notifyLocal(
                `Local notification: completed fresh ${platform} request ${result.id}.`,
                { write: text => stdout.write(text), beep: stdout.isTTY }
            )
            return
        }
        if (action === "wait" && (rest.length === 2 || rest.length === 3)) {
            const maxWaitSeconds = rest.length === 3 ? Number(rest[2]) : 300
            if (
                !Number.isInteger(maxWaitSeconds) ||
                maxWaitSeconds < 1 ||
                maxWaitSeconds > 3600
            ) {
                throw new Error(
                    "Maximum form wait must be an integer from 1 to 3600 seconds"
                )
            }
            const config = await loadFormConfig(root, platform)
            const authorization = await loadFormAuthorization(root, platform)
            await assertNoSavedFormClaim({
                platform,
                dataDir: root,
                readClaim: readLocalClaim,
            })
            const settings = await loadSettings(root)
            const controller = new AbortController()
            const onInterrupt = () => controller.abort()
            process.once("SIGINT", onInterrupt)
            process.once("SIGTERM", onInterrupt)
            try {
                const result = await waitForFormRequest({
                    maxWaitMs: maxWaitSeconds * 1000,
                    signal: controller.signal,
                    processOnce: ({ signal }) =>
                        runFormWorkerOnce({
                            settings,
                            platform,
                            dataDir: root,
                            signal,
                            browser: () =>
                                openDedicatedChromiumProfile({
                                    dataDir: root,
                                    platform,
                                    url: `${config.origin}${config.path}`,
                                }),
                            loadAuthorization: async () => authorization,
                            onClaimed: claim => {
                                notifyLocal(
                                    `Pending request notification: ${claim.id} (${platform}) was claimed${authorization ? " for one-shot authorized processing" : " for local review"}.`,
                                    {
                                        write: text => stdout.write(text),
                                        beep: stdout.isTTY,
                                    }
                                )
                            },
                            confirm: authorization
                                ? undefined
                                : async ({ sourceUrl, identity, signal }) => {
                                      await confirm(
                                          `Use the verified account and the configured ${platform} form for claimed source ${sourceUrl} (identity ${identity}). Only the exact source field will be filled; the platform form will not be submitted.`,
                                          { signal }
                                      )
                                      return true
                                  },
                            waitForOperator: authorization
                                ? undefined
                                : async ({ signal }) => {
                                      if (!stdin.isTTY || !stdout.isTTY)
                                          throw new Error(
                                              "Form generation requires an interactive terminal"
                                          )
                                      await ask(
                                          "Review the exact source and offer in Chromium, submit the official form yourself if eligible, then press Enter here.\n",
                                          signal
                                      )
                                  },
                        }),
                })
                if (result.status === "timeout") {
                    stdout.write(
                        `No ${platform} request arrived before the wait ended.\n`
                    )
                    return
                }
                if (result.status === "cancelled") {
                    stdout.write(`Form wait cancelled.\n`)
                    return
                }
                if (result.status === "empty")
                    throw new Error("Form wait ended unexpectedly")
                if (result.status === "held") {
                    notifyLocal(
                        `Local notification: request ${result.id} is on hold. ${result.reason}\nUse form review after manual approval, or form release.`,
                        {
                            write: text => stdout.write(text),
                            beep: stdout.isTTY,
                        }
                    )
                    return
                }
                notifyLocal(
                    `Local notification: completed fresh ${platform} request ${result.id}.`,
                    { write: text => stdout.write(text), beep: stdout.isTTY }
                )
                return
            } finally {
                process.removeListener("SIGINT", onInterrupt)
                process.removeListener("SIGTERM", onInterrupt)
            }
        }
        throw new Error(
            "Use form configure <platform> <file>, form login|once|wait|review|release <platform>, or form authorize <platform> <exact-source-url>"
        )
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
