/**
 * Audit trail for experimental publish decisions.
 * Stores the decision only. Never stores credentials or session material.
 */

import type { ExperimentalQueueJob } from "./experimental-queue"

export interface ExperimentalAuditEvent {
    jobId: string
    platform: string
    contentType: string
    status: ExperimentalQueueJob["status"]
    decision: ExperimentalQueueJob["decision"]
    code?: string
    recordedAt: string
}

const events: ExperimentalAuditEvent[] = []

export function resetExperimentalAudit(): void {
    events.length = 0
}

export function listExperimentalAuditEvents(): readonly ExperimentalAuditEvent[] {
    return events
}

export function recordExperimentalDecision(
    job: ExperimentalQueueJob
): ExperimentalAuditEvent {
    const event: ExperimentalAuditEvent = {
        jobId: job.id,
        platform: job.platform,
        contentType: job.contentType,
        status: job.status,
        decision: job.decision,
        code: job.code,
        recordedAt: job.createdAt,
    }
    events.push(event)
    return event
}
