import path from "path"
import { defineConfig } from "vitest/config"

// Simplified Vitest config without Storybook integration for compatibility with Next.js 15
// Add your own unit tests under src/**/*.test.ts(x) or src/**/*.spec.ts(x)
export default defineConfig({
    resolve: {
        alias: {
            "@": path.resolve(import.meta.dirname, "./src"),
        },
    },
    test: {
        environment: "jsdom",
        // Vite 8.4's rolldown binding plus one forked Node process per test
        // file exhausts the Windows desktop heap (exit 0xC0000142 / 3221225794)
        // while the worker is still starting. Threads stay in-process.
        pool: process.platform === "win32" ? "threads" : "forks",
        // On Windows, isolate: false reuses workers across files and avoids
        // heap exhaustion with the rolldown binding (exit 0xC0000142)
        isolate: process.platform === "win32" ? false : true,
        include: [
            "src/**/*.{test,spec}.{ts,tsx}",
            "src/lib/realtime/*.test.ts",
        ],
        globals: true,
        reporters: [["default", { summary: true }]],
        silent: true,
        setupFiles: ["./vitest.setup.ts"],
        exclude: [
            "node_modules",
            // Live Supabase / DB — run manually with infra up (not part of default CI)
            "src/__tests__/database/**",
            "src/__tests__/database-constraints.test.ts",
            "src/__tests__/helpers/database.test.ts",
            "src/__tests__/helpers/database-usage-example.test.ts",
            "src/__tests__/integration/youtube-channel-linking-schema.test.ts",
            "src/__tests__/integration/environment-parity.test.ts",
            "src/__tests__/security/bug-condition-*.test.ts",
            "src/__tests__/security/preservation-*.test.ts",
            "src/lib/db/migrations/**/*.test.ts",
            "src/lib/db/schema.test.ts",
            "src/lib/credits/credit-system.test.ts",
            "src/lib/metering/metering-system.test.ts",
            // Tests that require full build or rebuild checks
            "src/__tests__/app/local-development-build-preservation.test.ts",
            // Tests requiring complex Supabase setup
            "src/__tests__/security/request-validation.test.ts",
            "src/__tests__/security/remaining-routes-security.test.ts",
            "src/app/api/auth/complete-account/e2e.test.ts",
            "src/app/api/auth/google/callback/route.test.ts",
            // Component tests with complex setup
            "src/components/auth/register-form.test.tsx",
            // Environment resolver tests
            "src/lib/local-envs/resolver.test.ts",
        ],
        // Add UTF-8 encoding support
        environmentOptions: {
            jsdom: {
                resources: "usable",
                runScripts: "outside-only",
                url: "http://localhost:3000",
            },
        },
        // Increase timeout for property-based tests
        testTimeout: 30000,
        hookTimeout: 30000,
        coverage: {
            provider: "v8",
            reportsDirectory: "./coverage",
            reporter: ["text", "html", "lcov", "json-summary"],
            include: ["src/**/*.{ts,tsx}"],
            exclude: [
                "src/**/__tests__/**",
                "**/*.{test,spec}.{ts,tsx}",
                "**/*.d.ts",
                "**/*-types.ts",
                "**/*section-types.ts",
            ],
        },
    },
})
