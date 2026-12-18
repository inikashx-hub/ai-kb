export interface DomainPackMilestone {
  label: string;
  shortLabel?: string;
  targetDateIso: string;
}

export interface DomainPack {
  id: string;
  name: string;
  shortLabel?: string;
  isBuiltIn?: boolean;
  hasOverride?: boolean;
  milestones?: DomainPackMilestone[];
  workspaceSlots?: Array<Record<string, any>>;
  [key: string]: any;
}

export interface ServerProjectHealth {
  checked: boolean;
  serverAiAvailable: boolean;
  backgroundJobsAvailable: boolean;
  chromiumReady: boolean;
  browserPool: any;
  browserIsolationMode: string;
  sharedBrowserPoolDisabled: boolean;
  sandboxReady: boolean;
  sandboxMode: string;
  isolationTier: string;
  microVmWorkerAvailable: boolean;
  microVmDriver: string;
  egressTlsMitmEnabled: boolean;
  requireIsolation: boolean;
  allowUnisolatedDev: boolean;
  dockerAvailable: boolean;
  bwrapAvailable: boolean;
  defaultNetworkPolicy: string;
  snapshotFormat: string;
  profilesPersistent: boolean;
  companionOptional: boolean;
  model: string;
  [key: string]: any;
}

export interface QuizState {
  answers: Record<string, any>;
  checked: Record<string, boolean>;
  timings: Record<string, number>;
}

export interface CalcSession {
  phase: string;
  qIndex: number;
  totalQ: number;
  streak: number;
  bestStreak: number;
  currentQ: any;
  flashStepIdx: number;
  questionStartMs: number;
  results: any[];
  lastFeedback: any;
  summary: any;
}

export interface EdgeAuthState {
  checked: boolean;
  authenticated: boolean;
  method: string;
  needsBootstrap: boolean;
  passkeyCount: number;
  expiresAtMs: number;
  runtime: string;
  [key: string]: any;
}

export interface MorningBriefState {
  loading: boolean;
  error: string;
  payload: any;
}

export interface MakeRunState {
  status: string;
  threadId: string;
  title: string;
  format: string;
  jobId: string;
  streamText: string;
  traceSteps: any[];
  toolCalls: any[];
  error: string;
  lineage: any;
  lastPromptPayload: any;
}

export interface EdgeIngestState {
  cursors: any[];
  webhookSources: any[];
  recentEvents: any[];
  telemetrySummary: any;
  pushConfigured: { gmailPubSub: boolean; calendarWatch: boolean };
  syncing: boolean;
}

