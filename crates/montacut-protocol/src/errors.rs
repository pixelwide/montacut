use crate::*;

choices!(Recovery {
    Reauthenticate = "REAUTHENTICATE",
    RenewCredential = "RENEW_CREDENTIAL",
    RequestPermission = "REQUEST_PERMISSION",
    UpdateClientOrEngine = "UPDATE_CLIENT_OR_ENGINE",
    DisableFeature = "DISABLE_FEATURE",
    OpenProject = "OPEN_PROJECT",
    ReconnectAndBootstrap = "RECONNECT_AND_BOOTSTRAP",
    RefreshAndRebase = "REFRESH_AND_REBASE",
    StopAndReport = "STOP_AND_REPORT",
    PollCommandStatus = "POLL_COMMAND_STATUS",
    ReconcileState = "RECONCILE_STATE",
    CorrectIntent = "CORRECT_INTENT",
    RequestReview = "REQUEST_REVIEW",
    CorrectInput = "CORRECT_INPUT",
    RefreshState = "REFRESH_STATE",
    RelinkMedia = "RELINK_MEDIA",
    ResolveProjectLock = "RESOLVE_PROJECT_LOCK",
    RequestConversionConsent = "REQUEST_CONVERSION_CONSENT",
    OpenSupportedCopy = "OPEN_SUPPORTED_COPY",
    CheckStorage = "CHECK_STORAGE",
    RefreshJobs = "REFRESH_JOBS",
    WaitForJob = "WAIT_FOR_JOB",
    RetryAfter = "RETRY_AFTER",
    ReduceRequest = "REDUCE_REQUEST",
    FallbackF0 = "FALLBACK_F0",
    ResetFrameChannel = "RESET_FRAME_CHANNEL",
    CheckCommandStatus = "CHECK_COMMAND_STATUS",
});

choices!(ErrorCode {
    AuthRequired = "AUTH_REQUIRED",
    AuthFailed = "AUTH_FAILED",
    AuthExpired = "AUTH_EXPIRED",
    PermissionDenied = "PERMISSION_DENIED",
    ProtocolIncompatible = "PROTOCOL_INCOMPATIBLE",
    RequiredCapabilityMissing = "REQUIRED_CAPABILITY_MISSING",
    CapabilityUnavailable = "CAPABILITY_UNAVAILABLE",
    SessionNotOpen = "SESSION_NOT_OPEN",
    SessionGone = "SESSION_GONE",
    SessionGenerationMismatch = "SESSION_GENERATION_MISMATCH",
    RevisionConflict = "REVISION_CONFLICT",
    CommandIdReused = "COMMAND_ID_REUSED",
    CommandInProgress = "COMMAND_IN_PROGRESS",
    CommandResultExpired = "COMMAND_RESULT_EXPIRED",
    CommandResultUnknown = "COMMAND_RESULT_UNKNOWN",
    CommandRejected = "COMMAND_REJECTED",
    ReviewRequired = "REVIEW_REQUIRED",
    InvalidArgument = "INVALID_ARGUMENT",
    InvalidTime = "INVALID_TIME",
    EntityNotFound = "ENTITY_NOT_FOUND",
    MediaOffline = "MEDIA_OFFLINE",
    ProjectLocked = "PROJECT_LOCKED",
    SchemaConversionRequired = "SCHEMA_CONVERSION_REQUIRED",
    SchemaUnsupported = "SCHEMA_UNSUPPORTED",
    SaveFailed = "SAVE_FAILED",
    JobNotFound = "JOB_NOT_FOUND",
    JobNotCancellable = "JOB_NOT_CANCELLABLE",
    Busy = "BUSY",
    RateLimited = "RATE_LIMITED",
    MessageTooLarge = "MESSAGE_TOO_LARGE",
    BootstrapTooLarge = "BOOTSTRAP_TOO_LARGE",
    FramePoolUnavailable = "FRAME_POOL_UNAVAILABLE",
    FrameFormatUnsupported = "FRAME_FORMAT_UNSUPPORTED",
    BufferOwnershipError = "BUFFER_OWNERSHIP_ERROR",
    Timeout = "TIMEOUT",
    InternalError = "INTERNAL_ERROR",
    ConsentInvalidated = "CONSENT_INVALIDATED",
    DestinationExists = "DESTINATION_EXISTS",
});

