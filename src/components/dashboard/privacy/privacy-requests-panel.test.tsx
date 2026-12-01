import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { PrivacyRequestsPanel } from "./privacy-requests-panel"

vi.mock("next-intl", () => ({
    useTranslations: () => (key: string, params?: Record<string, string>) => {
        if (params) {
            return Object.entries(params).reduce(
                (text, [name, value]) => text.replace(`{${name}}`, value),
                key
            )
        }
        return key
    },
    useLocale: () => "en",
}))

const CSRF_TOKEN = "a".repeat(64)

const sampleRequests = [
    {
        id: "11111111-1111-1111-1111-111111111111",
        type: "erasure",
        status: "pending",
        platform: "youtube",
        reason: "Please delete everything",
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
        completedAt: null,
    },
    {
        id: "22222222-2222-2222-2222-222222222222",
        type: "access",
        status: "completed",
        platform: null,
        reason: null,
        createdAt: "2026-11-01T10:00:00.000Z",
        updatedAt: "2026-11-02T10:00:00.000Z",
        completedAt: "2026-11-02T10:00:00.000Z",
    },
]

function mockFetch(handlers: Record<string, (init?: RequestInit) => unknown>) {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? "GET"
        const key = `${method} ${url}`
        const handler =
            handlers[key] ??
            handlers[url] ??
            (() => ({ success: true, data: [] }))
        return {
            ok: true,
            status: 200,
            json: async () => handler(init),
        }
    })
}

