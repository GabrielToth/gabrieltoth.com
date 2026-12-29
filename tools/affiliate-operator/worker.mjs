import { claimRequest, finishClaim } from "./client.mjs"
import {
    automaticPartnerPlatforms,
    generatePartnerLink,
} from "./partner-adapter.mjs"

/** Run one explicitly enabled request through the documented partner adapter. */
export async function runAutomaticWorkerOnce({
    settings,
    platform,
    dataDir,
    env,
    fetchImpl = fetch,
    claim = claimRequest,
    finish = finishClaim,
    generate = generatePartnerLink,
}) {
    if (!settings?.automaticPlatforms?.includes(platform)) {
        throw new Error(
            `Automatic generation is not explicitly enabled for ${platform}`
        )
    }
    if (!automaticPartnerPlatforms().includes(platform)) {
        throw new Error(
            `No documented licensed partner adapter supports ${platform}`
        )
    }

    const current = await claim({
        ...settings,
        platform,
        dataDir,
        env,
        fetchImpl,
    })
    if (current.status === "empty") return current

    let pair
    try {
        pair = await generate({
            apiOrigin: settings.apiOrigin,
            platform,
            sourceUrl: current.url,
            approved: true,
            fetchImpl,
        })
        if (
            pair?.platform !== platform ||
            pair.sourceUrl !== current.url ||
            typeof pair.affiliateUrl !== "string"
        ) {
            throw new Error(
                "Partner adapter result does not match the exact claimed source"
            )
        }
    } catch (error) {
        try {
            await finish({
                ...settings,
                platform,
                action: "release",
                dataDir,
                env,
                fetchImpl,
            })
        } catch {
            // The owner-only local lease remains available for explicit release.
        }
        throw error
    }
    return finish({
        ...settings,
        platform,
        action: "complete",
        affiliateUrl: pair.affiliateUrl,
        dataDir,
        env,
        fetchImpl,
    })
}
