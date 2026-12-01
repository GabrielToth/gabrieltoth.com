"use client"

import { PrivacyRequestsPanel } from "@/components/dashboard/privacy/privacy-requests-panel"

/**
 * Dashboard privacy page (data subject rights).
 * Lets the signed-in user list, create, and cancel privacy requests
 * (access, rectification, erasure, platform revocation, export).
 * Route: /{locale}/dashboard/privacy
 */
export default function PrivacyDashboardPage() {
    return <PrivacyRequestsPanel />
}
