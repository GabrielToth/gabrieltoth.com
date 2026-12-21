export function logAuthConfigLoadError(error: unknown): void {
    console.error("❌ Failed to load security configuration:", error)
}

export function logPasswordHashingError(
    message: string,
    detail?: Record<string, unknown>
): void {
    console.error(message, detail ?? {})
}

export function logPepperConfigurationError(message: string): void {
    console.error("❌ Pepper configuration error:", message)
}
