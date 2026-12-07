# Change password API

`POST /api/auth/change-password` sets an initial password for a Google/OAuth-only account or changes an existing password.

- Requires a valid `auth_session` cookie and matching CSRF token (`X-CSRF-Token` or body token).
- Request `Content-Type` must be `application/json`.
- Initial setup body: `{ "newPassword": "..." }`.
- Existing password update body: `{ "currentPassword": "...", "newPassword": "..." }`.
- User identity is derived exclusively from the authenticated session; no user ID or email is accepted.
- Only allowed fields are `currentPassword` and `newPassword`.
- Passwords are validated by the existing policy and stored using Argon2id.
- Responses intentionally do not disclose account or credential state.
