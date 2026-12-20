# gabrieltoth.com — Agent Guide

## Stack

- **Next.js 16** (App Router) + **React 19** + **TypeScript 6** — single `package.json`, not a monorepo
- **Tailwind CSS 4** via PostCSS, **shadcn/ui** (new-york, RSC enabled), **lucide-react** icons
- **next-intl** — 4 locales shipped by default: `en`, `pt-BR`, `es`, `de`; default is `pt-BR`. Architecture supports adding more — every user-facing string lives in `src/i18n/{locale}/*.json`, never in TSX.
- **Next.js API routes** handle all server-side logic; no separate backend service. Vercel handles frontend + API routes; Docker is for local development.

## Commands

| Command | What it does |
|---------|-------------|
| `npm run dev` | Next.js dev server (Turbopack, port 3000) |
| `npm run build` | Production build — **does NOT type-check** (see next.config.ts) |
| `npm run type-check` | `tsc --noEmit` on both tsconfig.json + tsconfig.test.json |
| `npm run lint` | ESLint on `src/**/*.{ts,tsx}` |
| `npm run format:check` | Prettier check (CI uses this) |
| `npm run format` | Prettier write |
| `npm run test` | Vitest (unit/component tests only — see exclusions below) |
| `npm run test:watch` | Vitest watch mode |
| `npm run test:coverage` | Vitest with coverage (v8) |
| `npm run test:all` | **Full CI quality gate**: type-check → lint → format:check → test |
| `npm run test:e2e` | Playwright E2E tests (`tests/`) |
| `npm run start:backend` | (removed — no separate backend) |

**Use `npm run test:all` before pushing** — it runs the same gate as CI.

## Testing quirks

- Vitest runs **jsdom** environment, globals enabled, 10s timeout.
- Many test files are **explicitly excluded** from `vitest.config.mts` and will be **skipped** unless infra is up:
  - DB/integration/security tests that require Docker + Supabase
  - Backend integration tests, credit/metering system tests
- Property-based testing uses `@fast-check/vitest` (tests that use it may be slower).
- E2E tests live in `tests/` (root), not `src/`.
- `npm run test:e2e` auto-starts the dev server via Playwright config.

## Architecture notes

- **Path alias**: `@/*` → `./src/*` (used in all imports).
- **Supabase**: Schema dump (`supabase/schema.sql` + `supabase/seed.sql`) is the source of truth. Migration files (`supabase/migrations/`) can also be used and uploaded via `npx supabase db push`. First run `npx supabase login` (opens browser — user logs in manually).
- **Generated/build artifacts**: `.next/`, `dist/`, `out/`, `coverage/`, `playwright-report/` — `npm run clean` removes them all.
- **Debug**: Single `DEBUG=true` env var controls both server and client debug output.
- **Node**: `24.x` required (`.nvmrc` = `24.13.0`). Builds will fail on older versions.
- **`.env.local.example`** has extensive documentation (695 lines) for every environment variable.

## Mandatory: Check existing patterns before implementing