describe("PrivacyRequestsPanel", () => {
    beforeEach(() => {
        vi.restoreAllMocks()
    })

    it("lists the signed-in user's requests from the API", async () => {
        vi.stubGlobal(
            "fetch",
            mockFetch({
                "GET /api/auth/csrf": () => ({
                    success: true,
                    data: { csrfToken: CSRF_TOKEN },
                }),
                "GET /api/privacy/requests": () => ({
                    success: true,
                    data: sampleRequests,
                }),
            })
        )

        render(<PrivacyRequestsPanel />)

        expect(await screen.findByText("typeErasure")).toBeTruthy()
        expect(screen.getByText("typeAccess")).toBeTruthy()
        expect(screen.getByText("statusPending")).toBeTruthy()
        expect(screen.getByText("statusCompleted")).toBeTruthy()
        // Only pending requests can be cancelled
        expect(
            screen.getAllByRole("button", { name: "cancelRequest" })
        ).toHaveLength(1)
    })

    it("shows the empty state when the user has no requests", async () => {
        vi.stubGlobal(
            "fetch",
            mockFetch({
                "GET /api/auth/csrf": () => ({
                    success: true,
                    data: { csrfToken: CSRF_TOKEN },
                }),
            })
        )

        render(<PrivacyRequestsPanel />)

        expect(await screen.findByText("empty")).toBeTruthy()
    })

    it("shows an error with retry when loading fails", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                if (String(input) === "/api/privacy/requests") {
                    return { ok: false, status: 500, json: async () => ({}) }
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        success: true,
                        data: { csrfToken: CSRF_TOKEN },
                    }),
                }
            })
        )

        render(<PrivacyRequestsPanel />)

        expect(await screen.findByText("loadError")).toBeTruthy()
        expect(screen.getByRole("button", { name: "retry" })).toBeTruthy()
    })

    it("creates a request sending the CSRF token in header and body", async () => {
        const fetchMock = mockFetch({
            "GET /api/auth/csrf": () => ({
                success: true,
                data: { csrfToken: CSRF_TOKEN },
            }),
            "GET /api/privacy/requests": () => ({ success: true, data: [] }),
            "POST /api/privacy/requests": () => ({
                success: true,
                data: sampleRequests[1],
            }),
        })
        vi.stubGlobal("fetch", fetchMock)

        render(<PrivacyRequestsPanel />)
        await screen.findByText("empty")

        fireEvent.click(screen.getByRole("button", { name: "newRequest" }))
        fireEvent.change(screen.getByLabelText("reason"), {
            target: { value: "  I want a copy of my data  " },
        })
        fireEvent.click(screen.getByRole("button", { name: "submit" }))

        await waitFor(() => {
            const createCall = fetchMock.mock.calls.find(
                call =>
                    String(call[0]) === "/api/privacy/requests" &&
                    call[1]?.method === "POST"
            )
            expect(createCall).toBeTruthy()
        })

        const createCall = fetchMock.mock.calls.find(
            call =>
                String(call[0]) === "/api/privacy/requests" &&
                call[1]?.method === "POST"
        )
        const headers = createCall?.[1]?.headers as Record<string, string>
        expect(headers["X-CSRF-Token"]).toBe(CSRF_TOKEN)
        const body = JSON.parse(createCall?.[1]?.body as string)
        expect(body).toEqual({
            type: "access",
            reason: "I want a copy of my data",
            csrfToken: CSRF_TOKEN,
        })
    })

    it("blocks submission and warns when no CSRF token is available", async () => {
        const fetchMock = mockFetch({
            "GET /api/auth/csrf": () => ({ success: false }),
            "GET /api/privacy/requests": () => ({ success: true, data: [] }),
        })
        vi.stubGlobal("fetch", fetchMock)

        render(<PrivacyRequestsPanel />)
        await screen.findByText("empty")

        fireEvent.click(screen.getByRole("button", { name: "newRequest" }))
        fireEvent.click(screen.getByRole("button", { name: "submit" }))

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "securityTokenError"
        )
        expect(
            fetchMock.mock.calls.some(
                call =>
                    String(call[0]) === "/api/privacy/requests" &&
                    call[1]?.method === "POST"
            )
        ).toBe(false)
    })

    it("cancels a pending request through the cancel endpoint with CSRF", async () => {
        const fetchMock = mockFetch({
            "GET /api/auth/csrf": () => ({
                success: true,
                data: { csrfToken: CSRF_TOKEN },
            }),
            "GET /api/privacy/requests": () => ({
                success: true,
                data: sampleRequests,
            }),
            [`POST /api/privacy/requests/${sampleRequests[0].id}/cancel`]:
                () => ({ success: true }),
        })
        vi.stubGlobal("fetch", fetchMock)

        render(<PrivacyRequestsPanel />)
        fireEvent.click(
            await screen.findByRole("button", { name: "cancelRequest" })
        )

        await waitFor(() => {
            expect(
                fetchMock.mock.calls.some(
                    call =>
                        String(call[0]) ===
                            `/api/privacy/requests/${sampleRequests[0].id}/cancel` &&
                        call[1]?.method === "POST"
                )
            ).toBe(true)
        })

        const cancelCall = fetchMock.mock.calls.find(
            call =>
                String(call[0]) ===
                `/api/privacy/requests/${sampleRequests[0].id}/cancel`
        )
        const headers = cancelCall?.[1]?.headers as Record<string, string>
        expect(headers["X-CSRF-Token"]).toBe(CSRF_TOKEN)
        expect(JSON.parse(cancelCall?.[1]?.body as string)).toEqual({
            csrfToken: CSRF_TOKEN,
        })
    })

    it("reports a failure when cancellation is rejected", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input)
                if (url === "/api/auth/csrf") {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({
                            success: true,
                            data: { csrfToken: CSRF_TOKEN },
                        }),
                    }
                }
                if (init?.method === "POST") {
                    return {
                        ok: false,
                        status: 409,
                        json: async () => ({ success: false }),
                    }
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        success: true,
                        data: sampleRequests,
                    }),
                }
            })
        )

        render(<PrivacyRequestsPanel />)
        fireEvent.click(
            await screen.findByRole("button", { name: "cancelRequest" })
        )

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "cancelError"
        )
    })
})
