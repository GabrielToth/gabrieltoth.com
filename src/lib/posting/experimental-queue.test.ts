import { describe, expect, it, beforeEach } from "vitest"
import {
    recordExperimentalDecision,
    listExperimentalAuditEvents,
    resetExperimentalAudit,
} from "./experimental-audit"
import {
    enqueueExperimentalPublish,
    listExperimentalJobs,
    resetExperimentalQueue,
} from "./experimental-queue"

describe("experimental cloud queue", () => {
    beforeEach(() => {
        resetExperimentalQueue()
        resetExperimentalAudit()
    })

    it("records a consented YouTube candidate without executing it", () => {
        const job = enqueueExperimentalPublish({
            platform: "youtube",
            contentType: "text_only",
            userConsent: true,
        })

        expect(job.status).toBe("recorded")
        expect(job.decision).toBe("cloud_experimental_candidate")
        expect(job.route?.mechanism).toBe("isolated_browser_session")
        expect(listExperimentalJobs()).toHaveLength(1)

        const event = recordExperimentalDecision(job)
        expect(event.status).toBe("recorded")
        expect(listExperimentalAuditEvents()).toEqual([event])
        expect(JSON.stringify(event)).not.toMatch(
            /cookie|token|password|session/i
        )
    })

    it("rejects every non-official format that has no planned route", () => {
        const job = enqueueExperimentalPublish({
            platform: "tiktok",
            contentType: "text_only",
            userConsent: true,
        })

        expect(job.status).toBe("rejected")
        expect(job.code).toBe("EXPERIMENTAL_NOT_AVAILABLE")
    })

    it("rejects a candidate when consent is missing", () => {
        const job = enqueueExperimentalPublish({
            platform: "youtube",
            contentType: "image_text",
        })

        expect(job.status).toBe("rejected")
        expect(job.code).toBe("EXPERIMENTAL_CONSENT_REQUIRED")
    })
})
