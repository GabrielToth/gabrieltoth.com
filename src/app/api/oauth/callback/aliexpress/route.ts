/**
 * GET /api/oauth/callback/aliexpress/
 *
 * Provides the static callback URL required by AliExpress affiliate
 * registration. The affiliate link generator is a signed API and does not use
 * OAuth, so this endpoint deliberately does not inspect callback parameters,
 * exchange credentials, or link an account.
 */

const RESPONSE_BODY = JSON.stringify({
    status: "not_supported",
    message: "This endpoint does not process OAuth callbacks.",
})

const RESPONSE_HEADERS = {
    "Cache-Control": "no-store, no-cache, max-age=0, must-revalidate",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
}

/** Return a constant response for AliExpress's registered affiliate callback URL. */
export const GET = (_request?: Request): Response =>
    new Response(RESPONSE_BODY, {
        status: 200,
        headers: RESPONSE_HEADERS,
    })

/** Return the callback response headers without a body for HEAD requests. */
export const HEAD = (_request?: Request): Response =>
    new Response(null, {
        status: 200,
        headers: RESPONSE_HEADERS,
    })
