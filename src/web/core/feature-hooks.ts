export interface BoundaryCheckContext {
  kind?: string;
  prevFocusState?: any;
}

export interface FeatureHooks {
  // Mode view renderers invoked by navigation.ts
  refreshLiveCoachVisibility: () => void;
  renderJourney: () => void;
  renderSemantic: () => void;
  renderKeysTab: () => void;
  initAndRenderMake: () => void;
  initPacksUI: () => void;
  renderPacksList: () => void;
  renderDocSearch: () => void;
  renderFlashcardsPane: () => void;
  renderStudioStats: () => void;
  renderQuizPane: () => void;
  switchStudioSubMode: (sub: string) => void;
  renderCalcPane: () => void;
  getClientFocusState: (opts?: { activeMode?: string }) => any;
  refreshTasksData: () => Promise<void> | void;
  renderBoundaryProactiveNudge: () => void;
  scheduleBoundaryProactiveCheck: (ctx?: BoundaryCheckContext) => void;
  renderTutorAll: () => void;
  enterMcpTab: (sub?: string) => void;
  renderPlaygroundView: () => void;

  // Cross-feature callbacks breaking cycles inside src/web/features/
  renderTasksRoutinesList: () => void;
  openProjectTutorWithSeed: (seed: any, opts?: any) => Promise<void> | void;
  executeThreadTurn: (threadId: string, opts?: any) => Promise<void> | void;
  loadMcpConnectors: (opts?: { quiet?: boolean }) => Promise<any> | void;
}

const NOOP = () => {};

const defaultHooks: FeatureHooks = {
  refreshLiveCoachVisibility: NOOP,
  renderJourney: NOOP,
  renderSemantic: NOOP,
  renderKeysTab: NOOP,
  initAndRenderMake: NOOP,
  initPacksUI: NOOP,
  renderPacksList: NOOP,
  renderDocSearch: NOOP,
  renderFlashcardsPane: NOOP,
  renderStudioStats: NOOP,
  renderQuizPane: NOOP,
  switchStudioSubMode: NOOP,
  renderCalcPane: NOOP,
  getClientFocusState: () => null,
  refreshTasksData: NOOP,
  renderBoundaryProactiveNudge: NOOP,
  scheduleBoundaryProactiveCheck: NOOP,
  renderTutorAll: NOOP,
  enterMcpTab: NOOP,
  renderPlaygroundView: NOOP,
  renderTasksRoutinesList: NOOP,
  openProjectTutorWithSeed: NOOP,
  executeThreadTurn: NOOP,
  loadMcpConnectors: NOOP,
};

const activeHooks: FeatureHooks = { ...defaultHooks };

export function registerFeatureHooks(partial: Partial<FeatureHooks>): void {
  Object.assign(activeHooks, partial);
}

export function getFeatureHooks(): FeatureHooks {
  return activeHooks;
}
