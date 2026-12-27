// Playground feature facade — wires late-bound callbacks and re-exports public entry points.
import { pgBridge } from "./playground/state.js";
import { queueBranchForAiKb } from "./playground/drive-bridge.js";
import {
  persistDimSteerAxes,
  renderBanner,
  renderDynamicPanels,
  revokeAllStreamsForEdit,
  stopBranchStream,
  syncControlsToDom,
} from "./playground/render-panels.js";
import {
  initPlayground,
  loadMixIntoPlayground,
  renderPlaygroundView,
  runAgentPatch,
  runLivePeemJudge,
} from "./playground/runners-and-events.js";

pgBridge.syncControlsToDom = syncControlsToDom;
pgBridge.stopBranchStream = stopBranchStream;
pgBridge.revokeAllStreamsForEdit = revokeAllStreamsForEdit;
pgBridge.renderBanner = renderBanner;
pgBridge.persistDimSteerAxes = persistDimSteerAxes;
pgBridge.renderDynamicPanels = renderDynamicPanels;
pgBridge.queueBranchForAiKb = queueBranchForAiKb;
pgBridge.runAgentPatch = runAgentPatch;
pgBridge.runLivePeemJudge = runLivePeemJudge;

export { loadMixIntoPlayground, initPlayground, renderPlaygroundView };
