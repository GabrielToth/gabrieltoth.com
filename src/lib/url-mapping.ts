import { type Locale } from "@/lib/i18n"

// URL mapping for each locale
const urlMapping: Record<Locale, Record<string, string>> = {
    en: {
        "about-me": "about-me",
        "channel-management": "channel-management",
        editors: "editors",
        "pc-optimization": "pc-optimization",
        "amazon-affiliate": "affiliates",
        "privacy-policy": "privacy-policy",
        "terms-of-service": "terms-of-service",
        login: "login",
        register: "register",
        payments: "payments",
        services: "services",
        minecraft: "minecraft",
        "minecraft-modpacks": "minecraft/modpacks",
        "minecraft-mods": "minecraft/mods",
        "minecraft-plugins": "minecraft/plugins",
        "minecraft-contributions": "minecraft/contributions",
        "work-with-us": "work-with-us",
    },
    "pt-BR": {
        "about-me": "quem-sou-eu",
        "channel-management": "gerenciamento-de-canais",
        editors: "editores",
        "pc-optimization": "otimizacao-de-pc",
        "amazon-affiliate": "afiliados",
        "privacy-policy": "politica-de-privacidade",
        "terms-of-service": "termos-de-servico",
        login: "entrar",
        register: "registrar",
        payments: "pagamentos",
        services: "servicos",
        minecraft: "minecraft",
        "minecraft-modpacks": "minecraft/modpacks",
        "minecraft-mods": "minecraft/mods",
        "minecraft-plugins": "minecraft/plugins",
        "minecraft-contributions": "minecraft/contribuicoes",
        "work-with-us": "trabalhe-conosco",
    },
    es: {
        "about-me": "acerca-de-mi",
        "channel-management": "gestion-de-canales",
        editors: "editores",
        "pc-optimization": "optimizacion-de-pc",
        "amazon-affiliate": "afiliados",
        "privacy-policy": "politica-de-privacidad",
        "terms-of-service": "terminos-de-servicio",
        login: "iniciar-sesion",
        register: "registrarse",
        payments: "pagos",
        services: "servicios",
        minecraft: "minecraft",
        "minecraft-modpacks": "minecraft/modpacks",
        "minecraft-mods": "minecraft/mods",
        "minecraft-plugins": "minecraft/plugins",
        "minecraft-contributions": "minecraft/contribuciones",
        "work-with-us": "trabaja-con-nosotros",
    },
    de: {
        "about-me": "uber-mich",
        "channel-management": "kanalverwaltung",
        editors: "editoren",
        "pc-optimization": "pc-optimierung",
        "amazon-affiliate": "partner",
        "privacy-policy": "datenschutzrichtlinie",
        "terms-of-service": "nutzungsbedingungen",
        login: "anmelden",
        register: "registrieren",
        payments: "zahlungen",
        services: "dienstleistungen",
        minecraft: "minecraft",
        "minecraft-modpacks": "minecraft/modpacks",
        "minecraft-mods": "minecraft/mods",
        "minecraft-plugins": "minecraft/plugins",
        "minecraft-contributions": "minecraft/beitrage",
        "work-with-us": "arbeite-mit-uns",
    },
    fr: {
        "about-me": "a-propos-de-moi",
        "channel-management": "gestion-de-chaine",
        editors: "editeurs",
        "pc-optimization": "optimisation-de-pc",
        "amazon-affiliate": "affiliation",
        "privacy-policy": "politique-de-confidentialite",
        "terms-of-service": "conditions-d-utilisation",
        login: "connexion",
        register: "s-inscrire",
        payments: "paiements",
        services: "services",
        minecraft: "minecraft",
        "minecraft-modpacks": "minecraft/modpacks",
        "minecraft-mods": "minecraft/mods",
        "minecraft-plugins": "minecraft/plugins",
        "minecraft-contributions": "minecraft/contributions",
        "work-with-us": "travaillez-avec-nous",
    },
}

/**
 * Get the localized URL slug for a given key and locale
 * @param key - The English URL key (e.g., "channel-management")
 * @param locale - The target locale
 * @returns The localized URL slug
 */
export function getLocalizedUrl(key: string, locale: Locale): string {
    return urlMapping[locale]?.[key] || key
}

/**
 * Get the full localized path for a given key and locale
 * @param key - The English URL key (e.g., "channel-management")
 * @param locale - The target locale
 * @returns The full localized path (e.g., "/pt-BR/gerenciamento-de-canais")
 */
export function getLocalizedPath(key: string, locale: Locale): string {
    const slug = getLocalizedUrl(key, locale)
    return `/${locale}/${slug}`
}

/**
 * Legacy slug aliases — old URLs that should redirect to the new canonical slug.
 * Maps old slug → new slug (per-locale where applicable).
 */
const legacySlugAliases: Record<string, string> = {
    // English
    "amazon-affiliate": "affiliates",
    // Portuguese
    "afiliados-amazon": "afiliados",
    // Spanish (shares pt-BR slug)
    // German
    "amazon-partner": "partner",
    // French
    "affiliation-amazon": "affiliation",
}

/**
 * Reverse lookup: find the route key for a given path or slug
 * @param pathOrSlug - Path or slug (e.g., "/editores", "otimizacao-de-pc")
 * @returns The base route key (e.g., "editors", "pc-optimization")
 */
export function getRouteKeyFromPath(pathOrSlug: string): string {
    const cleanPath = pathOrSlug.replace(/^\/|\/$/g, "")
    if (!cleanPath) return ""

    // Check if cleanPath is a legacy alias — resolve to the new slug first
    const resolvedPath = legacySlugAliases[cleanPath] || cleanPath

    // Check if resolvedPath matches any key directly in en
    if (urlMapping.en[resolvedPath]) return resolvedPath

    // Check across all locales for a matching translated slug
    for (const locale of Object.keys(urlMapping) as Locale[]) {
        for (const [key, slug] of Object.entries(urlMapping[locale])) {
            if (slug === resolvedPath) {
                return key
            }
        }
    }
    return resolvedPath
}