**BEFORE writing ANY new code (routes, tests, docs, components), you MUST:**
1. Read **this file** (`AGENTS.md`) fully
2. Read **`.cursorrules`** — project conventions
3. Search for **existing test files** in `src/__tests__/` relevant to your task — copy their patterns
4. Read the **[API docs on the Wiki](https://github.com/GabrielToth/gabrieltoth.com/wiki/API)** and any relevant **[module pages on the Wiki](https://github.com/GabrielToth/gabrieltoth.com/wiki/)** — follow the exact documentation format
5. Check **`src/__tests__/security/`** for security test patterns (request validation, CSRF, rate limiting)
6. Check **`src/lib/middleware/CSRF_USAGE.md`** for CSRF patterns on state-changing endpoints
7. Check **`.cursor/rules/`** for any rule files (`.mdc`)
8. Look at similar existing implementations before creating new ones

**For API routes specifically:**
- Always add JSDoc comment blocks matching the pattern in `src/app/api/auth/login/route.ts`
- Always add input validation: type checks, extra field rejection, length limits
- Always update the wiki API page with new endpoints

**Documentation maintenance:**
- If you modify code that has a corresponding wiki page, update the wiki in the same commit/PR
- If you create a new feature, create or update the relevant wiki module page
- Architecture decisions must be recorded as ADRs in the wiki (`docs/adr/ADR-NNN-title.md`)

**CRITICAL: Complete attack test matrix — do NOT skip this step.**
Before finishing ANY route implementation, you MUST enumerate ALL attack vectors per route and implement tests for EVERY applicable category below. For each route, write a comment listing which categories apply before writing tests.

| # | Category | What to test |
|---|----------|-------------|
| 1 | **Auth bypass** | null/expired/invalid/malformed session, non-existent user |
| 2 | **HTTP method confusion** | POST on GET route, GET on POST route |
| 3 | **Type attacks** | string, number, boolean, null, array, object, NaN, Infinity, undefined |
| 4 | **Value attacks** | negative, zero, decimal, max boundary, >MAX_SAFE_INTEGER, empty string, whitespace-only |
| 5 | **Structure attacks** | missing fields, extra fields, empty body `{}`, array body `[]`, null body, BOM prefix |
| 6 | **Prototype pollution** | `__proto__`, `constructor.prototype`, `constructor[prototype]` |
| 7 | **Injection** | SQL injection in string fields, XSS/HTML, command injection, NoSQL operators (`$ne`, `$gt`) |
| 8 | **Unicode/encoding** | emoji, null byte `\0`, control chars, unicode normalization, UTF-16, right-to-left override |
| 9 | **Size attacks** | oversized string (10k+), deep JSON nesting (100+ levels), body > 1MB, duplicate keys, JSON bomb |
| 10 | **Rate limiting** | within limit, exceeded limit, burst (concurrent), reset behavior |
| 11 | **CSRF** | missing token, expired token, wrong token, token from different session |
| 12 | **Race conditions** | concurrent duplicate requests, TOCTOU window, parallel state mutations |
| 13 | **Content-Type** | wrong Content-Type, missing Content-Type, multipart, charset confusion |
| 14 | **HTTP header** | request smuggling, host override, X-Forwarded-For spoofing, cache poisoning |
| 15 | **Info disclosure** | stack traces in errors, internal paths, user enumeration, timing side-channels |
| 16 | **Business logic** | self-grant, negative credit operations, replay attacks, insufficient funds bypass |
| 17 | **IDOR** | access another user's resource by changing ID/email in params/body |
| 18 | **Path traversal** | `../`, `..\\`, absolute paths in filename/directory params |
| 19 | **Mass assignment** | extra body fields that map to DB columns (role, isAdmin, balance) |
| 20 | **SSRF** | URL params that make the server fetch external resources |
| 21 | **Timing side-channel** | measurable response time difference between valid/invalid inputs |

**Implementation rule:** For EACH route, first write a comment block listing which matrix rows apply (e.g., `// Attack matrix: 1,3,4,5,6,7,8,9,10,11,13`), then write one `it()` per attack variant. Only omit a category if you can justify it with a `// SKIP: reason` comment. If unsure, implement anyway — false positive > missed attack.

**Failing to complete the full attack matrix is the #1 source of rework — this has been explicitly requested by the project owner.**

## Code conventions

- **No semicolons**, **double quotes** for strings and JSX, **4-space indent** (see `.prettierrc.json`).
- **English only** in code, comments, commits, docs, issues, PRs. Non-English only in i18n JSON translation files (`src/i18n/`).
- **All user-facing text must come from i18n JSON** — never hardcode display strings in TSX files.
- Arrow functions for components, props destructuring, `export default` at end of file.
- Components in PascalCase, files in kebab-case.

## Instagram OAuth — testing caveat

The callback route (`src/app/api/oauth/callback/instagram/route.ts`) uses HMAC-signed state (no Redis). To test, mock `src/lib/oauth/state-signer.ts` return values instead of mocking Redis connections.

## Deprecation candidates

- **`stripe`**: Config existed at `src/lib/stripe/index.ts` (deleted), and `src/app/api/platform/webhooks/route.ts` was an empty shell (deleted). Stripe integration not yet implemented.

## Mandatory: Issue, Branch, Push & Pull Request Workflow

For ANY code, documentation, or configuration change in this repository (especially in T3 Code), you MUST complete and report the following steps before finishing:

1. **Create or link an Issue**: Open a GitHub issue for the task (or link the existing issue) and reference it in your commits and PR (`Closes #NNN`).
2. **Work on a dedicated branch**: Commit your changes with clear, English-only commit messages. Never leave finished work uncommitted.
3. **Push and open a Pull Request (PR)**: Push the branch to `origin`, create a Pull Request against the default branch, and link the PR in your final response (include the full PR URL and issue URL).
4. **Report explicitly**: In your final response, explicitly state the issue link, branch name, commit(s), and PR link.

## Existing instruction files

- `.cursorrules` — Cursor IDE rules (updated to Next.js 16, 4 locales, Tailwind 4, no backend)
- `.agents/steering/best-practices.md` — Very detailed (1349 lines) with mandatory startup infra, auto-issue/commit workflow, security testing, DB migrations
- `.agents/skills/` — Email/Resend skill instructions

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
