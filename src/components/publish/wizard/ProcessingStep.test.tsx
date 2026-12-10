import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import ProcessingStep from "./ProcessingStep"

vi.mock("next-intl", () => ({
    useTranslations: () => (key: string) => key,
}))

describe("ProcessingStep inbox draft distinction", () => {
    it("labels inbox delivery without claiming the video was published", () => {
        render(
            <ProcessingStep
                processing={{
                    status: "complete",
                    results: [
                        {
                            platformId: "tiktok",
                            success: true,
                            message:
                                "Draft sent to TikTok inbox. Finish editing and publishing in TikTok.",
                        },
                    ],
                }}
                onRetry={vi.fn()}
                onClose={vi.fn()}
                onGoToDashboard={vi.fn()}
            />
        )

        expect(screen.getByText("step7.completeWithInbox")).toBeInTheDocument()
        expect(screen.getByText("step7.summaryWithInbox")).toBeInTheDocument()
        expect(
            screen.getByText(
                "Draft sent to TikTok inbox. Finish editing and publishing in TikTok."
            )
        ).toBeInTheDocument()
        expect(screen.queryByText("step7.complete")).not.toBeInTheDocument()
        expect(screen.queryByRole("link")).not.toBeInTheDocument()
    })

    it("uses a non publication heading when an inbox delivery partially fails", () => {
        render(
            <ProcessingStep
                processing={{
                    status: "partial",
                    results: [
                        {
                            platformId: "tiktok",
                            success: true,
                            message: "Draft delivered",
                        },
                        {
                            platformId: "youtube",
                            success: false,
                            error: "Upload failed",
                        },
                    ],
                }}
                onRetry={vi.fn()}
                onClose={vi.fn()}
                onGoToDashboard={vi.fn()}
            />
        )

        expect(screen.getByText("step7.partialWithInbox")).toBeInTheDocument()
        expect(screen.queryByText("partialPublish")).not.toBeInTheDocument()
    })
})
