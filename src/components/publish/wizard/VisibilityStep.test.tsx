import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import VisibilityStep from "./VisibilityStep"
import {
    DEFAULT_TIKTOK_METADATA,
    DEFAULT_YOUTUBE_METADATA,
    INITIAL_STATE,
    type PublishWizardState,
    type YouTubeMetadata,
} from "./types"

function stateWith(
    platforms: string[],
    youtube?: Partial<YouTubeMetadata>
): PublishWizardState {
    const readyTikTok = {
        ...DEFAULT_TIKTOK_METADATA,
        privacyLevel: "SELF_ONLY",
        privacyLevelOptions: ["SELF_ONLY"],
        musicUsageConsent: true,
    }
    return {
        ...INITIAL_STATE,
        platformSelections: platforms.map(platformId => ({
            platformId,
            channelIds: [],
        })),
        platformMetadata: {
            ...(platforms.includes("youtube")
                ? {
                      youtube: {
                          ...DEFAULT_YOUTUBE_METADATA,
                          ...youtube,
                      },
                  }
                : {}),
            ...(platforms.includes("tiktok") ? { tiktok: readyTikTok } : {}),
        },
    }
}

describe("VisibilityStep TikTok scheduling guard", () => {
    it("offers a distinct inbox draft mode without Direct Post disclosures", () => {
        const onStateChange = vi.fn()
        const state = {
            ...stateWith(["tiktok"]),
            contentType: "video" as const,
            content: {
                ...INITIAL_STATE.content,
                videoFile: new File(["video"], "test.mp4", {
                    type: "video/mp4",
                }),
            },
        }

        const { rerender } = render(
            <VisibilityStep
                state={state}
                onStateChange={onStateChange}
                onBack={vi.fn()}
                onNext={vi.fn()}
            />
        )

        expect(screen.getByText("TikTok inbox draft")).toBeInTheDocument()
        fireEvent.click(screen.getByLabelText("TikTok inbox draft"))

        const nextState = onStateChange.mock.calls.at(-1)?.[0] as
            | PublishWizardState
            | undefined
        expect(nextState).toBeDefined()
        rerender(
            <VisibilityStep
                state={nextState as PublishWizardState}
                onStateChange={onStateChange}
                onBack={vi.fn()}
                onNext={vi.fn()}
            />
        )
        expect(
            (
                nextState?.platformMetadata.tiktok as
                    | typeof DEFAULT_TIKTOK_METADATA
                    | undefined
            )?.publishMode
        ).toBe("inbox")
        expect(
            screen.getByText(
                "The video goes to your TikTok inbox, not to a published post. Finish editing there and choose “Only me” before posting."
            )
        ).toBeInTheDocument()
        expect(
            screen.queryByText("TikTok's Music Usage Confirmation")
        ).not.toBeInTheDocument()
    })

    it("blocks continue and warns when TikTok is selected with a future schedule", () => {
        const onNext = vi.fn()
        render(
            <VisibilityStep
                state={stateWith(["youtube", "tiktok"])}
                onStateChange={vi.fn()}
                onBack={vi.fn()}
                onNext={onNext}
            />
        )

        fireEvent.click(screen.getByText("Schedule for later"))

        expect(screen.getByRole("alert")).toHaveTextContent(
            "TikTok cannot be scheduled. Publish now, or remove TikTok before continuing."
        )
        const next = screen.getByRole("button", { name: "Next" })
        expect(next).toBeDisabled()
        fireEvent.click(next)
        expect(onNext).not.toHaveBeenCalled()
    })

    it("allows continue for YouTube-only scheduling", () => {
        const onNext = vi.fn()
        render(
            <VisibilityStep
                state={stateWith(["youtube"])}
                onStateChange={vi.fn()}
                onBack={vi.fn()}
                onNext={onNext}
            />
        )

        fireEvent.click(screen.getByText("Schedule for later"))

        expect(screen.queryByRole("alert")).not.toBeInTheDocument()
        const next = screen.getByRole("button", { name: "Next" })
        expect(next).toBeEnabled()
        fireEvent.click(next)
        expect(onNext).toHaveBeenCalledTimes(1)
    })

    it("clears stale YouTube schedule fields when switching back to publish now", () => {
        const onStateChange = vi.fn()
        const scheduledDate = new Date("2030-01-02T10:00:00.000Z")
        render(
            <VisibilityStep
                state={stateWith(["youtube", "tiktok"], {
                    scheduledDate,
                    scheduledTime: "10:00",
                    publishAt: "2030-01-02T10:00:00.000Z",
                })}
                onStateChange={onStateChange}
                onBack={vi.fn()}
                onNext={vi.fn()}
            />
        )

        expect(screen.getByRole("alert")).toBeInTheDocument()
        expect(screen.getByRole("button", { name: "Next" })).toBeDisabled()

        fireEvent.click(screen.getByText("Publish now"))

        expect(onStateChange).toHaveBeenCalled()
        const nextState = onStateChange.mock.calls.at(-1)?.[0] as
            | PublishWizardState
            | undefined
        const youtube = nextState?.platformMetadata.youtube as YouTubeMetadata
        expect(youtube.scheduledDate).toBeNull()
        expect(youtube.scheduledTime).toBe("")
        expect(youtube.publishAt).toBeNull()
    })
})
