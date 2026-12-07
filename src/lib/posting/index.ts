/**
 * Posting Module
 * Exports services for content adaptation and conflict detection
 */

export {
    ContentAdapter,
    getContentAdapter,
    resetContentAdapter,
    type ContentValidationResult,
} from "./content-adapter"

export {
    ConflictDetector,
    getConflictDetector,
    resetConflictDetector,
    type Conflict,
    type ConflictDetectionResult,
    type ConflictType,
} from "./conflict-detector"

export { postToInstagram } from "./adapters/instagram"
export type {
    InstagramPostConfig,
    InstagramPostResult,
} from "./adapters/instagram"

export { postToTikTok } from "./adapters/tiktok"
export type { TikTokPostConfig, TikTokPostResult } from "./adapters/tiktok"

export { postToTwitter } from "./adapters/twitter"
export type { TwitterPostConfig, TwitterPostResult } from "./adapters/twitter"

export {
    decideExperimentalPublish,
    listExperimentalCandidates,
    ERROR_EXPERIMENTAL_CONSENT_REQUIRED,
    ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN,
    ERROR_EXPERIMENTAL_NOT_AVAILABLE,
    ERROR_OFFICIAL_PATH_PREFERRED,
    type ExperimentalDecision,
    type ExperimentalDecisionResult,
    type ExperimentalMechanism,
    type ExperimentalRisk,
    type ExperimentalRoute,
} from "./cloud-experimental-policy"

export {
    enqueueExperimentalPublish,
    listExperimentalJobs,
    resetExperimentalQueue,
    type ExperimentalQueueJob,
} from "./experimental-queue"
export {
    listExperimentalAuditEvents,
    recordExperimentalDecision,
    resetExperimentalAudit,
    type ExperimentalAuditEvent,
} from "./experimental-audit"

export { postToLinkedIn } from "./adapters/linkedin"
export type {
    LinkedInPostConfig,
    LinkedInPostResult,
} from "./adapters/linkedin"
