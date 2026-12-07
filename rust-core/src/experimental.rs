use crate::{ExecutionEnvironment, PlatformKey, PostContentType};

pub const ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN: &str = "EXPERIMENTAL_LOCAL_FORBIDDEN";
pub const ERROR_EXPERIMENTAL_CONSENT_REQUIRED: &str = "EXPERIMENTAL_CONSENT_REQUIRED";
pub const ERROR_EXPERIMENTAL_NOT_AVAILABLE: &str = "EXPERIMENTAL_NOT_AVAILABLE";
pub const ERROR_OFFICIAL_PATH_PREFERRED: &str = "OFFICIAL_PATH_PREFERRED";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExperimentalMechanism {
    IsolatedBrowserSession,
    NotApplicable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExperimentalRisk {
    High,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExperimentalDecision {
    UseOfficial,
    CloudExperimentalCandidate,
    Reject,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExperimentalRoute {
    pub platform: PlatformKey,
    pub content_type: PostContentType,
    pub mechanism: ExperimentalMechanism,
    pub risk: ExperimentalRisk,
    pub approach: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExperimentalDecisionResult {
    pub platform: PlatformKey,
    pub decision: ExperimentalDecision,
    pub code: Option<&'static str>,
    pub route: Option<ExperimentalRoute>,
}

pub fn decide_experimental_publish(
    platform: PlatformKey,
    content_type: PostContentType,
    environment: ExecutionEnvironment,
    user_consent: bool,
) -> ExperimentalDecisionResult {
    if official_supported(platform, content_type) {
        return ExperimentalDecisionResult {
            platform,
            decision: ExperimentalDecision::UseOfficial,
            code: Some(ERROR_OFFICIAL_PATH_PREFERRED),
            route: None,
        };
    }

    if environment == ExecutionEnvironment::Local {
        return ExperimentalDecisionResult {
            platform,
            decision: ExperimentalDecision::Reject,
            code: Some(ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN),
            route: None,
        };
    }

    let Some(route) = experimental_route(platform, content_type) else {
        return ExperimentalDecisionResult {
            platform,
            decision: ExperimentalDecision::Reject,
            code: Some(ERROR_EXPERIMENTAL_NOT_AVAILABLE),
            route: None,
        };
    };

    if route.mechanism != ExperimentalMechanism::IsolatedBrowserSession {
        return ExperimentalDecisionResult {
            platform,
            decision: ExperimentalDecision::Reject,
            code: Some(ERROR_EXPERIMENTAL_NOT_AVAILABLE),
            route: Some(route),
        };
    }

    if !user_consent {
        return ExperimentalDecisionResult {
            platform,
            decision: ExperimentalDecision::Reject,
            code: Some(ERROR_EXPERIMENTAL_CONSENT_REQUIRED),
            route: Some(route),
        };
    }

    ExperimentalDecisionResult {
        platform,
        decision: ExperimentalDecision::CloudExperimentalCandidate,
        code: None,
        route: Some(route),
    }
}

fn official_supported(platform: PlatformKey, content_type: PostContentType) -> bool {
    crate::PlatformRegistry::get_definition(platform)
        .capabilities
        .get(&content_type)
        .is_some_and(|capability| capability.supported)
}

fn experimental_route(
    platform: PlatformKey,
    content_type: PostContentType,
) -> Option<ExperimentalRoute> {
    let (mechanism, approach) = match (platform, content_type) {
        (PlatformKey::YouTube, PostContentType::TextOnly) => (
            ExperimentalMechanism::IsolatedBrowserSession,
            "Cloud-only candidate for a YouTube Community text post. No public create API exists.",
        ),
        (PlatformKey::YouTube, PostContentType::ImageText) => (
            ExperimentalMechanism::IsolatedBrowserSession,
            "Cloud-only candidate for a YouTube Community image post. No public create API exists.",
        ),
        (PlatformKey::Instagram, PostContentType::TextOnly)
        | (PlatformKey::Instagram, PostContentType::LongVideo)
        | (PlatformKey::Twitch, PostContentType::TextOnly)
        | (PlatformKey::Twitch, PostContentType::ImageText)
        | (PlatformKey::Kick, PostContentType::TextOnly)
        | (PlatformKey::Kick, PostContentType::ImageText)
        | (PlatformKey::Kick, PostContentType::LongVideo)
        | (PlatformKey::TikTok, PostContentType::TextOnly)
        | (PlatformKey::LinkedIn, PostContentType::ShortVideo)
        | (PlatformKey::Kwai, PostContentType::TextOnly)
        | (PlatformKey::Kwai, PostContentType::ImageText)
        | (PlatformKey::Kwai, PostContentType::LongVideo) => (
            ExperimentalMechanism::NotApplicable,
            "The platform does not offer this format, so no experimental route is planned.",
        ),
        _ => return None,
    };

    Some(ExperimentalRoute {
        platform,
        content_type,
        mechanism,
        risk: ExperimentalRisk::High,
        approach,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn official_formats_never_enter_the_experimental_path() {
        let result = decide_experimental_publish(
            PlatformKey::YouTube,
            PostContentType::LongVideo,
            ExecutionEnvironment::Cloud,
            true,
        );
        assert_eq!(result.decision, ExperimentalDecision::UseOfficial);
        assert_eq!(result.code, Some(ERROR_OFFICIAL_PATH_PREFERRED));
    }

    #[test]
    fn local_is_always_rejected() {
        let result = decide_experimental_publish(
            PlatformKey::YouTube,
            PostContentType::TextOnly,
            ExecutionEnvironment::Local,
            true,
        );
        assert_eq!(result.decision, ExperimentalDecision::Reject);
        assert_eq!(result.code, Some(ERROR_EXPERIMENTAL_LOCAL_FORBIDDEN));
    }

    #[test]
    fn consent_is_required() {
        let result = decide_experimental_publish(
            PlatformKey::YouTube,
            PostContentType::ImageText,
            ExecutionEnvironment::Cloud,
            false,
        );
        assert_eq!(result.decision, ExperimentalDecision::Reject);
        assert_eq!(result.code, Some(ERROR_EXPERIMENTAL_CONSENT_REQUIRED));
    }

    #[test]
    fn only_youtube_community_formats_are_candidates() {
        for content_type in [PostContentType::TextOnly, PostContentType::ImageText] {
            let result = decide_experimental_publish(
                PlatformKey::YouTube,
                content_type,
                ExecutionEnvironment::Cloud,
                true,
            );
            assert_eq!(
                result.decision,
                ExperimentalDecision::CloudExperimentalCandidate
            );
        }
    }

    #[test]
    fn nonexistent_formats_stay_unavailable() {
        let cases = [
            (PlatformKey::Instagram, PostContentType::TextOnly),
            (PlatformKey::Kick, PostContentType::LongVideo),
            (PlatformKey::TikTok, PostContentType::TextOnly),
            (PlatformKey::Kwai, PostContentType::ImageText),
        ];
        for (platform, content_type) in cases {
            let result = decide_experimental_publish(
                platform,
                content_type,
                ExecutionEnvironment::Cloud,
                true,
            );
            assert_eq!(result.decision, ExperimentalDecision::Reject);
            assert_eq!(result.code, Some(ERROR_EXPERIMENTAL_NOT_AVAILABLE));
        }
    }
}
