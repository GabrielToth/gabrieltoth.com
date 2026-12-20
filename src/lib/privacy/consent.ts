export const PRIVACY_CONSENT_STORAGE_KEY = "privacy_consent_v1"
export const PRIVACY_CONSENT_UPDATED_EVENT = "privacy-consent-updated"
export const OPEN_COOKIE_PREFERENCES_EVENT = "open-cookie-preferences"

export interface PrivacyConsentState {
    essential: true
    analytics: boolean
    updatedAt: string
}

export function getStoredPrivacyConsent(): PrivacyConsentState | null {
    if (typeof window === "undefined") {
        return null
    }
    try {
        const raw = window.localStorage.getItem(PRIVACY_CONSENT_STORAGE_KEY)
        if (!raw) {
            return null
        }
        const parsed = JSON.parse(raw) as Partial<PrivacyConsentState>
        if (typeof parsed.analytics !== "boolean") {
            return null
        }
        return {
            essential: true,
            analytics: parsed.analytics,
            updatedAt:
                typeof parsed.updatedAt === "string"
                    ? parsed.updatedAt
                    : new Date().toISOString(),
        }
    } catch {
        return null
    }
}

export function savePrivacyConsent(analytics: boolean): PrivacyConsentState {
    const state: PrivacyConsentState = {
        essential: true,
        analytics,
        updatedAt: new Date().toISOString(),
    }
    if (typeof window !== "undefined") {
        try {
            window.localStorage.setItem(
                PRIVACY_CONSENT_STORAGE_KEY,
                JSON.stringify(state)
            )
            window.dispatchEvent(
                new CustomEvent(PRIVACY_CONSENT_UPDATED_EVENT, {
                    detail: state,
                })
            )
        } catch {
            // Ignore storage errors in restricted browsing modes
        }
    }
    return state
}

export function openCookiePreferences(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(OPEN_COOKIE_PREFERENCES_EVENT))
    }
}
