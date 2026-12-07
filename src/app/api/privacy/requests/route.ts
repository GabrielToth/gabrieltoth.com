import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "@/lib/auth/get-server-session"
import { validateCsrfFromRequest } from "@/lib/middleware/api-csrf-middleware"
import { db } from "@/lib/db"
import { validateCreateInput } from "@/lib/privacy/validation"

/** Lists or creates privacy requests for the authenticated data subject. */
export async function GET(request: NextRequest) {
    const session = await getServerSession(request)
    if (!session?.user?.id)
        return NextResponse.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
        )
    const result = await db.query(
        'SELECT id, type, status, platform, reason, created_at AS "createdAt", updated_at AS "updatedAt", completed_at AS "completedAt" FROM privacy_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
        [session.user.id]
    )
    return NextResponse.json({ success: true, data: result.rows })
}

export async function POST(request: NextRequest) {
    const session = await getServerSession(request)
    if (!session?.user?.id)
        return NextResponse.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
        )
    if (!(await validateCsrfFromRequest(request)).valid)
        return NextResponse.json(
            { success: false, error: "Invalid CSRF token" },
            { status: 403 }
        )
    if (
        !request.headers
            .get("content-type")
            ?.toLowerCase()
            .startsWith("application/json")
    )
        return NextResponse.json(
            { success: false, error: "Content-Type must be application/json" },
            { status: 415 }
        )
    let body: unknown
    try {
        body = await request.json()
    } catch {
        return NextResponse.json(
            { success: false, error: "Invalid JSON body" },
            { status: 400 }
        )
    }
    const validated = validateCreateInput(body)
    if (!validated.ok)
        return NextResponse.json(
            { success: false, error: validated.error },
            { status: 400 }
        )
    const { type, platform, reason } = validated.value
    if (type === "revoke_platform" && !platform)
        return NextResponse.json(
            { success: false, error: "Platform is required" },
            { status: 400 }
        )
    const result = await db.transaction(async client => {
        const inserted = await client.query(
            'INSERT INTO privacy_requests (user_id, type, platform, reason) VALUES ($1, $2, $3, $4) RETURNING id, type, status, platform, reason, created_at AS "createdAt"',
            [session.user.id, type, platform, reason]
        )
        if (type === "erasure")
            await client.query(
                "UPDATE users SET deletion_requested_at = NOW(), deletion_scheduled_at = NOW() + INTERVAL '30 days' WHERE id = $1",
                [session.user.id]
            )
        return inserted
    })
    return NextResponse.json(
        { success: true, data: result.rows[0] },
        { status: 201 }
    )
}
