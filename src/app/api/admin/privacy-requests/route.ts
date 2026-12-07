import { timingSafeEqual } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import {
    validateAdminListParams,
    validateAdminPatchInput,
} from "@/lib/privacy/validation"

function authorized(request: NextRequest): boolean {
    const secret = process.env.PRIVACY_ADMIN_SECRET
    const supplied =
        request.cookies.get("privacy_admin")?.value ||
        request.headers.get("x-privacy-admin") ||
        ""
    if (!secret || supplied.length !== secret.length || !secret.length)
        return false
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))
}

/** Lists and updates privacy requests; protected by a dedicated owner secret. */
export async function GET(request: NextRequest) {
    if (!authorized(request))
        return NextResponse.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
        )
    const parsed = validateAdminListParams(request.nextUrl.searchParams)
    if (!parsed.ok)
        return NextResponse.json(
            { success: false, error: parsed.error },
            { status: 400 }
        )
    const f = parsed.value
    const result = await db.query(
        `SELECT p.id, p.user_id AS "userId", u.email AS "userEmail", u.name AS "userName", p.type, p.status, p.platform, p.reason, p.admin_notes AS "adminNotes", p.assigned_admin_id AS "assignedAdminId", p.processed_at AS "processedAt", p.created_at AS "createdAt", p.updated_at AS "updatedAt", p.completed_at AS "completedAt" FROM privacy_requests p JOIN users u ON u.id=p.user_id WHERE ($1::text IS NULL OR p.status=$1) AND ($2::text IS NULL OR p.type=$2) AND ($3::uuid IS NULL OR p.user_id=$3) AND ($4::text IS NULL OR u.email=$4) AND ($5::timestamptz IS NULL OR p.created_at >= $5) AND ($6::timestamptz IS NULL OR p.created_at <= $6) ORDER BY p.created_at DESC LIMIT $7 OFFSET $8`,
        [
            f.status,
            f.type,
            f.userId,
            f.email,
            f.from,
            f.to,
            f.pageSize,
            (f.page - 1) * f.pageSize,
        ]
    )
    return NextResponse.json({ success: true, data: result.rows })
}

export async function PATCH(request: NextRequest) {
    if (!authorized(request))
        return NextResponse.json(
            { success: false, error: "Unauthorized" },
            { status: 401 }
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
    const parsed = validateAdminPatchInput(body)
    if (!parsed.ok)
        return NextResponse.json(
            { success: false, error: parsed.error },
            { status: 400 }
        )
    const p = parsed.value
    const result = await db.query(
        "UPDATE privacy_requests SET status = COALESCE($2, status), admin_notes = CASE WHEN $3 THEN $4 ELSE admin_notes END, assigned_admin_id = CASE WHEN $5 THEN $6::uuid ELSE assigned_admin_id END, processed_at = CASE WHEN $7 THEN $8::timestamptz ELSE processed_at END, completed_at = CASE WHEN $2 = 'completed' THEN NOW() ELSE completed_at END, updated_at = NOW() WHERE id = $1 RETURNING id, status",
        [
            p.id,
            p.status ?? null,
            p.notes !== undefined,
            p.notes ?? null,
            p.assignedAdmin !== undefined,
            p.assignedAdmin ?? null,
            p.processedAt !== undefined,
            p.processedAt ?? null,
        ]
    )
    if (!result.rowCount)
        return NextResponse.json(
            { success: false, error: "Request not found" },
            { status: 404 }
        )
    return NextResponse.json({ success: true, data: result.rows[0] })
}
