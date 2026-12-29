import { validatePair } from "../validation.mjs"

const BRIDGE_URL = "http://127.0.0.1:4317/affiliate-operator/submit"

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "affiliate-operator.register") return undefined

    void (async () => {
        const settings = await chrome.storage.local.get(["enabled"])
        if (settings.enabled !== true) {
            sendResponse({ ok: false, reason: "extension_disabled" })
            return
        }
        if (message.approved !== true || message.termsReviewed !== true) {
            sendResponse({ ok: false, reason: "human_approval_required" })
            return
        }
        const pair = validatePair(
            message.platform,
            message.sourceUrl,
            message.affiliateUrl
        )
        if (!pair) {
            sendResponse({
                ok: false,
                reason: "invalid_or_cross_platform_pair",
            })
            return
        }

        try {
            const response = await fetch(BRIDGE_URL, {
                method: "POST",
                credentials: "omit",
                redirect: "error",
                cache: "no-store",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    platform: pair.platform,
                    sourceUrl: pair.sourceUrl,
                    affiliateUrl: pair.affiliateUrl,
                    approved: true,
                    termsReviewed: true,
                }),
                signal: AbortSignal.timeout(10_000),
            })
            if (!response.ok) {
                sendResponse({
                    ok: false,
                    reason: `bridge_http_${response.status}`,
                })
                return
            }
            const result = await response.json()
            sendResponse({
                ok: result?.ok === true,
                reason: result?.ok === true ? undefined : "bridge_rejected",
            })
        } catch {
            sendResponse({ ok: false, reason: "local_bridge_unavailable" })
        }
    })()
    return true
})
