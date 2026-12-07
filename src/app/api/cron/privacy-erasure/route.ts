import { timingSafeEqual } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

function authorized(request: NextRequest): boolean {
    const expected = process.env.CRON_SECRET || ""
    const supplied = (request.headers.get("authorization") || "").replace(
        /^Bearer\s+/i,
        ""
    )
    if (!expected || supplied.length !== expected.length) return false
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
}

/** Processes matured deletion requests atomically; invoke from a trusted cron. */
export async function POST(request: NextRequest) {
    if (!authorized(request))
        return NextResponse.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
        )
    const result = await db.query(
        "SELECT id FROM users WHERE deletion_scheduled_at IS NOT NULL AND deletion_scheduled_at <= NOW() ORDER BY deletion_scheduled_at LIMIT 100"
    )
    let deleted = 0
    for (const row of result.rows) {
        await db.transaction(async client => {
            const locked = await client.query(
                "SELECT id FROM users WHERE id = $1 AND deletion_scheduled_at <= NOW() FOR UPDATE",
                [row.id]
            )
            if (!locked.rowCount) return
            await client.query("DELETE FROM users WHERE id = $1", [row.id])
            deleted += 1
        })
    }
    return NextResponse.json({ success: true, deleted })
}