export interface WebAppState {
  domainPacksList: DomainPack[];
  activeDomainPackId: string;
  domainPackPopoverOpen: boolean;
  domainPackModalOpen: boolean;
  dpSelectedPackId: string;
  dpDraftPack: any;
  dpImportOpen: boolean;
  activeMode: string;
  activeExam: string;
  activeSubject: string;
  activeQuery: string;
  activeSemQuery: string;
  activeDocQuery: string;
  activeSearchSubj: string;
  activeSearchTopicKey: string;
  cacheCleaned: boolean;
  catalogObj: any;
  fdeRouterObj: any;
  muveraTables: any;
  lastDeepPhotoVecs: any;
  lastTutorRetrievalReuseState: any;
  lastSmartBundlePayload: any;
  lastSearchCandidates: any[];
  searchSeq: number;
  searchDebounce: any;
  aiStudioRouteInFlight: boolean;
  advancedInspectorOpen: boolean;
  advancedInspectorTab: string;
  homeBriefExpanded: boolean;
  tutorActionsMoreOpen: boolean;
  focusedApprovalHighlightId: string;
  browserPreferredKeyIndex: number;
  browserDisabledPoolSig: string;
  serverProjectHealth: ServerProjectHealth;
  parsedBrief: { date?: string; items: any[] };
  QUIZ_STORE_KEY: string;
  studioSubMode: string;
  fcSubjectFilter: string;
  fcTypeFilter: string;
  fcDueOnly: boolean;
  fcQueue: any[];
  fcCurrentId: string;
  fcFlipped: boolean;
  fcHintShown: boolean;
  fcStartMs: number;
  fcTimerHandle: any;
  quizSectionFilter: string;
  quizCurrentId: string;
  quizShowSummary: boolean;
  quizTimerHandle: any;
  quizActiveStartMs: number;
  quizState: QuizState;
  calcFlashTimer: any;
  calcTickTimer: any;
  calcAudioCtx: AudioContext | null;
  calcStore: any;
  calcSession: CalcSession;
  studioInited: boolean;
  SEED_ARTIFACTS: any[];
  tutorInited: boolean;
  tutorThreadsCache: any;
  tutorActiveSources: any[];
  tutorSeedRetrievalMeta: { intent: string; outcomeFilter: string; [key: string]: any };
  tutorActiveArtifactId: string;
  tutorArtifactMode: string;
  tutorMobilePane: string;
  tutorOverviewFilter: string;
  tutorThreadFolderFilter: string;
  tutorEditingNodeId: string;
  tutorPastingNodeId: string;
  tutorSideOpen: boolean;
  tutorBatchOpen: boolean;
  tutorSteerOpen: boolean;
  tutorRoutingOpen: boolean;
  tutorHashropeOpen: boolean;
  tutorBtwEphemeral: boolean;
  tutorBgMode: boolean;
  ephemeralSideMessages: any[];
  activeSynthBatchId: string;
  tutorBackupNoticeTimer: any;
  tutorLibraryOpen: boolean;
  tutorLibNoteEditorOpen: boolean;
  tutorLibFilter: string;
  tutorLibOrigin: string;
  tutorLibQuery: string;
  tutorLibPreviewItemId: string;
  tutorChatSubjectFilter: string;
  tutorChatFolderFilter: string;
  tutorChatArchiveFilter: string;
  tutorChatOrgOpen: boolean;
  tutorChatOrgTargetId: string;
  tutorCloudStudyChatsCache: any[];
  tutorCloudStudyChatSearchOut: any;
  tutorCloudStudyChatSearchTimer: any;
  tutorStudyChatStats: any;
  tutorStudyChatRenderSeq: number;
  activeArtifactBridgeNonce: string;
  activeArtifactIframe: HTMLIFrameElement | null;
  artifactQuizTimerHandle: any;
  mcpConnectors: any[];
  mcpResources: any[];
  mcpRuntimeMode: string;
  mcpLoadedOnce: boolean;
  mcpAddOpen: boolean;
  mcpLoadError: string;
  mcpInspectedId: string;
  mcpInspectorTab: string;
  mcpEvalReportsByServer: Map<string, any>;
  mcpEvalRunning: boolean;
  mcpRoutingConfig: any;
  mcpRouteProbeResult: any;
  mcpRoutingDiscoverResult: any;
  mcpEcosystemReport: any;
  mcpPoolStatus: any;
  mcpAsyncTasks: any[];
  mcpDirectoryProviders: any[];
  mcpDirectoryCallbackUrl: string;
  mcpDirectoryNotice: string;
  mcpDirectoryNoticeTone: string;
  mcpTokenDrawerProviderId: string;
  mcpCallbackHelpOpen: boolean;
  mcpOAuthConnectingProviderId: string;
  mcpOAuthPopupRef: any;
  mcpOAuthPollTimer: any;
  mcpMarketplaceCategory: string;
  mcpMarketplaceQuery: string;
  mcpMarketplaceServerItems: any[];
  mcpOAuthDiscovery: any;
  mcpRemoteConnecting: boolean;
  mcpActiveSubTab: string;
  mcpSelectedConnectorId: string;
  mcpPlaygroundResult: any;
  mcpPlaygroundLoading: boolean;
  mcpResourceResult: any;
  mcpResourceLoading: boolean;
  mcpWebSearchResult: any;
  mcpWebSearchSessionId: string;
  mcpProxyServerId: string;
  mcpProxyMethod: string;
  mcpProxyTierOverride: string;
  mcpProxyPendingConfirm: any;
  mcpGuardResult: any;
  mcpLineageSessionId: string;
  mcpLineageReport: any;
  mcpTelemetryByServer: Record<string, any>;
  mcpEvalHistory: any[];
  mcpDesignReport: any;
  mcpGatewaySummary: any;
  mcpGatewayDelegationResult: any;
  mcpTwoWaySummary: any;
  mcpReverseSummary: any;
  mcpReverseSseConnected: boolean;
  mcpCrossSiteSummary: any;
  mcpCrossSiteMstiResult: any;
  mcpCrossSiteSimResult: any;
  mcpAutoMcpCatalog: any;
  mcpAutoMcpPreview: any;
  tutorLastServerContextBudget: any;
  codingSessions: any[];
  codingActiveSessionId: string;
  codingActiveSubTab: string;
  codingDiffData: any;
  codingDiagData: any;
  codingTermLog: string;
  codingWs: WebSocket | null;
  codingWsConnectedId: string;
  codingPrModalOpen: boolean;
  codingLoading: boolean;
  codingNoticeMsg: string;
  codingNoticeTone: string;
  deployOpen: boolean;
  deployPlatformId: string;
  deployTemplates: any;
  deployLoadedOnce: boolean;
  edgeWorkspaceToken: string;
  edgeWorkspaceUnlocked: boolean;
  edgeAuthState: EdgeAuthState;
  edgePasskeys: any[];
  edgeRoutines: any[];
  edgeOutboxItems: any[];
  edgeFollowups: any[];
  edgeLocalNodeState: { node: any; lease: any };
  edgeCredentialEntries: any[];
  edgeOnePasswordStatus: any;
  edgeOnePasswordItems: any[];
  edgeWorkspaceOauthStatus: any;
  credVaultFormOpen: boolean;
  tasksFollowupFormOpen: boolean;
  edgeQuotaSummary: any;
  edgePushSubscribed: boolean;
  authModalOpen: boolean;
  edgeRevision: number;
  edgeWs: WebSocket | null;
  edgeWsStatus: string;
  edgeWsPingTimer: any;
  edgeWsReconnectTimer: any;
  edgeWsReconnectDelay: number;
  edgeSyncTimer: any;
  edgeSyncInFlight: boolean;
  edgeSyncPending: boolean;
  edgeVaultConnected: boolean;
  edgeUseExpressRelay: boolean;
  suppressEdgeSync: boolean;
  tutorNotifOpen: boolean;
  tutorRemindOpen: boolean;
  tutorRemindPreset: string;
  tutorShareOpen: boolean;
  edgeLastShare: any;
  tutorSplitOpen: boolean;
  tutorSplitThreadId: string;
  edgeNotifications: any[];
  edgeReminders: any[];
  tutorBriefOpen: boolean;
  workspaceMorningBriefState: MorningBriefState;
  recentQbatSnapshots: any[];
  lastSearchQbatMeta: any;
  tutorVoiceActive: boolean;
  tutorVoiceSurface: string;
  makeVoiceLastTranscript: string;
  tasksFilterMode: string;
  tasksServerJobs: any[];
  edgeIngestState: EdgeIngestState;
  edgeWebhookCreatedBanner: any;
  makeSelectedArtifactId: string;
  makeArtifactMode: string;
  makeRunState: MakeRunState;
  [key: string]: any;
}

declare global {
  interface Window {
    AI_KB_DATA?: any;
    webkitAudioContext?: typeof AudioContext;
    SpeechRecognition?: any;
    webkitSpeechRecognition?: any;
    __aiKbBooted?: boolean;
    __kbPackTextCache?: Record<string, string>;
    __runStudioKbFlashcardBuild?: ((...args: any[]) => any) | undefined;
    renderAllModes?: (() => void) | undefined;
  }
}
