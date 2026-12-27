import { normalizeMcpSubTab, type McpSubTab } from "../mcp-helpers.js";
import { appState } from "../../core/state.js";
import { domEl } from "../../core/helpers.js";
import { wb } from "./state.js";
import {
  renderTwoWayBridgeCard,
  renderOverviewKpis,
  syncInspectedConnectorBar,
} from "./render-cards.js";
import {
  renderPlaygroundPane,
  renderSecurityPane,
  renderPoolPane,
  renderBenchmarksPane,
  renderDesignAndRoutingPane,
} from "./render-panes.js";

export function switchMcpSubTab(tab: string, opts: { load?: boolean } = {}): void {
  const normalized = normalizeMcpSubTab(tab);
  appState.mcpActiveSubTab = normalized;

  const bar = domEl("mcpSubTabBar");
  if (bar) {
    bar.querySelectorAll("button[data-mcp-subtab]").forEach((btn: any) => {
      const active = btn.dataset.mcpSubtab === normalized;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  }

  const paneMap: Record<McpSubTab, string> = {
    marketplace: "mcpPaneMarketplace",
    playground: "mcpPanePlayground",
    security: "mcpPaneSecurity",
    pool: "mcpPanePool",
    benchmarks: "mcpPaneBenchmarks",
    design: "mcpPaneDesign",
  };
  for (const [k, paneId] of Object.entries(paneMap)) {
    domEl(paneId)?.classList.toggle("hidden", k !== normalized);
  }

  renderMcpWorkbench();
  if (opts.load !== false) {
    void wb.refreshMcpWorkbenchForTab(normalized);
  }
}

export function renderMcpWorkbench(): void {
  renderOverviewKpis();
  syncInspectedConnectorBar();
  const sub = normalizeMcpSubTab(appState.mcpActiveSubTab);
  if (sub === "marketplace") renderTwoWayBridgeCard();
  else if (sub === "playground") renderPlaygroundPane();
  else if (sub === "security") renderSecurityPane();
  else if (sub === "pool") renderPoolPane();
  else if (sub === "benchmarks") renderBenchmarksPane();
  else if (sub === "design") renderDesignAndRoutingPane();
}

