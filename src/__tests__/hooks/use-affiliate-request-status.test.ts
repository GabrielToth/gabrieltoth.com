import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useAffiliateRequestStatus } from "@/hooks/use-affiliate-request-status"

const pending = {
    status: "pending",
    token: "secret-token",
    retryAfterSeconds: 1,
}
const ready = {
    status: "ready",
    affiliateUrl: "https://s.click.aliexpress.com/e/_abc12",
}

function response(data: unknown, ok = true, status = ok ? 200 : 500): Response {
    return { ok, status, json: async () => data } as Response
}

function mockFetch(...results: Response[]) {
    const fetchMock = vi.fn()
    for (const result of results) fetchMock.mockResolvedValueOnce(result)
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
}

describe("useAffiliateRequestStatus", () => {
    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    it("polls pending until ready and keeps the token out of the URL and storage", async () => {
        vi.useFakeTimers()
        const fetchMock = mockFetch(response(pending), response(ready))
        const { result } = renderHook(() => useAffiliateRequestStatus())
        let promise!: Promise<void>
        await act(async () => {
            promise = result.current.submitRequest({
                platform: "aliexpress",
                url: "https://www.aliexpress.com/item/1.html",
            })
            await Promise.resolve()
        })
        expect(result.current.state.status).toBe("pending")
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000)
            await promise
        })
        expect(result.current.state).toEqual(ready)
        expect(
            fetchMock.mock.calls.every(
                ([input]) => !String(input).includes("secret-token")
            )
        ).toBe(true)
        expect(localStorage.getItem("secret-token")).toBeNull()
        expect(sessionStorage.getItem("secret-token")).toBeNull()
        expect(JSON.stringify(result.current.state)).not.toContain(
            "secret-token"
        )
        expect(fetchMock.mock.calls[1][0]).toBe("/api/affiliates/requests/")
        expect(JSON.parse(fetchMock.mock.calls[1][1].body).token).toBe(
            "secret-token"
        )
    })

    it("respects a 30 second retry interval instead of polling early", async () => {
        vi.useFakeTimers()
        const fetchMock = mockFetch(
            response({ ...pending, retryAfterSeconds: 30 }),
            response(ready)
        )
        const { result } = renderHook(() => useAffiliateRequestStatus())
        let promise!: Promise<void>
        await act(async () => {
            promise = result.current.submitRequest({
                platform: "aliexpress",
                url: "https://www.aliexpress.com/item/1.html",
            })
            await Promise.resolve()
        })

        await act(async () => {
            await vi.advanceTimersByTimeAsync(29999)
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1)
            await promise
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(result.current.state).toEqual(ready)
    })

    it.each(["unavailable", "expired", "disabled"] as const)(
        "exposes terminal %s",
        async status => {
            mockFetch(response({ status }))
            const { result } = renderHook(() => useAffiliateRequestStatus())
            await act(async () =>
                result.current.submitRequest({
                    platform: "shopee",
                    url: "https://shopee.com.br/product/1/2",
                })
            )
            expect(result.current.state).toEqual({ status })
        }
    )

    it("treats an absent optional endpoint as disabled", async () => {
        mockFetch(response({}, false, 404))
        const { result } = renderHook(() => useAffiliateRequestStatus())
        await act(async () =>
            result.current.submitRequest({
                platform: "shopee",
                url: "https://shopee.com.br/product/1/2",
            })
        )
        expect(result.current.state).toEqual({ status: "disabled" })
    })

    it("does not poll after a CSRF or permission rejection", async () => {
        const fetchMock = mockFetch(
            response({ error: "Forbidden" }, false, 403)
        )
        const { result } = renderHook(() => useAffiliateRequestStatus())

        await act(async () =>
            result.current.submitRequest({
                platform: "aliexpress",
                url: "https://www.aliexpress.com/item/1.html",
            })
        )

        expect(result.current.state).toEqual({ status: "error" })
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it.each([
        {
            platform: "aliexpress" as const,
            url: "https://www.aliexpress.com/item/1005001234567890.html",
            affiliateUrl: "not a url",
        },
        {
            platform: "aliexpress" as const,
            url: "https://www.aliexpress.com/item/1005001234567890.html",
            affiliateUrl: "http://s.click.aliexpress.com/e/_abc12",
        },
        {
            platform: "aliexpress" as const,
            url: "https://www.aliexpress.com/item/1005001234567890.html",
            affiliateUrl: "https://evil.example/e/_abc12",
        },
        {
            platform: "aliexpress" as const,
            url: "https://www.aliexpress.com/item/1005001234567890.html",
            affiliateUrl:
                "https://s.click.aliexpress.com.evil.example/e/_abc12",
        },
        {
            platform: "mercado-livre" as const,
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            affiliateUrl:
                "https://www.mercadolivre.com.br/MLB-1234567890-example",
        },
        {
            platform: "mercado-livre" as const,
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            affiliateUrl: "https://go.hotmart.com/ABC12345",
        },
        {
            platform: "mercado-livre" as const,
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example?matt_tool=owner",
            affiliateUrl:
                "https://www.mercadolivre.com.br/MLB-1234567890-example?matt_tool=owner",
        },
        {
            platform: "mercado-livre" as const,
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            affiliateUrl: "https://bit.ly/ABC12345",
        },
        {
            platform: "shopee" as const,
            url: "https://shopee.com.br/product/123/456",
            affiliateUrl: "https://shopee.com.br/product/123/456",
        },
        {
            platform: "hotmart" as const,
            url: "https://hotmart.com/pt-br/products/example-course",
            affiliateUrl: "https://go.hotmart.com/",
        },
    ])(
        "rejects malformed, echoed, or wrong-platform destination $affiliateUrl",
        async ({ platform, url, affiliateUrl }) => {
            mockFetch(response({ status: "ready", affiliateUrl }))
            const { result } = renderHook(() => useAffiliateRequestStatus())
            await act(async () =>
                result.current.submitRequest({
                    platform,
                    url,
                })
            )
            expect(result.current.state.status).toBe("error")
        }
    )

    it.each([
        {
            platform: "mercado-livre" as const,
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            affiliateUrl: "https://mercadolivre.com/sec/ABC12345",
        },
        {
            platform: "mercado-livre" as const,
            url: "https://www.mercadolivre.com.br/MLB-1234567890-example",
            affiliateUrl: "https://store.mercadolivre.com.br/sec/ABC12345",
        },
        {
            platform: "hotmart" as const,
            url: "https://hotmart.com/pt-br/products/example-course",
            affiliateUrl: "https://go.hotmart.com/ABC12345",
        },
        {
            platform: "shopee" as const,
            url: "https://shopee.com.br/product/123/456",
            affiliateUrl: "https://s.shopee.com.br/ABC12345",
        },
        {
            platform: "aliexpress" as const,
            url: "https://www.aliexpress.com/item/1005001234567890.html",
            affiliateUrl: "https://a.aliexpress.com/ABC12345",
        },
    ])(
        "accepts an issued $platform destination from the queue",
        async ({ platform, url, affiliateUrl }) => {
            mockFetch(response({ status: "ready", affiliateUrl }))
            const { result } = renderHook(() => useAffiliateRequestStatus())
            await act(async () =>
                result.current.submitRequest({ platform, url })
            )
            expect(result.current.state).toEqual({
                status: "ready",
                affiliateUrl,
            })
        }
    )

    it("cancels active polling and makes terminal cancellation a safe no-op", async () => {
        vi.useFakeTimers()
        const fetchMock = mockFetch(response(pending))
        const { result } = renderHook(() => useAffiliateRequestStatus())
        await act(async () => {
            void result.current.submitRequest({
                platform: "aliexpress",
                url: "https://www.aliexpress.com/item/1.html",
            })
            await Promise.resolve()
        })
        const signal = fetchMock.mock.calls[0][1].signal as AbortSignal
        act(() => result.current.cancelRequest())
        expect(signal.aborted).toBe(true)
        expect(result.current.state.status).toBe("cancelled")
        act(() => result.current.cancelRequest())
        expect(result.current.state.status).toBe("cancelled")
    })

    it("ignores stale results when a newer request supersedes the old one", async () => {
        let resolveFirst!: (value: Response) => void
        const first = new Promise<Response>(resolve => {
            resolveFirst = resolve
        })
        const fetchMock = vi
            .fn()
            .mockReturnValueOnce(first)
            .mockResolvedValueOnce(response({ status: "disabled" }))
        vi.stubGlobal("fetch", fetchMock)
        const { result } = renderHook(() => useAffiliateRequestStatus())
        let oldPromise!: Promise<void>
        await act(async () => {
            oldPromise = result.current.submitRequest({
                platform: "aliexpress",
                url: "https://www.aliexpress.com/item/1.html",
            })
            await Promise.resolve()
            await result.current.submitRequest({
                platform: "shopee",
                url: "https://shopee.com.br/product/1/2",
            })
        })
        resolveFirst(response(ready))
        await act(async () => oldPromise)
        expect(result.current.state.status).toBe("disabled")
    })

    it("times out after a bounded poll window and resumes with the same token", async () => {
        vi.useFakeTimers()
        const fetchMock = vi
            .fn()
            .mockResolvedValue(response({ ...pending, retryAfterSeconds: 30 }))
        vi.stubGlobal("fetch", fetchMock)
        const { result } = renderHook(() => useAffiliateRequestStatus())
        let promise!: Promise<void>
        await act(async () => {
            promise = result.current.submitRequest({
                platform: "aliexpress",
                url: "https://www.aliexpress.com/item/1.html",
            })
            await Promise.resolve()
        })
        await act(async () => {
            await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
            await promise
        })
        expect(result.current.state.status).toBe("timeout")
        expect(fetchMock).toHaveBeenCalledTimes(11)

        fetchMock
            .mockResolvedValueOnce(
                response({ ...pending, retryAfterSeconds: 30 })
            )
            .mockResolvedValueOnce(response(ready))
        let resumePromise!: Promise<boolean>
        await act(async () => {
            resumePromise = result.current.resumeRequest()
            await Promise.resolve()
        })
        await act(async () => {
            await vi.advanceTimersByTimeAsync(60_000)
            await resumePromise
        })

        expect(result.current.state).toEqual(ready)
        expect(fetchMock).toHaveBeenCalledTimes(13)
        expect(
            fetchMock.mock.calls.filter(([, options]) => {
                return JSON.parse(options.body).action === "submit"
            })
        ).toHaveLength(1)
        expect(JSON.parse(fetchMock.mock.calls[11][1].body)).toEqual({
            action: "status",
            token: "secret-token",
        })
    })
})
