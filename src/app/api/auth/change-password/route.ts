import { comparePassword, hashPassword } from "@/lib/auth/password-hashing"
import { validatePasswordInput } from "@/lib/auth/password-security/password-input-validation"
import { getSessionFromCookie } from "@/lib/auth/session"
import { validateCSRFToken } from "@/lib/auth/csrf-validator"
import { getAdminClient } from "@/lib/supabase/server"
import { NextRequest, NextResponse } from "next/server"

/**
 * POST /api/auth/change-password
 * Set an initial password or change an existing password for the authenticated user.
 * Attack matrix: 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,18,20,21
 * SKIP: 17 (identity is derived only from the authenticated session)
 * SKIP: 19 (strict field allowlist rejects mass assignment)
 * SKIP: 20 (route never fetches caller-supplied URLs)
 * SKIP: 18 (no paths or filenames are accepted)
 */
export async function POST(request: NextRequest) {
    const failure = () =>
        NextResponse.json(
            { success: false, error: "Unable to update password" },
            { status: 400 }
        )
    try {
        if (
            !(request.headers.get("content-type") || "")
                .toLowerCase()
                .startsWith("application/json")
        )
            return failure()
        const session = await getSessionFromCookie(request)
        if (!session)
            return NextResponse.json(
                { success: false, error: "Unauthorized" },
                { status: 401 }
            )
        const csrfToken = request.headers.get("x-csrf-token")
        if (!csrfToken || !(await validateCSRFToken(csrfToken)))
            return NextResponse.json(
                { success: false, error: "Invalid request" },
                { status: 403 }
            )
        const body: unknown = await request.json()
        if (!body || typeof body !== "object" || Array.isArray(body))
            return failure()
        const values = body as Record<string, unknown>
        if (
            Object.keys(values).some(
                key => !["currentPassword", "newPassword"].includes(key)
            )
        )
            return failure()
        const { currentPassword, newPassword } = values
        if (
            typeof newPassword !== "string" ||
            !validatePasswordInput(newPassword).valid
        )
            return failure()
        if (
            currentPassword !== undefined &&
            typeof currentPassword !== "string"
        )
            return failure()
        const db = getAdminClient()
        const { data: user, error: lookupError } = await db
            .from("users")
            .select("password_hash")
            .eq("id", session.user_id)
            .single()
        if (lookupError || !user) return failure()
        if (user.password_hash) {
            if (
                typeof currentPassword !== "string" ||
                currentPassword.length > 1024 ||
                !(await comparePassword(currentPassword, user.password_hash))
            )
                return failure()
        } else if (currentPassword !== undefined && currentPassword !== "")
            return failure()
        const passwordHash = await hashPassword(newPassword)
        const { data: updated, error } = await db
            .from("users")
            .update({
                password_hash: passwordHash,
                password_algorithm: "argon2id",
                updated_at: new Date().toISOString(),
            })
            .eq("id", session.user_id)
            .is("password_hash", user.password_hash)
            .select("id")
            .maybeSingle()
        if (error || !updated) return failure()
        // Atomic compare-and-set prevents concurrent password-change races.
        return NextResponse.json({ success: true })
    } catch {
        return failure()
    }
}
