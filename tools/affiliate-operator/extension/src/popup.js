import {
    isOfficialOperatorPage,
    validatePair,
    validateSourceUrl,
} from "../validation.mjs"

const element = id => document.getElementById(id)
const state = { enabled: false }

async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    return tab || null
}

async function refresh() {
    const settings = await chrome.storage.local.get(["enabled"])
    state.enabled = settings.enabled === true
    element("enabled").checked = state.enabled
    element("useCurrent").disabled = !state.enabled
    element("fillField").disabled = !state.enabled
    element("register").disabled = !state.enabled
    element("status").textContent = state.enabled
        ? "Enabled for manual, user-triggered actions. No background activity is running."
        : "Disabled. Nothing runs automatically."
}

element("enabled").addEventListener("change", async event => {
    await chrome.storage.local.set({ enabled: event.target.checked === true })
    await refresh()
})

element("useCurrent").addEventListener("click", async () => {
    const tab = await activeTab()
    if (!state.enabled || !tab?.url || !isOfficialOperatorPage(tab.url)) {
        element("status").textContent =
            "Blocked: current tab is not an allowlisted official page."
        return
    }
    element("sourceUrl").value = tab.url
    element("status").textContent =
        "Copied only the current tab URL. Review it before continuing."
})

element("fillField").addEventListener("click", async () => {
    const source = validateSourceUrl(element("sourceUrl").value)
    const tab = await activeTab()
    if (
        !state.enabled ||
        !source ||
        !tab?.id ||
        !tab.url ||
        !isOfficialOperatorPage(tab.url)
    ) {
        element("status").textContent =
            "Blocked: enable the assistant, enter a valid source URL, and open an official platform page."
        return
    }
    if (
        !confirm(
            "I have reviewed this official page and current terms. Fill only the currently focused field with the exact source URL? No form will be submitted."
        )
    )
        return

    try {
        const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            args: [source.url],
            func: sourceUrl => {
                const host = location.hostname.toLowerCase()
                const blockedPaths = [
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
                if (
                    blockedPaths.some(path =>
                        location.pathname.toLowerCase().includes(path)
                    )
                )
                    return {
                        ok: false,
                        reason: "login_challenge_checkout_or_terms_page",
                    }
                if (
                    document.querySelector(
                        "input[type='password'], iframe[src*='captcha'], iframe[src*='challenge'], #challenge-form"
                    )
                )
                    return { ok: false, reason: "login_or_challenge_detected" }
                const onMercadoLivre =
                    host === "mercadolivre.com.br" ||
                    host.endsWith(".mercadolivre.com.br") ||
                    host === "mercadolivre.com" ||
                    host.endsWith(".mercadolivre.com")
                const onHotmart = [
                    "hotmart.com",
                    "www.hotmart.com",
                    "app.hotmart.com",
                    "pay.hotmart.com",
                ].includes(host)
                if (
                    location.protocol !== "https:" ||
                    (!onMercadoLivre && !onHotmart)
                )
                    return { ok: false, reason: "untrusted_page" }
                const target = document.activeElement
                if (
                    !(
                        target instanceof HTMLInputElement ||
                        target instanceof HTMLTextAreaElement
                    )
                )
                    return { ok: false, reason: "focus_a_text_field_first" }
                if (
                    target.disabled ||
                    target.readOnly ||
                    (target instanceof HTMLInputElement &&
                        [
                            "password",
                            "hidden",
                            "file",
                            "submit",
                            "button",
                        ].includes(target.type))
                )
                    return { ok: false, reason: "focused_field_not_editable" }
                const setter =
                    target instanceof HTMLInputElement
                        ? Object.getOwnPropertyDescriptor(
                              HTMLInputElement.prototype,
                              "value"
                          )?.set
                        : Object.getOwnPropertyDescriptor(
                              HTMLTextAreaElement.prototype,
                              "value"
                          )?.set
                if (!setter) return { ok: false, reason: "field_not_supported" }
                setter.call(target, sourceUrl)
                target.dispatchEvent(new Event("input", { bubbles: true }))
                target.dispatchEvent(new Event("change", { bubbles: true }))
                return { ok: true }
            },
        })
        element("status").textContent = result?.result?.ok
            ? "Filled the focused field. Review the official page and submit its form yourself if appropriate."
            : `Blocked: ${result?.result?.reason || "page check failed"}.`
    } catch {
        element("status").textContent =
            "Could not access the focused field. Recheck the page and try manually."
    }
})

element("register").addEventListener("click", async () => {
    const sourceUrl = element("sourceUrl").value
    const affiliateUrl = element("affiliateUrl").value
    const source = validateSourceUrl(sourceUrl)
    if (
        !state.enabled ||
        !source ||
        !validatePair(source.platform, sourceUrl, affiliateUrl)
    ) {
        element("status").textContent =
            "Blocked: source and result must be valid HTTPS URLs from the same supported platform."
        return
    }
    const eligible = element("eligible").checked
    const termsReviewed = element("terms").checked
    if (!eligible || !termsReviewed) {
        element("status").textContent =
            "Blocked: check eligibility and review the current platform terms first."
        return
    }
    if (
        !confirm(
            "Confirm that this exact affiliate URL was already issued for this product or offer and that you reviewed eligibility and current terms. The extension will register the mapping only; it will not accept terms or submit a platform form."
        )
    )
        return

    try {
        const result = await chrome.runtime.sendMessage({
            type: "affiliate-operator.register",
            platform: source.platform,
            sourceUrl: source.url,
            affiliateUrl,
            approved: true,
            termsReviewed: true,
        })
        element("status").textContent = result?.ok
            ? "Registered through the local bridge. Verify it in the operator queue."
            : `Blocked: ${result?.reason || "operator registration failed"}.`
    } catch {
        element("status").textContent =
            "Local bridge unavailable. No platform form was submitted."
    }
})

void refresh()
