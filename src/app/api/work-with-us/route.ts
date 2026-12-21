import { notifyError, notifyJobApplication } from "@/lib/discord"
import { basicFirewall, getClientIp } from "@/lib/firewall"
import { buildClientKey, rateLimitByKey } from "@/lib/rate-limit"
import { locales, type Locale } from "@/lib/i18n"
import { NextRequest, NextResponse } from "next/server"

/**
 * POST /api/work-with-us
 *
 * Receives job applications from the Work With Us page.
 * Validates input, rate limits, filters spam, and notifies via Discord.
 *
 * Body (JSON):
 * - name: string (required, max 200)
 * - email: string (required, valid email, max 200)
 * - position: string (required, one of the allowed position ids)
 * - portfolio: string (optional, max 500)
 * - message: string (required, max 2000)
 * - locale: string (required, supported locale)
 */

interface ApplicationData {
    name: string
    email: string
    position: string
    portfolio?: string
    rate: string
    message: string
    locale: string
}

const ALLOWED_POSITIONS = [
    "short-video-editor",
    "long-video-editor",
    "thumbnail-designer",
    "social-media-manager",
]

const MAX_LENGTHS = {
    name: 200,
    email: 200,
    portfolio: 500,
    rate: 200,
    message: 2000,
}

const messages: Record<string, Record<string, string>> = {
    missingFields: {
        "pt-BR": "Todos os campos obrigatórios devem ser preenchidos",
        es: "Todos los campos obligatorios deben completarse",
        de: "Alle Pflichtfelder müssen ausgefüllt werden",
        fr: "Tous les champs obligatoires doivent être remplis",
        en: "All required fields must be filled",
    },
    invalidEmail: {
        "pt-BR": "E-mail inválido",
        es: "Correo electrónico inválido",
        de: "Ungültige E-Mail",
        fr: "E-mail invalide",
        en: "Invalid email",
    },
    invalidPosition: {
        "pt-BR": "Vaga inválida",
        es: "Vacante inválida",
        de: "Ungültige Stelle",
        fr: "Poste invalide",
        en: "Invalid position",
    },
    spamDetected: {
        "pt-BR": "Conteúdo suspeito detectado",
        es: "Contenido sospechoso detectado",
        de: "Verdächtiger Inhalt erkannt",
        fr: "Contenu suspect détecté",
        en: "Suspicious content detected",
    },
    sentSuccess: {
        "pt-BR": "Candidatura enviada com sucesso!",
        es: "¡Postulación enviada con éxito!",
        de: "Bewerbung erfolgreich gesendet!",
        fr: "Candidature envoyée avec succès !",
        en: "Application sent successfully!",
    },
}

function msg(key: string, locale: string): string {
    return messages[key]?.[locale] ?? messages[key]?.en ?? key
}

const SPAM_PATTERNS = [
    /crypto/i,
    /bitcoin/i,
    /investment/i,
    /casino/i,
    /viagra/i,
    /lottery/i,
    /click here/i,
]

function containsSpam(text: string): boolean {
    return SPAM_PATTERNS.some(pattern => pattern.test(text))
}

function validateEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

