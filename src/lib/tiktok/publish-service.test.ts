import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
    planTikTokChunks,
    pollTikTokPublishStatus,
    TIKTOK_MAX_CHUNK_BYTES,
    TIKTOK_MAX_FINAL_CHUNK_BYTES,
    TIKTOK_MAX_VIDEO_BYTES,
    TIKTOK_MIN_CHUNK_BYTES,
    uploadTikTokVideo,
} from "./publish-service"

function createSparseVideoStub(videoSize: number): Blob {
    return {
        size: videoSize,
        slice: vi.fn((start: number, end: number) => ({
            size: end - start,
        })),
    } as unknown as Blob
}

describe("TikTok publish service", () => {
    describe("planTikTokChunks", () => {
        it("uses one whole-file chunk for the supplied small clip", () => {
            expect(planTikTokChunks(121647)).toEqual({
                videoSize: 121647,
                chunkSize: 121647,
                totalChunkCount: 1,
            })
        })

        it("uses one whole-file chunk at 5 MB and at 64 MB", () => {
            expect(planTikTokChunks(TIKTOK_MIN_CHUNK_BYTES)).toEqual({
                videoSize: TIKTOK_MIN_CHUNK_BYTES,
                chunkSize: TIKTOK_MIN_CHUNK_BYTES,
                totalChunkCount: 1,
            })
            expect(planTikTokChunks(50_000_123)).toEqual({
                videoSize: 50_000_123,
                chunkSize: 50_000_123,
                totalChunkCount: 1,
            })
            expect(planTikTokChunks(TIKTOK_MAX_CHUNK_BYTES)).toEqual({
                videoSize: TIKTOK_MAX_CHUNK_BYTES,
                chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                totalChunkCount: 1,
            })
        })

        it("splits 64 MB plus one byte into two balanced chunks", () => {
            const videoSize = TIKTOK_MAX_CHUNK_BYTES + 1
            const chunkSize = Math.floor(videoSize / 2)
            const plan = planTikTokChunks(videoSize)

            expect(plan).toEqual({
                videoSize,
                chunkSize,
                totalChunkCount: 2,
            })
            expect(videoSize - chunkSize).toBe(chunkSize + 1)
        })

        it("merges a remainder past 64 MB into the final chunk up to 128 MB", () => {
            const videoSize = TIKTOK_MAX_FINAL_CHUNK_BYTES + 1
            const plan = planTikTokChunks(videoSize)

            expect(plan).toEqual({
                videoSize,
                chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                totalChunkCount: 2,
            })
            expect(
                videoSize - TIKTOK_MAX_CHUNK_BYTES * (plan!.totalChunkCount - 1)
            ).toBe(TIKTOK_MAX_CHUNK_BYTES + 1)
            expect(TIKTOK_MAX_CHUNK_BYTES + 1).toBeLessThanOrEqual(
                TIKTOK_MAX_FINAL_CHUNK_BYTES
            )
        })

        it("uses floor sizing and merges trailing bytes into the final chunk", () => {
            const videoSize = TIKTOK_MAX_CHUNK_BYTES * 2 + 123
            const plan = planTikTokChunks(videoSize)

            expect(plan).toEqual({
                videoSize,
                chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                totalChunkCount: 2,
            })
            expect(
                videoSize - TIKTOK_MAX_CHUNK_BYTES * (plan!.totalChunkCount - 1)
            ).toBe(TIKTOK_MAX_CHUNK_BYTES + 123)
        })

        it("keeps exact multiples at their exact chunk count", () => {
            expect(planTikTokChunks(TIKTOK_MAX_CHUNK_BYTES * 2)).toEqual({
                videoSize: TIKTOK_MAX_CHUNK_BYTES * 2,
                chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                totalChunkCount: 2,
            })
        })

        it("accepts the 4 GB maximum with 64 regular chunks and rejects invalid sizes", () => {
            expect(planTikTokChunks(TIKTOK_MAX_VIDEO_BYTES)).toEqual({
                videoSize: TIKTOK_MAX_VIDEO_BYTES,
                chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                totalChunkCount: 64,
            })

            for (const size of [
                0,
                -1,
                1.5,
                Number.NaN,
                Number.POSITIVE_INFINITY,
                Number.NEGATIVE_INFINITY,
                Number.MAX_SAFE_INTEGER,
                TIKTOK_MAX_VIDEO_BYTES + 1,
            ]) {
                expect(planTikTokChunks(size)).toBeNull()
            }
        })
    })

    describe("uploadTikTokVideo", () => {
        beforeEach(() => {
            vi.stubGlobal("fetch", vi.fn())
        })

        afterEach(() => {
            vi.unstubAllGlobals()
        })

        it("uploads the small clip once without Content-Length", async () => {
            const videoSize = 121647
            const video = new Blob([new Uint8Array(videoSize)], {
                type: "video/mp4",
            })
            const plan = planTikTokChunks(videoSize)
            const fetchMock = vi.mocked(fetch)
            fetchMock.mockResolvedValueOnce({ status: 201 } as Response)

            await uploadTikTokVideo(
                video,
                "https://upload.example.test/video",
                plan!,
                video.type
            )

            expect(fetchMock).toHaveBeenCalledTimes(1)
            const [url, request] = fetchMock.mock.calls[0]
            expect(url).toBe("https://upload.example.test/video")
            expect(request?.method).toBe("PUT")
            expect(request?.headers).toEqual({
                "Content-Type": "video/mp4",
                "Content-Range": "bytes 0-121646/121647",
            })
            expect(request?.headers).not.toHaveProperty("Content-Length")
            expect((request?.body as Blob).size).toBe(videoSize)
        })

        it("uses the planned ranges and puts all trailing bytes in the last request", async () => {
            const chunkSize = 5 * 1024 * 1024
            const videoSize = chunkSize * 2 + 123
            const video = new Blob([new Uint8Array(videoSize)])
            const fetchMock = vi.mocked(fetch)
            fetchMock
                .mockResolvedValueOnce({ status: 206 } as Response)
                .mockResolvedValueOnce({ status: 201 } as Response)

            await uploadTikTokVideo(
                video,
                "https://upload.example.test/video",
                {
                    videoSize,
                    chunkSize,
                    totalChunkCount: 2,
                }
            )

            expect(fetchMock).toHaveBeenCalledTimes(2)
            const firstRequest = fetchMock.mock.calls[0][1]
            const finalRequest = fetchMock.mock.calls[1][1]
            expect(firstRequest?.headers).toEqual({
                "Content-Type": "video/mp4",
                "Content-Range": `bytes 0-${chunkSize - 1}/${videoSize}`,
            })
            expect(finalRequest?.headers).toEqual({
                "Content-Type": "video/mp4",
                "Content-Range": `bytes ${chunkSize}-${videoSize - 1}/${videoSize}`,
            })
            expect((firstRequest?.body as Blob).size).toBe(chunkSize)
            expect((finalRequest?.body as Blob).size).toBe(chunkSize + 123)
        })

        it("rejects a non-206 response for a nonfinal chunk and does not send the final chunk", async () => {
            const chunkSize = 5 * 1024 * 1024
            const videoSize = chunkSize * 2
            const video = new Blob([new Uint8Array(videoSize)])
            const fetchMock = vi.mocked(fetch)
            fetchMock.mockResolvedValueOnce({ status: 200 } as Response)

            await expect(
                uploadTikTokVideo(video, "https://upload.example.test/video", {
                    videoSize,
                    chunkSize,
                    totalChunkCount: 2,
                })
            ).rejects.toThrow("expected HTTP 206, received 200")
            expect(fetchMock).toHaveBeenCalledTimes(1)
        })

        it.each([
            {
                label: "64 MB plus one byte",
                videoSize: TIKTOK_MAX_CHUNK_BYTES + 1,
                chunkSize: Math.floor((TIKTOK_MAX_CHUNK_BYTES + 1) / 2),
                totalChunkCount: 2,
            },
            {
                label: "128 MB plus one byte",
                videoSize: TIKTOK_MAX_FINAL_CHUNK_BYTES + 1,
                chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                totalChunkCount: 2,
            },
            {
                label: "4 GB",
                videoSize: TIKTOK_MAX_VIDEO_BYTES,
                chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                totalChunkCount: 64,
            },
        ])(
            "uses the planned PUT ranges for $label",
            async ({ videoSize, chunkSize, totalChunkCount }) => {
                const plan = planTikTokChunks(videoSize)
                if (!plan) {
                    throw new Error("Expected a valid TikTok chunk plan")
                }
                expect(plan).toEqual({
                    videoSize,
                    chunkSize,
                    totalChunkCount,
                })

                const video = createSparseVideoStub(videoSize)
                const fetchMock = vi.mocked(fetch)
                const finalChunkStart = chunkSize * (totalChunkCount - 1)
                const finalRange = `bytes ${finalChunkStart}-${videoSize - 1}/${videoSize}`
                fetchMock.mockImplementation(async (_input, request) => {
                    const headers = request?.headers as Record<string, string>
                    return {
                        status:
                            headers["Content-Range"] === finalRange ? 201 : 206,
                    } as Response
                })

                await uploadTikTokVideo(
                    video,
                    "https://upload.example.test/video",
                    plan
                )

                expect(fetchMock).toHaveBeenCalledTimes(totalChunkCount)
                for (
                    let chunkIndex = 0;
                    chunkIndex < totalChunkCount;
                    chunkIndex++
                ) {
                    const start = chunkIndex * chunkSize
                    const isFinal = chunkIndex === totalChunkCount - 1
                    const end = isFinal ? videoSize : start + chunkSize
                    const request = fetchMock.mock.calls[chunkIndex][1]

                    expect(request?.method).toBe("PUT")
                    expect(request?.headers).toEqual({
                        "Content-Type": "video/mp4",
                        "Content-Range": `bytes ${start}-${end - 1}/${videoSize}`,
                    })
                    expect(request?.headers).not.toHaveProperty(
                        "Content-Length"
                    )
                    expect((request?.body as Blob).size).toBe(end - start)
                }
            }
        )

        it("rejects a caller-supplied one-chunk plan above 64 MB", async () => {
            const videoSize = TIKTOK_MAX_CHUNK_BYTES + 1
            const video = createSparseVideoStub(videoSize)
            const fetchMock = vi.mocked(fetch)

            await expect(
                uploadTikTokVideo(video, "https://upload.example.test/video", {
                    videoSize,
                    chunkSize: TIKTOK_MAX_CHUNK_BYTES,
                    totalChunkCount: 1,
                })
            ).rejects.toThrow("Invalid TikTok upload chunk plan")
            expect(fetchMock).not.toHaveBeenCalled()
        })

        it("rejects a non-201 response for the final chunk", async () => {
            const chunkSize = 5 * 1024 * 1024
            const videoSize = chunkSize * 2 + 123
            const video = new Blob([new Uint8Array(videoSize)])
            const fetchMock = vi.mocked(fetch)
            fetchMock
                .mockResolvedValueOnce({ status: 206 } as Response)
                .mockResolvedValueOnce({ status: 206 } as Response)

            await expect(
                uploadTikTokVideo(video, "https://upload.example.test/video", {
                    videoSize,
                    chunkSize,
                    totalChunkCount: 2,
                })
            ).rejects.toThrow("expected HTTP 201, received 206")
            expect(fetchMock).toHaveBeenCalledTimes(2)
        })
    })

    describe("pollTikTokPublishStatus", () => {
        it("keeps polling until the status route reports PUBLISH_COMPLETE", async () => {
            const fetchStatus = vi
                .fn()
                .mockResolvedValueOnce({
                    ok: true,
                    data: {
                        success: true,
                        status: "PROCESSING_UPLOAD",
                        postUrl: null,
                        failReason: null,
                    },
                })
                .mockResolvedValueOnce({
                    ok: true,
                    data: {
                        success: true,
                        status: "PUBLISH_COMPLETE",
                        postUrl: "https://www.tiktok.com/@creator/video/1",
                        failReason: null,
                    },
                })
            const sleep = vi.fn().mockResolvedValue(undefined)

            await expect(
                pollTikTokPublishStatus("publish-1", {
                    fetchStatus,
                    sleep,
                    intervalMs: 2000,
                })
            ).resolves.toEqual({
                postUrl: "https://www.tiktok.com/@creator/video/1",
            })
            expect(fetchStatus).toHaveBeenCalledTimes(2)
            expect(fetchStatus).toHaveBeenCalledWith("publish-1")
            expect(sleep).toHaveBeenCalledTimes(1)
            expect(sleep).toHaveBeenCalledWith(2000)
        })

        it("stops when TikTok reports FAILED and surfaces failReason", async () => {
            const sleep = vi.fn()

            await expect(
                pollTikTokPublishStatus("publish-2", {
                    fetchStatus: vi.fn().mockResolvedValue({
                        ok: true,
                        data: {
                            success: true,
                            status: "FAILED",
                            postUrl: null,
                            failReason: "frame_rate_check_failed",
                        },
                    }),
                    sleep,
                })
            ).rejects.toThrow("frame_rate_check_failed")
            expect(sleep).not.toHaveBeenCalled()
        })

        it("stops polling when TikTok sends an inbox draft to the user", async () => {
            const fetchStatus = vi.fn().mockResolvedValue({
                ok: true,
                data: {
                    success: true,
                    status: "SEND_TO_USER_INBOX",
                    postUrl: "https://must-not-be-shown.example/post",
                    failReason: null,
                },
            })
            const sleep = vi.fn()

            await expect(
                pollTikTokPublishStatus("inbox-publish-1", {
                    fetchStatus,
                    sleep,
                })
            ).resolves.toEqual({ isInboxDraft: true })
            expect(fetchStatus).toHaveBeenCalledTimes(1)
            expect(sleep).not.toHaveBeenCalled()
        })

        it("fails closed when the status route is unsuccessful", async () => {
            await expect(
                pollTikTokPublishStatus("publish-3", {
                    fetchStatus: vi.fn().mockResolvedValue({
                        ok: false,
                        data: {
                            success: false,
                            error: "STATUS_CHECK_FAILED",
                            message: "TikTok status check failed",
                        },
                    }),
                    sleep: vi.fn(),
                })
            ).rejects.toThrow("TikTok status check failed")
        })

        it("times out without a long wait when completion never arrives", async () => {
            const sleep = vi.fn().mockResolvedValue(undefined)

            await expect(
                pollTikTokPublishStatus("publish-4", {
                    fetchStatus: vi.fn().mockResolvedValue({
                        ok: true,
                        data: {
                            success: true,
                            status: "PROCESSING_DOWNLOAD",
                            postUrl: null,
                            failReason: null,
                        },
                    }),
                    sleep,
                    maxAttempts: 3,
                    intervalMs: 2000,
                })
            ).rejects.toThrow("Timed out waiting for TikTok publish completion")
            expect(sleep).toHaveBeenCalledTimes(2)
        })
    })
})
