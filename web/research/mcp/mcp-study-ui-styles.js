export const STUDY_ARTIFACT_STATIC_CSS = `:root {
    color-scheme: dark;
    --bg: #0b111e;
    --surface: #121a2c;
    --surface-2: #192338;
    --border: #26334d;
    --text: #e2e8f0;
    --muted: #94a3b8;
    --accent: #3b82f6;
    --accent-soft: rgba(59, 130, 246, 0.16);
    --ok: #22c55e;
    --warn: #f59e0b;
    --err: #ef4444;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 14px;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
    font-size: 13px;
    line-height: 1.48;
  }
  .shell { display: flex; flex-direction: column; gap: 12px; }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 10px;
  }
  .head h1 { margin: 0; font-size: 15px; font-weight: 700; color: #f8fafc; }
  .meta-line { font-size: 12px; color: var(--muted); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: var(--card-pad, 12px);
    min-width: 0;
  }
  .kg-wrap { overflow-x: auto; max-width: 100%; margin-bottom: 8px; }
  .kg-wrap svg { display: block; width: 100%; height: auto; }
  body.rav-wrap #artTitle,
  body.rav-wrap .panel,
  body.rav-wrap .list-item,
  body.rav-wrap .node-btn,
  body.rav-wrap .edge-chip,
  body.rav-wrap .meta-line,
  body.rav-wrap .ledger-meaning,
  body.rav-wrap .scaffold-tier-cell,
  body.rav-wrap .contrast-col,
  body.rav-wrap .contrast-table th,
  body.rav-wrap .contrast-table td,
  body.rav-wrap .jit-callout-head,
  body.rav-wrap .jit-callout-body,
  body.rav-wrap .trace-bar-label {
    white-space: normal;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .panel-title { font-size: 12px; font-weight: 600; color: #cbd5e1; margin: 0 0 8px; }
  .node-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .node-btn {
    text-align: left;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease;
  }
  .node-btn:hover { border-color: var(--accent); }
  .node-btn.active { border-color: var(--accent); background: var(--accent-soft); color: #bfdbfe; }
  .node-detail {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    font-size: 12.5px;
    color: #cbd5e1;
  }
  .formula {
    display: inline-block;
    margin-top: 4px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    color: #93c5fd;
  }
  .param-row { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
  .param-head { display: flex; justify-content: space-between; font-size: 12px; color: #cbd5e1; font-variant-numeric: tabular-nums; }
  input[type="range"] { width: 100%; accent-color: var(--accent); cursor: pointer; }
  .viz-wrap { margin-top: 6px; background: #0e1626; border: 1px solid var(--border); border-radius: 6px; padding: 8px; }
  .viz-caption { font-size: 12px; color: var(--muted); margin-top: 4px; font-variant-numeric: tabular-nums; }
  .options { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 10px; }
  .opt-btn {
    text-align: left;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 12.5px;
    cursor: pointer;
  }
  .opt-btn:hover { border-color: var(--accent); }
  .opt-btn.selected { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .btn {
    min-height: 34px;
    padding: 6px 12px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
  .btn-primary:hover { background: #1d4ed8; }
  .btn:hover { border-color: var(--accent); }
  .feedback {
    margin-top: 10px;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: #0e1626;
    font-size: 12.5px;
  }
  .feedback.ok { border-color: rgba(34, 197, 94, 0.5); color: #bbf7d0; }
  .feedback.err { border-color: rgba(239, 68, 68, 0.5); color: #fecaca; }
  .feedback.hint { border-color: rgba(245, 158, 11, 0.45); color: #fde68a; }
  .stats-line { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; margin-left: auto; }
  .edge-row { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
  .edge-chip {
    font-size: 11px;
    color: #93c5fd;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 2px 6px;
  }
  .subtabs { display: flex; gap: 6px; margin-bottom: 8px; }
  .tab-btn {
    padding: 4px 10px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .tab-btn.active { border-color: var(--accent); background: var(--accent-soft); color: #bfdbfe; }
  .list-stack { display: flex; flex-direction: column; gap: 6px; }
  .list-item {
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: #0e1626;
    font-size: 12px;
  }
  .step-card {
    display: block;
    width: 100%;
    text-align: left;
    color: var(--text);
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease;
  }
  .step-card:hover { border-color: var(--accent); }
  .step-card.active { border-color: var(--accent); background: var(--accent-soft); }
  .step-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .chunk-tag {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: #93c5fd;
    background: #121a2c;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 5px;
  }
  .viz-series-btn { cursor: pointer; outline: none; }
  .viz-series-btn:hover rect.bar-fill, .viz-series-btn.active rect.bar-fill { stroke: #93c5fd; stroke-width: 1.5; }
  .viz-series-btn:focus-visible rect.bar-fill { stroke: #f8fafc; stroke-width: 2; }
  .prov-panel {
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    font-size: 12px;
  }
  .prov-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 6px; }
  @media (max-width: 640px) { .prov-grid { grid-template-columns: 1fr; } }
  .prov-kv { background: var(--surface); border: 1px solid var(--border); border-radius: 5px; padding: 6px 8px; }
  .prov-k { font-size: 10.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .prov-v { font-size: 12px; color: var(--text); margin-top: 2px; word-break: break-word; }
  .prov-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #bfdbfe; }
  .prov-assumptions { margin: 4px 0 0; padding-left: 16px; color: #cbd5e1; font-size: 11.5px; }
  .list-item strong { color: #f1f5f9; }
  .list-item-meta { color: var(--muted); font-size: 11.5px; margin-top: 2px; }
  .q-tabs { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; }
  .view-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .view-tab {
    flex: 1 1 120px;
    min-height: 32px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease, color .15s ease;
  }
  .view-tab:hover { color: var(--text); border-color: var(--border); background: var(--surface-2); }
  .view-tab.active { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; }
  .sync-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 6px;
    font-size: 11.5px;
    color: var(--muted);
  }
  .sync-strip strong { color: #dbeafe; }
  .sync-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: #93c5fd;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
  }
  .kg-wrap {
    margin-bottom: 10px;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px;
  }
  .kg-node { cursor: pointer; outline: none; }
  .kg-node rect { transition: stroke .15s ease, fill .15s ease; }
  .kg-node:hover rect { stroke: #60a5fa; }
  .kg-node.active rect { stroke: #3b82f6; stroke-width: 2; fill: rgba(59, 130, 246, 0.24); }
  .explainer-card {
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: #0e1626;
    transition: border-color .15s ease, background .15s ease;
  }
  .explainer-card.active { border-color: var(--accent); background: var(--accent-soft); }
  .explainer-span-btn {
    display: block;
    width: 100%;
    text-align: left;
    background: transparent;
    border: 0;
    padding: 0;
    color: var(--text);
    cursor: pointer;
    font-size: 12.5px;
  }
  .analogy-box {
    margin-top: 8px;
    padding: 7px 10px;
    border-left: 3px solid var(--accent);
    background: rgba(59, 130, 246, 0.08);
    border-radius: 0 5px 5px 0;
    font-size: 12px;
    color: #cbd5e1;
  }
  .micro-check {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px dashed var(--border);
  }
  .micro-opts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .micro-opt {
    padding: 5px 9px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 11.5px;
    cursor: pointer;
  }
  .micro-opt:hover { border-color: var(--accent); }
  .micro-opt.ok { border-color: rgba(34, 197, 94, 0.65); background: rgba(34, 197, 94, 0.14); color: #bbf7d0; }
  .micro-opt.err { border-color: rgba(239, 68, 68, 0.65); background: rgba(239, 68, 68, 0.14); color: #fecaca; }
  .timeline-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }
  .timeline-rail {
    display: flex;
    gap: 6px;
    margin-bottom: 10px;
    flex-wrap: wrap;
  }
  .tl-dot {
    flex: 1 1 80px;
    text-align: left;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .tl-dot.done { border-color: rgba(34, 197, 94, 0.45); color: #bbf7d0; }
  .tl-dot.active { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; }
  .tl-focus {
    padding: 10px 12px;
    border-radius: 7px;
    border: 1px solid rgba(59, 130, 246, 0.45);
    background: rgba(59, 130, 246, 0.08);
    margin-bottom: 10px;
  }
  .trace-card {
    padding: 11px 12px;
    border-radius: 8px;
    border: 1px solid rgba(59, 130, 246, 0.35);
    background: #0e1626;
    margin-bottom: 10px;
  }
  .trace-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .trace-scrubber-row { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
  .trace-scrubber-row input[type="range"] { flex: 1; accent-color: var(--accent); cursor: pointer; }
  .trace-badge {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(59, 130, 246, 0.45);
    background: var(--accent-soft);
    color: #dbeafe;
    white-space: nowrap;
  }
  .trace-speed {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 6px;
    font-size: 11px;
    cursor: pointer;
  }
  .trace-visual-stage {
    margin: 8px 0 10px;
    padding: 8px;
    border-radius: 8px;
    border: 1px solid rgba(59, 130, 246, 0.25);
    background: #09101d;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }
  .trace-visual-caption { font-size: 11px; color: #94a3b8; text-align: center; }
  .trace-bars { display: flex; flex-direction: column; gap: 5px; margin: 8px 0; }
  .trace-bar-row { display: grid; grid-template-columns: 118px 1fr 64px; gap: 8px; align-items: center; font-size: 11px; }
  .trace-bar-label { color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trace-bar-track { height: 10px; border-radius: 999px; background: #1e293b; overflow: hidden; position: relative; }
  .trace-bar-fill { height: 100%; border-radius: 999px; background: #3b82f6; }
  .trace-bar-fill.highlight { background: #22c55e; }
  .trace-bar-fill.neg { background: #f59e0b; }
  .trace-bar-val { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #dbeafe; font-variant-numeric: tabular-nums; }
  .trace-state-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); gap: 6px; margin-bottom: 8px; }
  .trace-kv { padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); }
  .trace-kv-k { font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .trace-kv-v { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #e2e8f0; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .trace-diff-row { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
  .trace-diff-chip {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    padding: 2px 7px;
    border-radius: 5px;
    border: 1px solid rgba(34, 197, 94, 0.4);
    background: rgba(34, 197, 94, 0.08);
    color: #bbf7d0;
  }
  .trace-diff-chip.neg { border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.08); color: #fde68a; }
  .slide-deck {
    padding: 14px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: #0e1626;
  }
  .slide-bullets { margin: 8px 0 10px; padding-left: 18px; color: #cbd5e1; font-size: 12.5px; }
  .slide-bullets li { margin-bottom: 4px; }
  .narration-box {
    margin-top: 10px;
    padding: 9px 11px;
    border-radius: 6px;
    border: 1px solid rgba(148, 163, 184, 0.35);
    background: var(--surface);
    color: #cbd5e1;
    font-size: 12px;
    line-height: 1.5;
  }
  .slide-nav { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
  .gg-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
  @media (max-width: 640px) { .gg-grid { grid-template-columns: 1fr; } }
  .gg-card {
    padding: 9px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: #0e1626;
    font-size: 12px;
  }
  .gg-card.glows { border-color: rgba(34, 197, 94, 0.5); }
  .gg-card.grows { border-color: rgba(245, 158, 11, 0.5); }
  .gg-card ul { margin: 5px 0 0; padding-left: 16px; color: #cbd5e1; }
  .q-tab-matched { border-color: rgba(59, 130, 246, 0.75); }
  .malleable-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    padding: 8px 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .malleable-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .malleable-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    white-space: nowrap;
  }
  .malleable-seg {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .malleable-btn {
    padding: 4px 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background .15s ease, color .15s ease;
  }
  .malleable-btn:hover { color: var(--text); }
  .malleable-btn.active { background: var(--accent-soft); color: #dbeafe; }
  .malleable-btn:focus-visible, .malleable-select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .malleable-select {
    background: #0e1626;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .malleable-status {
    margin-left: auto;
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .scaffold-note {
    margin: 6px 0 8px;
    padding: 7px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: #0e1626;
    font-size: 12px;
    color: #cbd5e1;
  }
  .adapt-note {
    margin-top: 4px;
    font-size: 11.5px;
    color: #93c5fd;
  }
  .ledger-panel {
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 9px 11px;
  }
  .ledger-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 7px;
  }
  .ledger-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 6px;
  }
  .ledger-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    text-align: left;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    font-size: 11.5px;
    transition: border-color .15s ease, background .15s ease;
  }
  .ledger-item:hover { border-color: var(--accent); }
  .ledger-item.active { border-color: var(--accent); background: var(--accent-soft); }
  .ledger-swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    flex-shrink: 0;
    margin-top: 3px;
  }
  .ledger-sym {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 700;
    color: #f8fafc;
  }
  .ledger-units {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: var(--muted);
  }
  .ledger-meaning {
    font-size: 11px;
    color: #cbd5e1;
    margin-top: 2px;
    line-height: 1.35;
  }
  .sym-inline-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: #cbd5e1;
  }
  .sym-dot {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    display: inline-block;
    flex-shrink: 0;
  }
  .scaffold-ladder {
    margin: 8px 0 10px;
    padding: 9px 10px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: #0e1626;
  }
  .scaffold-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 6px;
    margin-bottom: 6px;
    font-size: 12px;
  }
  .scaffold-steps {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
    margin-bottom: 7px;
  }
  @media (max-width: 640px) { .scaffold-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .scaffold-tier-cell {
    padding: 4px 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--surface);
    font-size: 10.5px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scaffold-tier-cell.done { border-color: rgba(34, 197, 94, 0.45); color: #bbf7d0; }
  .scaffold-tier-cell.active { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; font-weight: 600; }
  .scaffold-meta-line {
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    margin-bottom: 5px;
  }
  .scaffold-prompt-box {
    font-size: 12px;
    color: #fde68a;
    background: rgba(245, 158, 11, 0.08);
    border: 1px solid rgba(245, 158, 11, 0.35);
    border-radius: 5px;
    padding: 6px 9px;
  }
  .scaffold-prompt-box.revealed {
    color: #bbf7d0;
    background: rgba(34, 197, 94, 0.09);
    border-color: rgba(34, 197, 94, 0.4);
  }
  @media (max-width: 640px) {
    .malleable-strip { flex-direction: column; align-items: stretch; gap: 8px; }
    .malleable-group { justify-content: space-between; }
    .malleable-status { margin-left: 0; text-align: right; }
  }
  .jit-callout-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid rgba(245, 158, 11, 0.42);
    background: rgba(245, 158, 11, 0.08);
  }
  .jit-callout-bar.hidden { display: none !important; }
  .jit-callout-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    border-radius: 6px;
    background: rgba(11, 17, 30, 0.55);
    border-left: 3px solid var(--warn);
  }
  .jit-callout-item.high { border-left-color: var(--err); }
  .jit-callout-item.info { border-left-color: var(--accent); }
  .jit-callout-head { font-size: 11.5px; font-weight: 600; color: #fde68a; }
  .jit-callout-item.high .jit-callout-head { color: #fecaca; }
  .jit-callout-item.info .jit-callout-head { color: #bfdbfe; }
  .jit-callout-body { font-size: 11.5px; color: var(--text); }
  .contrast-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border-radius: 8px;
    border: 1px solid rgba(59, 130, 246, 0.48);
    background: rgba(30, 41, 59, 0.55);
  }
  .contrast-panel.hidden { display: none !important; }
  .contrast-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  @media (max-width: 640px) { .contrast-cols { grid-template-columns: 1fr; } }
  .contrast-col {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 9px 11px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .contrast-col.a { border-top: 3px solid #f43f5e; }
  .contrast-col.b { border-top: 3px solid #14b8a6; }
  .contrast-col-title { font-size: 12.5px; font-weight: 700; color: #f8fafc; }
  .contrast-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  .contrast-table th, .contrast-table td {
    border: 1px solid var(--border);
    padding: 5px 7px;
    text-align: left;
    vertical-align: top;
  }
  .contrast-table th { background: rgba(15, 23, 42, 0.7); color: #cbd5e1; font-weight: 600; }
  .contrast-check {
    font-size: 11.5px;
    color: #dbeafe;
    background: rgba(59, 130, 246, 0.12);
    border: 1px solid rgba(59, 130, 246, 0.35);
    border-radius: 6px;
    padding: 6px 9px;
  }
  .view-pane.hidden { display: none !important; }`;
//# sourceMappingURL=mcp-study-ui-styles.js.map