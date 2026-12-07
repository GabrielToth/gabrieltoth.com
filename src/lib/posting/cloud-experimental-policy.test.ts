import { describe, expect, it } from "vitest"
import {
    decideExperimentalPublish,
    ERROR_EXPERIMENTAL_CONSENT_REQUIRED,
    ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN,
    ERROR_EXPERIMENTAL_NOT_AVAILABLE,
    ERROR_OFFICIAL_PATH_PREFERRED,
    listExperimentalCandidates,
} from "./cloud-experimental-policy"

describe("cloud experimental policy", () => {
    it("keeps official formats on the official path", () => {
        const result = decideExperimentalPublish({
            platform: "youtube",
            contentType: "long_video",
            environment: "cloud",
            userConsent: true,
        })

        expect(result.decision).toBe("use_official")
        expect(result.code).toBe(ERROR_OFFICIAL_PATH_PREFERRED)
        expect(result.route).toBeUndefined()
    })

    it("never allows an experimental format in LOCAL", () => {
        const result = decideExperimentalPublish({
            platform: "youtube",
            contentType: "text_only",
            environment: "local",
            userConsent: true,
        })

        expect(result.decision).toBe("reject")
        expect(result.code).toBe(ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN)
    })

    it("requires explicit consent before a cloud candidate is eligible", () => {
        const result = decideExperimentalPublish({
            platform: "youtube",
            contentType: "image_text",
            environment: "cloud",
        })

        expect(result.decision).toBe("reject")
        expect(result.code).toBe(ERROR_EXPERIMENTAL_CONSENT_REQUIRED)
        expect(result.route?.mechanism).toBe("isolated_browser_session")
        expect(result.route?.risk).toBe("high")
    })

    it("marks only YouTube community formats as cloud candidates", () => {
        const text = decideExperimentalPublish({
            platform: "YouTube",
            contentType: "text_only",
            environment: "cloud",
            userConsent: true,
        })
        const image = decideExperimentalPublish({
            platform: "youtube",
            contentType: "image_text",
            environment: "cloud",
            userConsent: true,
        })

        expect(text.decision).toBe("cloud_experimental_candidate")
        expect(image.decision).toBe("cloud_experimental_candidate")
        expect(listExperimentalCandidates()).toHaveLength(2)
    })

    it("rejects formats the product itself does not offer", () => {
        for (const [platform, contentType] of [
            ["instagram", "text_only"],
            ["instagram", "long_video"],
            ["twitch", "text_only"],
            ["kick", "long_video"],
            ["tiktok", "text_only"],
            ["linkedin", "short_video"],
            ["kwai", "image_text"],
        ] as const) {
            const result = decideExperimentalPublish({
                platform,
                contentType,
                environment: "cloud",
                userConsent: true,
            })
            expect(result.decision).toBe("reject")
            expect(result.code).toBe(ERROR_EXPERIMENTAL_NOT_AVAILABLE)
        }
    })
})
