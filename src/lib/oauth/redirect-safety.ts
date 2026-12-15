/**
 * Helpers to keep OAuth callback redirects on-site and locale-safe.
 *
 * OAuth providers echo data that originated from the browser (locale,
 * redirectTo). Treat every value as untrusted: only allow same-origin
 * relative paths and a known set of locales.
 */

export const SUPPORTED_OAUTH_LOCALES = [
    "en",
    "pt-BR",
    "es",
    "de",
    "fr",
] as const

export type OAuthLocale = (typeof SUPPORTED_OAUTH_LOCALES)[number]

export const DEFAULT_OAUTH_LOCALE: OAuthLocale = "pt-BR"

/**
 * Return a locale that exists in `src/i18n`, otherwise the default one.
 */
export function resolveOAuthLocale(value: unknown): OAuthLocale {
    if (typeof value === "string") {
        const match = SUPPORTED_OAUTH_LOCALES.find(locale => locale === value)
        if (match) {
            return match
        }
    }
    return DEFAULT_OAUTH_LOCALE
}

/**
 * Accept only same-origin absolute paths. Rejects schemes, protocol-relative
 * URLs (`//evil.com`), backslash tricks and control characters that browsers
 * may normalise into an external navigation.
 */
export function sanitizeRedirectPath(value: unknown): string | null {
    if (typeof value !== "string") {
        return null
    }

    const candidate = value.trim()
    if (!candidate || candidate.length > 2048) {
        return null
    }

    // Reject control chars and whitespace that URL parsers may strip.
    for (const char of candidate) {
        const codePoint = char.codePointAt(0)
        if (
            codePoint !== undefined &&
            (codePoint <= 0x1f || codePoint === 0x7f)
        ) {
            return null
        }
        if (/\s/.test(char) || char === "\\") {
            return null
        }
    }

    if (!candidate.startsWith("/") || candidate.startsWith("//")) {
        return null
    }

    // Reject encoded protocol-relative values such as /%2F%2Fevil.com
    if (/^\/%2f/i.test(candidate)) {
        return null
    }

    return candidate
}
