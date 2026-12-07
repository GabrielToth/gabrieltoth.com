"use client"

import { DashboardLayout } from "@/components/dashboard/DashboardLayout"
import { TutorialOverlay } from "@/components/tutorial/tutorial-overlay"
import { TutorialProvider } from "@/components/tutorial/tutorial-provider"
import { useOnboardingOnDashboard } from "@/hooks/use-onboarding-on-dashboard"
import { useTranslations } from "next-intl"
import { useParams, usePathname, useRouter } from "next/navigation"
import { useEffect, useState } from "react"

type DashboardTab =
    | "publish"
    | "insights"
    | "channels"
    | "settings"
    | "live"
    | "chat-commands"
    | "discover"
    | "repost"
    | "privacy"

export default function DashboardClientLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const t = useTranslations("dashboard.common")
    const params = useParams()
    const locale = params.locale as string
    const router = useRouter()
    const pathname = usePathname()
    const [activeTab, setActiveTab] = useState<DashboardTab>("discover")
    const [isLoading, setIsLoading] = useState(true)

    useOnboardingOnDashboard()

    useEffect(() => {
        if (
            pathname.includes("/dashboard/publish") ||
            pathname.endsWith("/dashboard")
        ) {
            setActiveTab("publish")
        } else if (pathname.includes("/dashboard/insights")) {
            setActiveTab("insights")
        } else if (pathname.includes("/dashboard/live")) {
            setActiveTab("live")
        } else if (pathname.includes("/dashboard/discover")) {
            setActiveTab("discover")
        } else if (pathname.includes("/dashboard/repost")) {
            setActiveTab("repost")
        } else if (pathname.includes("/dashboard/chat-commands")) {
            setActiveTab("chat-commands")
        } else if (pathname.includes("/dashboard/channels")) {
            setActiveTab("channels")
        } else if (pathname.includes("/dashboard/settings")) {
            setActiveTab("settings")
        } else if (pathname.includes("/dashboard/privacy")) {
            setActiveTab("privacy")
        } else {
            setActiveTab("publish")
        }
        setIsLoading(false)
    }, [pathname])

    const handleTabChange = (tab: DashboardTab) => {
        setActiveTab(tab)
        // Use app subdomain for dashboard navigation
        const host = window.location.hostname
        const isAppSubdomain = host.startsWith("app.")
        if (isAppSubdomain) {
            router.push(`/${locale}/dashboard/${tab}`)
        } else {
            // Redirect to app subdomain
            window.location.href = `https://app.gabrieltoth.com/${locale}/dashboard/${tab}`
        }
    }

    if (isLoading) {
        return (
            <div className="flex h-screen items-center justify-center bg-white">
                <div className="text-center">
                    <div className="mb-4 inline-block h-8 w-8 animate-spin rounded-full border-4 border-border border-t-blue-500"></div>
                    <p className="text-muted-foreground">{t("loading")}</p>
                </div>
            </div>
        )
    }

    return (
        <TutorialProvider>
            <DashboardLayout
                activeTab={activeTab}
                onTabChange={handleTabChange}
            >
                {children}
            </DashboardLayout>
            <TutorialOverlay />
        </TutorialProvider>
    )
}
