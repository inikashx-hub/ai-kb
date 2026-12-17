#!/usr/bin/env node
/**
 * ProCut Offline Pre-Deployment Prompt Template Pruning CLI (arXiv:2508.02053)
 *
 * Usage:
 *   node bin/procut-prune.mjs [--out dist/procut-manifest.json] [--target-reduction 0.68] [--traces path.json] [--check] [--json]
 *
 * Analyzes static system prompts, built-in domain packs, and curated MCP connector
 * templates offline before deployment and emits a verified pruned manifest with
 * zero runtime code or latency added to the serving path.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  DEFAULT_TARGET_REDUCTION_RATIO,
  runProCutOfflineSuite,
  verifyProCutManifestIntegrity,
} from '../web/lib/procut-pruning-core.mjs';
import { buildTutorSystemPromptCore } from '../web/lib/agent-runtime-core.mjs';
import { BUILTIN_DOMAIN_PACKS } from '../web/lib/domain-packs-core.mjs';
import { CURATED_MCP_DIRECTORY } from '../web/lib/mcp-directory-core.mjs';

export function buildDefaultOfflineEvalTraces() {
  return [
    {
      id: 'trace-worker-kb-calc',
      targetRole: 'worker',
      domainPackId: 'sbi-po-2027',
      connectorIds: ['curated-notion', 'curated-slack'],
      taskQuery: 'Verify compound interest ratio trap from KB and check Notion study page',
      usedTools: ['search_kb_hybrid', 'grep_kb_corpus', 'wasm_run_python', 'notion_search', 'notion_read_page'],
      requiredProtocols: ['citations', 'track'],
      weight: 1.5,
    },
    {
      id: 'trace-coord-swe-triage',
      targetRole: 'coordinator',
      domainPackId: 'software-engineering',
      connectorIds: ['curated-github', 'curated-linear', 'curated-slack'],
      taskQuery: 'Triage PR regression, read Linear ENG-42 issue, and summarize postmortem risks',
      usedTools: ['search_kb_hybrid', 'vm_read_file', 'github_list_repo_issues', 'github_read_issue_or_pr', 'linear_read_issue', 'slack_search_messages'],
      requiredProtocols: ['citations', 'artifact'],
      weight: 1.4,
    },
    {
      id: 'trace-research-ptc',
      targetRole: 'synthesizer',
      domainPackId: 'general-research',
      connectorIds: ['curated-notion', 'curated-github'],
      taskQuery: 'Batch search across KB and email digest, restore tool placeholder if needed',
      usedTools: ['ptc_exec', 'restore_tool_output', 'ws_gmail_search_messages', 'ws_drive_search_files', 'query_episodic_timeline'],
      requiredProtocols: ['citations', 'memory'],
      weight: 1.2,
    },
  ];
}

function parseCliArgs(argv = []) {
  const opts = {
    outPath: 'dist/procut-manifest.json',
    tracesPath: '',
    targetReductionRatio: DEFAULT_TARGET_REDUCTION_RATIO,
    checkOnly: false,
    jsonOutput: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i] || '');
    if (a === '--out' && argv[i + 1]) {
      opts.outPath = String(argv[++i]);
    } else if (a === '--traces' && argv[i + 1]) {
      opts.tracesPath = String(argv[++i]);
    } else if (a === '--target-reduction' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0 && n <= 0.85) {
        opts.targetReductionRatio = n;
      }
    } else if (a === '--check') {
      opts.checkOnly = true;
    } else if (a === '--json') {
      opts.jsonOutput = true;
    }
  }
  return opts;
}

export function runProCutCli(argv = []) {
  const opts = parseCliArgs(argv);
  let evalCases = buildDefaultOfflineEvalTraces();
  if (opts.tracesPath) {
    const resolvedTraces = path.resolve(opts.tracesPath);
    const raw = JSON.parse(fs.readFileSync(resolvedTraces, 'utf8'));
    if (Array.isArray(raw) && raw.length > 0) {
      evalCases = raw;
    }
  }

  const staticPrompts = ['worker', 'coordinator', 'critic', 'synthesizer', 'side'].map((role) => ({
    targetId: `tutor_system_prompt:${role}`,
    promptText: buildTutorSystemPromptCore({
      threadRole: role,
      toolsEnabled: role !== 'side',
      activePack: BUILTIN_DOMAIN_PACKS[0],
      mcpConnectors: CURATED_MCP_DIRECTORY.map((c) => ({
        id: c.connectorId,
        name: c.name,
        transport: c.defaultExecutionMode,
        enabled: true,
        tools: c.tools,
      })),
    }),
  }));

  const manifest = runProCutOfflineSuite({
    staticPrompts,
    domainPacks: BUILTIN_DOMAIN_PACKS,
    connectors: CURATED_MCP_DIRECTORY,
    evalCases,
    targetReductionRatio: opts.targetReductionRatio,
  });

  const verification = verifyProCutManifestIntegrity(manifest);
  if (!verification.ok) {
    throw new Error(`ProCut manifest verification failed: ${verification.errors.join(', ')}`);
  }

  if (!opts.checkOnly && opts.outPath) {
    const outAbs = path.resolve(opts.outPath);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }

  return { opts, manifest, verification };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { opts, manifest } = runProCutCli(process.argv.slice(2));
  if (opts.jsonOutput) {
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    const s = manifest.summary;
    const pct = (s.tokenSavingsRatio * 100).toFixed(1);
    process.stdout.write(
      `ProCut (${manifest.version}): ${s.targetCount} targets | ${s.baselineTokens} -> ${s.prunedTokens} est tokens (-${pct}%) | pruned=${s.prunedBlocks} compressed=${s.compressedBlocks} protected=${s.protectedBlocks} | safetyInvariantsPreserved=${s.safetyInvariantsPreserved}\n`
    );
  }
}
