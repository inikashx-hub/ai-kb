// Re-export facade preserving proactivity engine compatibility.
export { DEFAULT_PROACTIVITY_CALIBRATION, DEFAULT_PROSPECTIVE_INTENTIONS, getPackProspectiveIntentions, createDecisionHash, normalizeProactivityCalibration, normalizeProspectiveIntention, normalizeAuditDecisionEntry, resolveCurrentFocusState, recordInterventionFeedback, evaluateProactiveIntervention, normalizeStudyTelemetrySnapshot, normalizeDomainTelemetrySnapshot, mergeServerStudyState, mergeServerDomainState, } from "./proactivity-signals.js";
export * from "./proactivity-triage.js";
export * from "./proactivity-evpi.js";
export * from "./proactivity-friction-queues.js";
//# sourceMappingURL=proactivity.js.map