import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "@/lib/auth/get-server-session"
import { validateCsrfFromRequest } from "@/lib/middleware/api-csrf-middleware"
import { db } from "@/lib/db"

/** Cancels a pending request belonging to the authenticated data subject. */
export async function POST(
    request: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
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
    const result = await db.transaction(async client => {
        const requestRow = await client.query(
            "SELECT id, type FROM privacy_requests WHERE id = $1 AND user_id = $2 AND status = 'pending' FOR UPDATE",
            [id, session.user.id]
        )
        if (!requestRow.rowCount) return null
        await client.query(
            "UPDATE privacy_requests SET status = 'canceled', updated_at = NOW() WHERE id = $1",
            [id]
        )
        if (requestRow.rows[0].type === "erasure") {
            await client.query(
                "UPDATE users SET deletion_requested_at = NULL, deletion_scheduled_at = NULL WHERE id = $1",
                [session.user.id]
            )
        }
        return requestRow.rows[0]
    })
    if (!result.rowCount)
        return NextResponse.json(
            {
                success: false,
                error: "Request not found or cannot be canceled",
            },
            { status: 404 }
        )
    return NextResponse.json({ success: true })
}
