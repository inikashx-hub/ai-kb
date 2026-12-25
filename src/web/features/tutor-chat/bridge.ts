// Late-bound callback container breaking circular imports across tutor-chat submodules.
export const tcBridge = {
  ambientInsightInputTimer: null as any,
  executeThreadTurn: null as unknown as (...args: any[]) => Promise<any>,
  refreshContextInspector: null as unknown as () => Promise<void>,
  setPlanMode: null as unknown as (enabled: boolean) => void,
  renderTutorAll: null as unknown as () => void,
  refreshRewindCheckpoints: null as unknown as () => Promise<void>,
  refreshLspConfig: null as unknown as () => Promise<void>,
  refreshBranchStackView: null as unknown as () => Promise<void>,
  refreshStratumMemoryView: null as unknown as (doRefreshIndex?: boolean, keepNotice?: boolean) => Promise<void>,
  setSurfacePopoverOpen: null as unknown as (open: boolean, tab?: "sandbox" | "teleport" | "ide") => void,
  setContextPopoverOpen: null as unknown as (open: boolean) => void,
  setRewindPopoverOpen: null as unknown as (open: boolean) => void,
  setCodeIntelPopoverOpen: null as unknown as (open: boolean, tab?: "lsp" | "security" | "stack" | "ship" | "stratum") => void,
  setExtPopoverOpen: null as unknown as (open: boolean, tab?: "hooks" | "skills" | "team") => void,
  updateContextBudgetBadge: null as unknown as (breakdown: any) => void,
  renderContextInspector: null as unknown as (payload?: { breakdown?: any; repoRules?: any }) => void,
};
