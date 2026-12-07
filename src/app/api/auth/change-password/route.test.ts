import { POST } from "./route"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
    session: null as { user_id: string } | null,
    csrfValid: true,
    user: { password_hash: null as string | null },
    update: vi.fn(),
}))
vi.mock("@/lib/auth/session", () => ({
    getSessionFromCookie: vi.fn(() => Promise.resolve(mocks.session)),
}))
vi.mock("@/lib/auth/csrf-validator", () => ({
    validateCSRFToken: vi.fn(() => Promise.resolve(mocks.csrfValid)),
}))
vi.mock("@/lib/supabase/server", () => ({
    getAdminClient: vi.fn(() => ({
        from: () => ({
            select: () => ({
                eq: () => ({
                    single: () => Promise.resolve({ data: mocks.user }),
                }),
            }),
            update: (value: unknown) => {
                mocks.update(value)
                return {
                    eq: () => ({
                        is: () => ({
                            select: () => ({
                                maybeSingle: () =>
                                    Promise.resolve({ data: { id: "user" } }),
                            }),
                        }),
                    }),
                }
            },
        }),
    })),
}))
vi.mock("@/lib/auth/password-hashing", () => ({
    hashPassword: vi.fn(() => Promise.resolve("argon-hash")),
    comparePassword: vi.fn(() => Promise.resolve(true)),
}))

const request = (body: string) =>
    new NextRequest("http://localhost/api/auth/change-password", {
        method: "POST",
        headers: {
            "content-type": "application/json",
            cookie: "auth_session=opaque",
            "x-csrf-token": "valid-csrf",
        },
        body,
    })

describe("POST /api/auth/change-password", () => {
    beforeEach(() => {
        mocks.session = { user_id: "user" }
        mocks.csrfValid = true
        mocks.user = { password_hash: null }
        mocks.update.mockClear()
    })
    it("sets a password for an authenticated Google-only account", async () => {
        const response = await POST(
            request(JSON.stringify({ newPassword: "StrongPassword1!" }))
        )
        expect(response.status).toBe(200)
        expect(mocks.update).toHaveBeenCalledWith(
            expect.objectContaining({
                password_hash: "argon-hash",
                password_algorithm: "argon2id",
            })
        )
    })
    it("requires an authenticated session and valid CSRF token", async () => {
        mocks.session = null
        expect((await POST(request("{}"))).status).toBe(401)
        mocks.session = { user_id: "user" }
        mocks.csrfValid = false
        expect((await POST(request("{}"))).status).toBe(403)
    })
    it("rejects malformed, weak, and extra-field requests", async () => {
        for (const body of [
            "[]",
            "null",
            JSON.stringify({ newPassword: "weak" }),
            JSON.stringify({ newPassword: "StrongPassword1!", role: "admin" }),
        ])
            expect((await POST(request(body))).status).toBe(400)
    })
    it("rejects invalid current password when changing a password", async () => {
        mocks.user = { password_hash: "existing-hash" }
        const { comparePassword } = await import("@/lib/auth/password-hashing")
        vi.mocked(comparePassword).mockResolvedValueOnce(false)
        expect(
            (
                await POST(
                    request(
                        JSON.stringify({
                            currentPassword: "wrong",
                            newPassword: "StrongPassword1!",
                        })
                    )
                )
            ).status
        ).toBe(400)
    })
})
