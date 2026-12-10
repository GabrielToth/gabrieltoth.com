import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import usePublishExecution from "./usePublishExecution"
import {
    DEFAULT_TIKTOK_METADATA,
    INITIAL_STATE,
    type PublishWizardState,
} from "./types"

const mockPollTikTokStatus = vi.hoisted(() =>
    vi.fn().mockResolvedValue({ isInboxDraft: true })
)
const mockUploadTikTokVideo = vi.hoisted(() =>
    vi.fn().mockResolvedValue(undefined)
)

vi.mock("next-intl", () => ({
    useTranslations: () => (key: string) => key,
}))
vi.mock("@/lib/posting/platform-capabilities", () => ({
    inferContentType: () => "video",
    normalizePlatformKey: (platformId: string) => platformId,
    validateCrossPlatformPublishing: () => ({ allValid: true }),
}))
vi.mock("@/lib/tiktok/publish-service", () => ({
    planTikTokChunks: (videoSize: number) => ({
        videoSize,
        chunkSize: videoSize,
        totalChunkCount: 1,
    }),
    pollTikTokPublishStatus: mockPollTikTokStatus,
    uploadTikTokVideo: mockUploadTikTokVideo,
}))

const mockSetWizardState = vi.fn()
const mockSetCurrentStep = vi.fn()
const mockClearDraft = vi.fn()

const mockWizardState: PublishWizardState = { ...INITIAL_STATE }

function getRequestUrl(input: RequestInfo | URL): string {
    if (typeof input === "string") return input
    if (input instanceof URL) return input.href
    return input.url
}

function renderExecutionHook(stateOverride?: Partial<PublishWizardState>) {
    const state = { ...mockWizardState, ...stateOverride }
    return renderHook(() =>
        usePublishExecution({
            wizardState: state,
            setWizardState: mockSetWizardState,
            setCurrentStep: mockSetCurrentStep,
            clearDraft: mockClearDraft,
        })
    )
}

beforeEach(() => {
    vi.clearAllMocks()
})
afterEach(() => {
    vi.unstubAllGlobals()
})

describe("usePublishExecution", () => {
    it("uses the inbox endpoint and never reports an inbox draft as a published post", async () => {
        const videoFile = new File(["video"], "sandbox.mp4", {
            type: "video/mp4",
        })
        const state: PublishWizardState = {
            ...INITIAL_STATE,
            contentType: "video",
            platformSelections: [{ platformId: "tiktok", channelIds: [] }],
            content: {
                ...INITIAL_STATE.content,
                videoFile,
                videoDurationSeconds: 6,
                text: "Sandbox test",
            },
            platformMetadata: {
                tiktok: {
                    ...DEFAULT_TIKTOK_METADATA,
                    publishMode: "inbox",
                },
            },
        }
        const fetchMock = vi.fn(
            async (input: RequestInfo | URL, init?: RequestInit) => {
                const requestUrl = getRequestUrl(input)
                if (requestUrl === "/api/auth/csrf") {
                    return Response.json({
                        success: true,
                        data: { csrfToken: "csrf-test-token" },
                    })
                }
                if (
                    requestUrl ===
                    "/api/platform/tiktok/publish/inbox/video/init"
                ) {
                    return Response.json({
                        success: true,
                        uploadUrl: "https://open-upload.tiktokapis.com/upload",
                        publishId: "inbox-publish-1",
                        chunkSize: videoFile.size,
                        totalChunkCount: 1,
                    })
                }
                throw new Error(`Unexpected request: ${requestUrl}`)
            }
        )
        vi.stubGlobal("fetch", fetchMock)
        const { result } = renderHook(() =>
            usePublishExecution({
                wizardState: state,
                setWizardState: mockSetWizardState,
                setCurrentStep: mockSetCurrentStep,
                clearDraft: mockClearDraft,
            })
        )

        await act(async () => {
            await result.current.handlePublish()
        })

        const initCall = fetchMock.mock.calls.find(
            ([input]) =>
                getRequestUrl(input) ===
                "/api/platform/tiktok/publish/inbox/video/init"
        )
        expect(initCall).toBeDefined()
        expect(initCall?.[1]?.headers).toEqual({
            "Content-Type": "application/json",
            "X-CSRF-Token": "csrf-test-token",
        })
        expect(JSON.parse(initCall?.[1]?.body as string)).toEqual({
            source: "FILE_UPLOAD",
            videoSize: videoFile.size,
        })
        expect(mockUploadTikTokVideo).toHaveBeenCalledTimes(1)
        expect(mockPollTikTokStatus).toHaveBeenCalledWith("inbox-publish-1")

        const finalUpdate = mockSetWizardState.mock.calls.at(-1)?.[0]
        expect(finalUpdate).toBeInstanceOf(Function)
        const nextState = finalUpdate({
            ...state,
            processing: { status: "idle" },
        })
        expect(nextState.processing.status).toBe("complete")
        if (nextState.processing.status === "complete") {
            expect(nextState.processing.results[0]?.url).toBeUndefined()
            expect(nextState.processing.results[0]?.message).toBe(
                "tiktok.inboxDraftDelivered"
            )
        }
        vi.unstubAllGlobals()
    })

    describe("handleStartPublish", () => {
        it("sets step to 8 and calls handlePublish", async () => {
            const { result } = renderExecutionHook()
            await act(async () => {
                result.current.handleStartPublish()
            })
            expect(mockSetCurrentStep).toHaveBeenCalledWith(8)
        })
    })

    describe("handleRetry", () => {
        it("resets processing to idle and sets step to 7", () => {
            const { result } = renderExecutionHook()
            act(() => {
                result.current.handleRetry()
            })
            // setWizardState is called with a function updater
            expect(mockSetWizardState.mock.calls[0][0]).toBeInstanceOf(Function)
            // Apply the updater to simulate the state transition
            const updater = mockSetWizardState.mock.calls[0][0]
            const result_state = updater({
                processing: { status: "error", message: "test" },
            })
            expect(result_state.processing).toEqual({ status: "idle" })
            expect(mockSetCurrentStep).toHaveBeenCalledWith(7)
        })
    })

    describe("isPublishing", () => {
        it("returns false when processing is idle", () => {
            const { result } = renderExecutionHook()
            expect(result.current.isPublishing).toBe(false)
        })

        it("returns true when processing is uploading", () => {
            const { result } = renderExecutionHook({
                processing: {
                    status: "uploading",
                    platformId: "youtube",
                    progress: 50,
                    speed: "1 MB/s",
                },
            })
            expect(result.current.isPublishing).toBe(true)
        })
    })
})
