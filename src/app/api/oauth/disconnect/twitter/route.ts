/**
 * Twitter/X Disconnect Endpoint
 * POST /api/oauth/disconnect/twitter
 *
 * OAuth 1.0a access tokens cannot be revoked with a provider API call, so this
 * removes the stored token pair and marks the channel disconnected locally.
 * Users can additionally revoke the app from X at:
 *   https://x.com/settings/connected_apps
 */

import { getServerSession } from "@/lib/auth/get-server-session"
import { createLogger } from "@/lib/logger"
import { rateLimitByKey } from "@/lib/rate-limit"
import { getTokenStore } from "@/lib/token-store"
import { createClient } from "@supabase/supabase-js"
import { NextRequest, NextResponse } from "next/server"

const logger = createLogger("TwitterDisconnectEndpoint")

export async function POST(request: NextRequest): Promise<NextResponse> {
    try {
        const session = await getServerSession(request)
        const userId = session?.user?.id
        if (!userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        }

        const rateLimitResult = await rateLimitByKey(
            `oauth:disconnect:twitter:${userId}`
        )
        if (!rateLimitResult.success) {
            return NextResponse.json(
                { error: "Too many requests. Please try again later." },
                { status: 429 }
            )
        }

        const tokenStore = getTokenStore()
        try {
            await tokenStore.deleteToken(userId, "twitter")
        } catch (error) {
            logger.error("Failed to delete Twitter token", {
                userId,
                error: error instanceof Error ? error.message : String(error),
            })
            return NextResponse.json(
                { error: "Failed to disconnect Twitter account" },
                { status: 500 }
            )
        }

        try {
            const supabase = createClient(
                process.env.NEXT_PUBLIC_SUPABASE_URL || "",
                process.env.SUPABASE_SERVICE_ROLE_KEY || ""
            )
            const { error: socialError } = await supabase
                .from("social_networks")
                .update({
                    status: "disconnected",
                    updated_at: new Date().toISOString(),
                })
                .eq("user_id", userId)
                .eq("platform", "twitter")

            if (socialError) {
                logger.warn("Failed to update Twitter social_networks status", {
                    userId,
                    error: socialError.message,
                })
            }
        } catch (socialError) {
            logger.warn("Failed to update Twitter social_networks status", {
                userId,
                error:
                    socialError instanceof Error
                        ? socialError.message
                        : String(socialError),
            })
        }

        logger.info("Twitter/X account disconnected locally", { userId })

        return NextResponse.json(
            {
                success: true,
                message: "Successfully disconnected from twitter",
                revokeUrl: "https://x.com/settings/connected_apps",
            },
            { status: 200 }
        )
    } catch (error) {
        logger.error("Twitter disconnect failed", {
            error: error instanceof Error ? error.message : String(error),
        })
        return NextResponse.json(
            { error: "Failed to disconnect Twitter account" },
            { status: 500 }
        )
    }
}