impl ErrorCode {
    /// TIMEOUT defaults to false. Check the original command status before retry.
    pub fn defaults(self) -> (bool, Recovery) {
        match self {
            Self::AuthRequired => (false, Recovery::Reauthenticate),
            Self::AuthFailed => (false, Recovery::Reauthenticate),
            Self::AuthExpired => (false, Recovery::RenewCredential),
            Self::PermissionDenied => (false, Recovery::RequestPermission),
            Self::ProtocolIncompatible => (false, Recovery::UpdateClientOrEngine),
            Self::RequiredCapabilityMissing => (false, Recovery::UpdateClientOrEngine),
            Self::CapabilityUnavailable => (false, Recovery::DisableFeature),
            Self::SessionNotOpen => (false, Recovery::OpenProject),
            Self::SessionGone => (false, Recovery::ReconnectAndBootstrap),
            Self::SessionGenerationMismatch => (false, Recovery::ReconnectAndBootstrap),
            Self::RevisionConflict => (false, Recovery::RefreshAndRebase),
            Self::CommandIdReused => (false, Recovery::StopAndReport),
            Self::CommandInProgress => (true, Recovery::PollCommandStatus),
            Self::CommandResultExpired => (false, Recovery::ReconcileState),
            Self::CommandResultUnknown => (false, Recovery::ReconcileState),
            Self::CommandRejected => (false, Recovery::CorrectIntent),
            Self::ReviewRequired => (false, Recovery::RequestReview),
            Self::InvalidArgument => (false, Recovery::CorrectInput),
            Self::InvalidTime => (false, Recovery::CorrectInput),
            Self::EntityNotFound => (false, Recovery::RefreshState),
            Self::MediaOffline => (false, Recovery::RelinkMedia),
            Self::ProjectLocked => (false, Recovery::ResolveProjectLock),
            Self::SchemaConversionRequired => (false, Recovery::RequestConversionConsent),
            Self::SchemaUnsupported => (false, Recovery::OpenSupportedCopy),
            Self::SaveFailed => (false, Recovery::CheckStorage),
            Self::JobNotFound => (false, Recovery::RefreshJobs),
            Self::JobNotCancellable => (false, Recovery::WaitForJob),
            Self::Busy => (true, Recovery::RetryAfter),
            Self::RateLimited => (true, Recovery::RetryAfter),
            Self::MessageTooLarge => (false, Recovery::ReduceRequest),
            Self::BootstrapTooLarge => (false, Recovery::StopAndReport),
            Self::FramePoolUnavailable => (true, Recovery::FallbackF0),
            Self::FrameFormatUnsupported => (false, Recovery::FallbackF0),
            Self::BufferOwnershipError => (false, Recovery::ResetFrameChannel),
            Self::Timeout => (false, Recovery::CheckCommandStatus),
            Self::InternalError => (false, Recovery::CheckCommandStatus),
            Self::ConsentInvalidated => (false, Recovery::RequestConversionConsent),
            Self::DestinationExists => (false, Recovery::CorrectInput),
        }
    }
}

wire!(StructuredError {
    pub code: ErrorCode,
    pub message_key: String,
    pub message: String,
    pub retryable: bool,
    pub recovery: Recovery,
    pub current_revision: Option<Revision>,
    pub field_path: Option<String>,
    pub failed_index: Option<u32>,
    pub retry_after_ms: Option<u32>,
    pub details: Option<ErrorDetails>,
    pub trace_id: Uuid,
});

impl StructuredError {
    /// Build a safe response from local constants. Never copy parser text or input.
    pub fn for_code(code: ErrorCode, trace_id: Uuid) -> Self {
        let (retryable, recovery) = code.defaults();
        let key = serde_json::to_value(code).unwrap();
        Self {
            code,
            trace_id,
            message_key: format!("protocol.{}", key.as_str().unwrap().to_ascii_lowercase()),
            message: "Request could not be completed".into(),
            retryable,
            recovery,
            current_revision: None,
            field_path: None,
            failed_index: None,
            retry_after_ms: None,
            details: None,
        }
    }
}

wire!(ErrorDetails {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<Unsigned>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<Unsigned>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required_scope: Option<Scope>,
});
