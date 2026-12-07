import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "@/lib/auth/get-server-session"
import { db } from "@/lib/db"

/** Exports the authenticated user's application data without OAuth secrets. */
export async function GET(
    request: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    const session = await getServerSession(request)
    if (!session?.user?.id)
        return NextResponse.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
        )
    const { id } = await context.params
    if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            id
        )
    )
        return NextResponse.json(
            { success: false, error: "Invalid request id" },
            { status: 400 }
        )
    const owned = await db.queryOne(
        "SELECT id FROM privacy_requests WHERE id = $1 AND user_id = $2 AND type IN ('access', 'export') AND status IN ('pending', 'under_review', 'completed')",
        [id, session.user.id]
    )
    if (!owned)
        return NextResponse.json(
            { success: false, error: "Request not found" },
            { status: 404 }
        )
    const user = await db.queryOne(
        "SELECT id, email, name, phone, birth_date, created_at, updated_at FROM users WHERE id = $1",
        [session.user.id]
    )
    if (!user)
        return NextResponse.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
        )
    const [profile, requests] = await Promise.all([
        db.query(
            "SELECT id, display_name, avatar_url, created_at, updated_at FROM profiles WHERE id = $1",
            [session.user.id]
        ),
        db.query(
            "SELECT id, type, status, platform, reason, created_at, updated_at, completed_at FROM privacy_requests WHERE user_id = $1 ORDER BY created_at DESC",
            [session.user.id]
        ),
    ])
    const payload = {
        exportedAt: new Date().toISOString(),
        user,
        profile: profile.rows[0] ?? null,
        privacyRequests: requests.rows,
    }
    return new NextResponse(JSON.stringify(payload, null, 2), {
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition":
                'attachment; filename="personal-data-export.json"',
            "Cache-Control": "no-store",
        },
    })
}
