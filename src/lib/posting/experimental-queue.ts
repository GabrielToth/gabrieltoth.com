/**
 * In-memory CLOUD queue for experimental publish decisions.
 *
 * The queue records the decision and stops. It does not open a browser,
 * attach a session, or call a third-party site.
 */

import {
    decideExperimentalPublish,
    type ExperimentalDecision,
    type ExperimentalRoute,
} from "./cloud-experimental-policy"
import type { PostContentType } from "./platform-capabilities"

export interface ExperimentalQueueJob {
    id: string
    platform: string
    contentType: PostContentType
    userConsent: boolean
    status: "rejected" | "recorded"
    decision: ExperimentalDecision
    code?: string
    reasons: string[]
    route?: ExperimentalRoute
    createdAt: string
}

const jobs: ExperimentalQueueJob[] = []
let sequence = 0

export function resetExperimentalQueue(): void {
    jobs.length = 0
    sequence = 0
}

export function listExperimentalJobs(): readonly ExperimentalQueueJob[] {
    return jobs
}

export function enqueueExperimentalPublish(input: {
    platform: string
    contentType: PostContentType
    userConsent?: boolean
}): ExperimentalQueueJob {
    const decision = decideExperimentalPublish({
        platform: input.platform,
        contentType: input.contentType,
        environment: "cloud",
        userConsent: input.userConsent === true,
    })

    const job: ExperimentalQueueJob = {
        id: `experimental-${++sequence}`,
        platform: input.platform,
        contentType: input.contentType,
        userConsent: input.userConsent === true,
        status:
            decision.decision === "cloud_experimental_candidate"
                ? "recorded"
                : "rejected",
        decision: decision.decision,
        code: decision.code,
        reasons: decision.reasons,
        route: decision.route,
        createdAt: new Date(0).toISOString(),
    }
    jobs.push(job)
    return job
}