export async function POST(request: NextRequest) {
    try {
        const clientIP = getClientIp(request)
        const userAgent = request.headers.get("user-agent") || ""

        const fw = basicFirewall(request, [
            "https://www.gabrieltoth.com",
            "https://www.gabrieltoth.com",
        ])
        if (!fw.ok) {
            await notifyError({
                type: "FIREWALL_BLOCK",
                message: fw.reason || "BLOCKED",
            })
            return NextResponse.json({ message: "Forbidden" }, { status: 403 })
        }

        const key = buildClientKey({
            ip: clientIP,
            path: "/api/work-with-us",
            userAgent,
        })
        const rl = await rateLimitByKey(key)
        if (!rl.success) {
            return NextResponse.json(
                {
                    message: "Too many requests. Please try again later.",
                    error: "RATE_LIMITED",
                },
                { status: 429 }
            )
        }

        const contentType = request.headers.get("content-type") || ""
        if (!contentType.includes("application/json")) {
            return NextResponse.json(
                {
                    message: "Unsupported content type",
                    error: "BAD_CONTENT_TYPE",
                },
                { status: 415 }
            )
        }

        let parsed: unknown
        try {
            parsed = await request.json()
        } catch {
            return NextResponse.json(
                { message: "Invalid JSON body", error: "INVALID_JSON" },
                { status: 400 }
            )
        }

        if (!isPlainObject(parsed)) {
            return NextResponse.json(
                { message: "Invalid request body", error: "INVALID_BODY" },
                { status: 400 }
            )
        }

        const allowedKeys = [
            "name",
            "email",
            "position",
            "portfolio",
            "rate",
            "message",
            "locale",
        ]
        const extraKeys = Object.keys(parsed).filter(
            k => !allowedKeys.includes(k)
        )
        if (extraKeys.length > 0) {
            return NextResponse.json(
                { message: "Unexpected fields", error: "EXTRA_FIELDS" },
                { status: 400 }
            )
        }

        const data = parsed as unknown as ApplicationData
        const locale: string = locales.includes(data.locale as Locale)
            ? data.locale
            : "en"

        const name = typeof data.name === "string" ? data.name.trim() : ""
        const email = typeof data.email === "string" ? data.email.trim() : ""
        const position =
            typeof data.position === "string" ? data.position.trim() : ""
        const portfolio =
            typeof data.portfolio === "string" ? data.portfolio.trim() : ""
        const rate = typeof data.rate === "string" ? data.rate.trim() : ""
        const message =
            typeof data.message === "string" ? data.message.trim() : ""

        if (!name || !email || !position || !portfolio || !rate || !message) {
            return NextResponse.json(
                {
                    message: msg("missingFields", locale),
                    error: "MISSING_FIELDS",
                },
                { status: 400 }
            )
        }

        if (
            name.length > MAX_LENGTHS.name ||
            email.length > MAX_LENGTHS.email ||
            portfolio.length > MAX_LENGTHS.portfolio ||
            rate.length > MAX_LENGTHS.rate ||
            message.length > MAX_LENGTHS.message
        ) {
            return NextResponse.json(
                {
                    message: msg("missingFields", locale),
                    error: "FIELD_TOO_LONG",
                },
                { status: 400 }
            )
        }

        if (!validateEmail(email)) {
            return NextResponse.json(
                {
                    message: msg("invalidEmail", locale),
                    error: "INVALID_EMAIL",
                },
                { status: 400 }
            )
        }

        if (!ALLOWED_POSITIONS.includes(position)) {
            return NextResponse.json(
                {
                    message: msg("invalidPosition", locale),
                    error: "INVALID_POSITION",
                },
                { status: 400 }
            )
        }

        const fullText =
            `${name} ${email} ${portfolio} ${message}`.toLowerCase()
        if (containsSpam(fullText)) {
            return NextResponse.json(
                {
                    message: msg("spamDetected", locale),
                    error: "SPAM_DETECTED",
                },
                { status: 400 }
            )
        }

        try {
            await notifyJobApplication({
                name,
                email: email.toLowerCase(),
                position,
                portfolio,
                rate,
                message,
                locale,
                ip: clientIP,
            })
        } catch (e) {
            console.error("Discord notification failed:", e)
        }

        return NextResponse.json(
            { message: msg("sentSuccess", locale), success: true },
            { status: 200 }
        )
    } catch (error) {
        console.error("Work-with-us API error:", error)
        await notifyError({
            type: "WORK_WITH_US_API_ERROR",
            message: error instanceof Error ? error.message : String(error),
        })
        return NextResponse.json(
            { message: "Internal server error", error: "INTERNAL_ERROR" },
            { status: 500 }
        )
    }
}

export async function GET() {
    return NextResponse.json(
        { message: "Method not allowed", error: "METHOD_NOT_ALLOWED" },
        { status: 405 }
    )
}
