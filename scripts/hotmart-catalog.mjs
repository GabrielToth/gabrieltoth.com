#!/usr/bin/env node

import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const usage =
    "Usage: node scripts/hotmart-catalog.mjs <validate|normalize> <catalog.json>"
const [action, filePath] = process.argv.slice(2)

if (!new Set(["validate", "normalize"]).has(action) || !filePath) {
    process.stderr.write(`${usage}\n`)
    process.exitCode = 2
} else {
    try {
        const moduleUrl = pathToFileURL(resolve("src/lib/hotmart.ts"))
        const { loadHotmartOfferCatalog } = await import(moduleUrl.href)
        const source = await readFile(resolve(filePath), "utf8")
        const catalog = loadHotmartOfferCatalog(source)
        if (action === "validate") {
            process.stdout.write(
                `Valid catalog: ${catalog.products.length} products, ${catalog.products.reduce((total, product) => total + product.offers.length, 0)} offers\n`
            )
        } else {
            const normalized = {
                ...catalog,
                products: catalog.products.map(product => ({
                    ...product,
                    aliases: product.aliases.map(value => ({
                        value,
                        ownerVerified: true,
                    })),
                    offers: product.offers.map(offer => ({
                        ...offer,
                        aliases: offer.aliases.map(value => ({
                            value,
                            ownerVerified: true,
                        })),
                        links: offer.links.map(link => ({
                            ...link,
                            aliases: link.aliases.map(value => ({
                                value,
                                ownerVerified: true,
                            })),
                        })),
                    })),
                })),
            }
            process.stdout.write(`${JSON.stringify(normalized, null, 2)}\n`)
        }
    } catch (error) {
        process.stderr.write(
            `Catalog validation failed: ${error instanceof Error ? error.message : "invalid catalog"}\n`
        )
        process.exitCode = 1
    }
}
