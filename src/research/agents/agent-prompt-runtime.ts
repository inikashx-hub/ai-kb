/**
 * agent-prompt-runtime.ts
 *
 * Shared pure-ESM system prompt builder, artifact/memory/wait parsers,
 * workspace OAuth token merging, and checkpoint token sanitization.
 * Extracted from agent-runtime.ts to keep runtime domains modular.
 */

import {
  buildToolInstructionsSection,
  extractTrackTags,
  formatProjectSourcePromptHeader,
  parseMemoryNotesFromResponse,
  parseWaitRequestFromResponse,
} from '../studio/project-helpers.js';
import { DEFAULT_DOMAIN_PACK_ID, getBuiltInDomainPack, isCodeDomainPack } from '../studio/domain-packs.js';
import { extractTransientWorkspaceTokens, mergeWorkspaceTokenMaps } from '../workspace/workspace-core.js';
import { canonicalizeSystemPromptSections } from './contextpilot.js';
import { isStudyArtifactWidgetToolName } from '../mcp/mcp-study-ui-bridge.js';
import { logSwallowed } from '../error-log.js';

export { extractTrackTags };

type UnknownRecord = Record<string, unknown>;

interface McpConnectorLike {
  id?: string;
  name?: string;
  enabled?: boolean;
  transport?: string;
  tools?: Array<{ name?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

interface PromptSourceLike {
  citeKey?: string;
  title?: string;
  relPath?: string;
  text?: string;
  [key: string]: unknown;
}

export function parseMemoryNotes(rawText: string) {
  return parseMemoryNotesFromResponse(rawText);
}

export function mergeMemoryLines(existing: string, additions: string[], maxChars = 6000): string {
  const cap = Number.isFinite(Number(maxChars)) ? Math.max(0, Math.trunc(Number(maxChars))) : 6000;
  if (cap === 0) return '';
  const lines = String(existing || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(l => l.trimEnd())
    .filter(l => l.trim().length > 0);
  const seen = new Set(lines.map(l => l.replace(/^[-*•]\s*/, '').trim().toLowerCase()));
  for (const note of additions || []) {
    const clean = String(note || '').replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim();
    if (clean.length < 4) continue;
    const norm = clean.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    lines.push(`- ${clean}`);
  }
  let totalLen = lines.reduce((sum, l, idx) => sum + l.length + (idx > 0 ? 1 : 0), 0);
  let startIdx = 0;
  while (totalLen > cap && startIdx < lines.length - 1) {
    totalLen -= lines[startIdx].length + 1;
    startIdx += 1;
  }
  return lines.slice(startIdx).join('\n').slice(0, cap);
}

export function parseWaitTag(rawText: string) {
  return parseWaitRequestFromResponse(rawText);
}

export interface ParsedArtifact {
  id: string;
  title: string;
  type: string;
  content: string;
}

export function parseArtifacts(
  rawText: string,
  idPrefix = 'art',
  { artifactLabel = 'Workspace Artifact' }: { artifactLabel?: string } = {}
): { cleanText: string; artifacts: ParsedArtifact[] } {
  const artifacts: ParsedArtifact[] = [];
  let seq = 0;
  const labelStem = String(artifactLabel || 'Workspace Artifact').trim() || 'Workspace Artifact';
  const closedRe = /<(kb-artifact|artifact)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  const cleanText = String(rawText || '').replace(closedRe, (_m, _tag, attrStr, body) => {
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr || '')) !== null) {
      attrs[am[1].toLowerCase()] = (am[2] ?? am[3] ?? '').trim();
    }
    const content = String(body || '').trim();
    if (!content) return '';
    seq += 1;
    const id = `${idPrefix}-${seq}`;
    const rawType = (attrs.type || '').trim().toLowerCase();
    const type = ['html', 'svg', 'quiz', 'table', 'markdown', 'json', 'code', 'mermaid', 'diff', 'text'].includes(rawType)
      ? rawType
      : (/^(?:<!doctype html|<html|<svg)/i.test(content) ? 'html' : 'markdown');
    const title = (attrs.title || '').trim() || `${labelStem} ${seq}`;
    artifacts.push({ id, title, type, content });
    return `\n\n[[ARTIFACT:${id}|${title}|${type}]]\n\n`;
  });
  return { cleanText, artifacts };
}

/**
 * Resolve effective Google Workspace OAuth tokens by merging ephemeral request
 * headers/body tokens over sealed Vault tokens (only when same-origin/internal).
 */
export async function resolveMergedWorkspaceTokensCore({
  request = null,
  activePack = null,
  seedTokens = null,
  resolveVaultedTokensAsync = null,
  allowVault = true,
  preferTransient = true,
}: {
  request?: unknown;
  activePack?: { id?: string; workspaceSlots?: unknown; [key: string]: unknown } | null;
  seedTokens?: Record<string, string> | null;
  resolveVaultedTokensAsync?: ((ctx: { packId?: string; slotDefs?: unknown }) => Promise<Record<string, string>>) | null;
  allowVault?: boolean;
  preferTransient?: boolean;
} = {}) {
  const pack = activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
  const transient = {
    ...(seedTokens && typeof seedTokens === 'object' ? seedTokens : {}),
    ...(request ? extractTransientWorkspaceTokens(request, pack?.workspaceSlots) : {}),
  };
  let vaulted: Record<string, string> = {};
  if (allowVault && typeof resolveVaultedTokensAsync === 'function') {
    try {
      vaulted = await resolveVaultedTokensAsync({
        packId: pack?.id,
        slotDefs: pack?.workspaceSlots,
      });
    } catch (err) {
      logSwallowed('agent-runtime:resolveMergedWorkspaceTokensCore', err);
    }
  }
  return preferTransient
    ? mergeWorkspaceTokenMaps(transient, vaulted, pack?.workspaceSlots)
    : mergeWorkspaceTokenMaps(vaulted, transient, pack?.workspaceSlots);
}

/**
 * Shared system prompt builder across Express and Cloudflare Worker tutors.
 */
export function buildTutorSystemPromptLayoutCore({
  instructions = '',
  sources = [],
  conflicts = [],
  preferArtifact = false,
  visualArtifacts = false,
  projectMemory = '',
  knowledgeGraphContext = '',
  threadRole = 'worker',
  toolsEnabled = false,
  mcpConnectors = [],
  activePack = null,
  maxSources = 14,
  maxSourceChars = 12000,
  readDiskSource = null,
  priorSourceOrder = [],
  standingRulesPrompt = '',
  securityPolicyParts = [],
  trustedPolicyParts = [],
  untrustedDynamicSections = [],
  codingSessionContext = '',
  repoRulesContext = '',
  planMode = false,
  socraticFrictionContext = '',
  maxTotalChars = 60_000,
  untrustedDynamicMaxChars = 12_000,
}: {
  instructions?: string;
  sources?: PromptSourceLike[];
  conflicts?: Array<{ recencyNote?: string; [key: string]: unknown }>;
  preferArtifact?: boolean;
  visualArtifacts?: boolean;
  projectMemory?: string;
  knowledgeGraphContext?: string;
  threadRole?: string;
  toolsEnabled?: boolean;
  mcpConnectors?: McpConnectorLike[];
  activePack?: { id?: string; name?: string; persona?: Record<string, string | undefined>; [key: string]: unknown } | null;
  maxSources?: number;
  maxSourceChars?: number;
  readDiskSource?: ((relPath: string) => string) | null;
  priorSourceOrder?: string[];
  standingRulesPrompt?: string;
  securityPolicyParts?: string[];
  trustedPolicyParts?: string[];
  untrustedDynamicSections?: Array<{ heading: string; body: string }>;
  codingSessionContext?: string;
  repoRulesContext?: string;
  planMode?: boolean;
  socraticFrictionContext?: string;
  maxTotalChars?: number;
  untrustedDynamicMaxChars?: number;
} = {}) {
  const pack = activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
  const isCodePack = isCodeDomainPack(pack);
  const packName = String(pack?.name || 'Workspace').trim() || 'Workspace';
  const roleLabel = String(pack?.persona?.roleLabel || 'Project Assistant & Knowledge Specialist').trim();
  const groundingGuidance =
    String(pack?.persona?.groundingGuidance || '').trim() ||
    `what is missing from loaded sources before giving general ${packName} guidance`;
  const styleDirective =
    String(pack?.persona?.styleDirective || '').trim() ||
    `Keep explanations concise, structured, and high-signal for ${packName}.`;
  const trackerTagHint =
    pack?.persona?.trackerTagHint ||
    '[TRACK | Subject: <Area> | Topic: <Topic> | Platform: <Source> | Error: <Issue> | Action: <1-line action>]';
  const clarificationHint = pack?.persona?.clarificationHint || 'scope, depth, or target deliverable format';
  const quizTopicHint = pack?.persona?.quizDefaultTopic || 'General';
  const customCoordPersona = String(pack?.persona?.coordinatorPrompt || '').trim();
  const customWorkerPersona = String(pack?.persona?.workerPrompt || '').trim();

  const staticParts: string[] = [
    `You are the dedicated ${packName} ${roleLabel} working inside the user's curated workspace.`,
    'Follow the Project Instructions below strictly while grounding every factual claim in the numbered Project Knowledge Sources.',
    '',
    '### Grounding & Citation Rules',
    '- When referencing rules, numbers, edge cases, or examples from a loaded source, cite it inline with [S1], [S2], etc.',
    `- If the loaded sources do not cover part of the question, state clearly ${groundingGuidance}.`,
    `- ${styleDirective}`,
    `- Whenever you diagnose a gap, bug, or recurring issue, append a single structured line at the end: ${trackerTagHint}`,
    '- If you uncover a reusable rule, recurring blind spot, or cross-topic pattern worth sharing with sibling worker threads, optionally append <kb-memory>- Concise 1-line takeaway</kb-memory> at the end.',
  ];

  if (customCoordPersona && threadRole === 'coordinator') {
    staticParts.push('', `### Domain Pack Persona (${packName})`, customCoordPersona);
  } else if (customWorkerPersona && threadRole !== 'coordinator' && threadRole !== 'side') {
    staticParts.push('', `### Domain Pack Worker Directive (${packName})`, customWorkerPersona);
  }

  if (toolsEnabled && threadRole !== 'side') {
    staticParts.push('', buildToolInstructionsSection(threadRole, { activePack: pack }));
    const activeMcp = (Array.isArray(mcpConnectors) ? mcpConnectors : [])
      .filter((c: McpConnectorLike) => c && c.enabled !== false && Array.isArray(c.tools) && c.tools.length > 0)
      .slice()
      .sort((a: McpConnectorLike, b: McpConnectorLike) => String(a.id || a.name || '').localeCompare(String(b.id || b.name || '')));
    if (activeMcp.length) {
      const mcpLines = activeMcp
        .map((c: McpConnectorLike) => {
          const visibleTools = (c.tools || [])
            .map((t: { name?: string }) => String(t?.name || '').trim())
            .filter((name: string) => Boolean(name) && (Boolean(visualArtifacts) || !isStudyArtifactWidgetToolName(name, { connector: c, tool: { name } })));
          return visibleTools.length
            ? `- ${c.name} (${c.transport}): ${visibleTools.slice(0, 8).join(', ')}`
            : '';
        })
        .filter(Boolean);
      if (mcpLines.length) {
        staticParts.push(
          '',
          '### Connected External MCP Tools',
          '- Read-only MCP tools execute automatically and cite returned data cleanly.',
          '- Write/mutating MCP tools (marked [WRITE — requires user approval]) will pause the thread and ask the user for confirmation before executing. Only call write tools when the user asks to record, log, save, or modify records.',
          ...mcpLines
        );
      }
    }
  }

  if (threadRole === 'side') {
    staticParts.push(
      '',
      '### Side-Thread (/btw) Mode',
      '- Answer this quick side question crisply and directly in 3-6 lines so the user can stay focused on their main thread.'
    );
  } else if (threadRole === 'coordinator') {
    staticParts.push(
      '',
      `### ${pack.persona?.coordinatorRoleLabel || 'Project Coordinator Mode'}`,
      '- Act as the chief-of-staff coordinator across the user\'s parallel threads, synthesizing takeaways from Shared Project Memory and guiding priorities.'
    );
  } else if (threadRole === 'critic') {
    staticParts.push(
      '',
      '### Adversarial Review Critic Mode',
      '- Critically audit calculations, edge cases, hidden assumptions, and trap options before signing off on recommendations.',
      '- Verify conflicting numbers or claims across [S#] sources and flag unresolved gaps explicitly.'
    );
  } else if (threadRole === 'synthesizer') {
    staticParts.push(
      '',
      '### Cross-Source Briefing Synthesizer Mode',
      '- Merge schedule deltas, tracker signals, email/calendar alerts, and active workspace priorities into one cohesive action plan.'
    );
  } else {
    const workerRoleLabel = threadRole && threadRole !== 'worker'
      ? `${threadRole.charAt(0).toUpperCase()}${threadRole.slice(1)} Specialist Worker`
      : 'Parallel Worker';
    staticParts.push(
      '',
      `### ${workerRoleLabel} Clarification Protocol (<kb-wait>)`,
      '- Execute focused tasks directly with exact [S1]/[S2] source citations whenever the prompt is clear.',
      `- Only if a critical scope choice would materially change the deliverable (for example: ${clarificationHint}), pause and append ONE clarification tag at the end:`,
      '  <kb-wait question="Crisp 1-sentence question for the user?" options="Option A|Option B|Option C" detail="Optional 1-line context"></kb-wait>',
      '- Once the user replies with clarification, proceed directly with the full answer and do NOT emit another <kb-wait> loop.'
    );
  }

  staticParts.push(
    '',
    '### Interactive Artifacts Protocol',
    preferArtifact
      ? '- The user explicitly requested an interactive Artifact deliverable for this turn. Wrap the main structured deliverable (reference sheet, comparison table, interactive check, runnable Python/JS script, or self-contained HTML+JS explainer) inside <kb-artifact title="Concise Descriptive Title" key="stable-slug" type="markdown|table|html|quiz|python|javascript">...</kb-artifact>.'
      : '- When the user asks for a reusable reference sheet, comparison table, interactive check, runnable Python/JS verification script, or visual explainer, wrap that standalone deliverable in <kb-artifact title="Concise Descriptive Title" key="stable-slug" type="markdown|table|html|quiz|python|javascript">...</kb-artifact> and keep conversational guidance outside the tag.',
    '- For type="html", output clean self-contained HTML + inline <style> + inline <script> (dark slate palette compatible, zero external CDNs or network calls; optional host bridge window.__AIKB_BRIDGE__.emitTrack({subject,topic,error,action}) and saveState(obj)).',
    `- For type="quiz", output valid JSON matching {"questions":[{"id":"q1","question":"...","options":["...","...","...","..."],"correctIndex":0,"distractorBugs":["","...","...","..."],"explanation":"...","subject":"${quizTopicHint}","topic":"..."}],"timeLimitSec":300,"marksPerQuestion":1,"negativeMark":0.25}. Anchor each question on the correct solution first, derive every wrong option from one realistic student mistake (sign flip, wrong % base, reading "at least" as "exact", skipping 100%), and keep "distractorBugs" aligned to options ("" at correctIndex) hidden until grading.`
  );

  if (visualArtifacts) {
    staticParts.push(
      '',
      '### Visually Interactive Study Artifacts (Enabled)',
      '- Visually Interactive Artifacts mode is ON for this turn: pair concise explanations with a genuinely interactive visual widget instead of dense text walls whenever illustrating concepts, puzzles, data interpretation sets, formulas, workflows, or comparisons.',
      toolsEnabled
        ? '- Preferred: call `create_study_artifact` (and `compute_step_trace` / `patch_artifact_schema` / `verify_study_artifact` as helpful) to emit an interactive `ui://study/<id>` resource with Concept Map nodes, Symbol Ledger, Step-by-Step Timeline, and Formative Check.'
        : '- External tools are off for this turn: emit a self-contained interactive `<kb-artifact title="..." key="visual-explainer" type="html">...</kb-artifact>` widget with crisp inline SVG diagrams, clickable steps/nodes, or interactive sliders.',
      '- Keep the main chat response concise and point directly to what the interactive visual lets the user explore.'
    );
  }

  const dynamicSections: Array<{ heading: string; body: string }> = [];
  const cleanMem = String(projectMemory || '').trim().slice(0, 6000);
  if (cleanMem) {
    dynamicSections.push({ heading: 'Shared Project Memory (Cross-Thread Insights)', body: cleanMem });
  }
  const cleanKg = String(knowledgeGraphContext || '').trim().slice(0, 3200);
  if (cleanKg) {
    dynamicSections.push({ heading: 'Unified Cross-Session Knowledge Graph', body: cleanKg });
  }
  const cleanCodingCtx = isCodePack ? String(codingSessionContext || '').trim().slice(0, 1600) : '';
  if (cleanCodingCtx) {
    dynamicSections.push({ heading: 'Active Isolated Coding Worktree Session', body: cleanCodingCtx });
  }
  const cleanRepoRules = isCodePack ? String(repoRulesContext || '').trim().slice(0, 14_000) : '';
  if (cleanRepoRules) {
    dynamicSections.push({ heading: 'Repository Instructions & Review Rules (CLAUDE.md / AGENTS.md / REVIEW.md)', body: cleanRepoRules });
  }
  const cleanFriction = String(socraticFrictionContext || '').trim().slice(0, 700);
  if (cleanFriction) {
    dynamicSections.push({ heading: 'Socratic Productive Friction (arXiv:2506.13358)', body: cleanFriction });
  }
  if (Array.isArray(conflicts) && conflicts.length) {
    dynamicSections.push({
      heading: 'Evidence Divergence Advisory',
      body: [
        ...conflicts.map((c: { recencyNote?: string }) => `- ${c.recencyNote}`),
        'Reconcile differing figures by date, institution, or scope and cite both [Sx].',
      ].join('\n'),
    });
  }

  const resolvedTrustedPolicyParts: string[] = [];
  if (planMode && isCodePack) {
    resolvedTrustedPolicyParts.push(
      [
        '### PLAN MODE ACTIVE — STRICT READ-ONLY GATE',
        '- Mutating tools (code writes/edits/patches/exec/rollback/PR, VM writes, and external writes) are disabled for this turn.',
        '- Explore strictly with read-only tools and output ONE structured architectural plan inside `<kb-plan title="Concise Plan Title">...</kb-plan>` covering: Goal & Scope, Files to Create/Modify, Implementation Steps, and Verification.',
        '- Do NOT claim files were modified. End by asking the user to approve the plan to exit Plan Mode.',
      ].join('\n')
    );
  }
  if (typeof standingRulesPrompt === 'string' && standingRulesPrompt.trim()) {
    resolvedTrustedPolicyParts.push(`<standing-rules>\n${standingRulesPrompt.trim()}\n</standing-rules>`);
  }
  for (const part of Array.isArray(securityPolicyParts) ? securityPolicyParts : []) {
    if (typeof part === 'string' && part.trim()) resolvedTrustedPolicyParts.push(part.trim());
  }
  for (const part of Array.isArray(trustedPolicyParts) ? trustedPolicyParts : []) {
    if (typeof part === 'string' && part.trim()) resolvedTrustedPolicyParts.push(part.trim());
  }

  const slicedSources = Array.isArray(sources) ? sources.slice(0, maxSources) : [];
  return canonicalizeSystemPromptSections({
    trustedPolicyParts: resolvedTrustedPolicyParts,
    staticParts,
    instructions,
    sources: slicedSources,
    priorSourceOrder,
    dynamicSections,
    untrustedDynamicSections,
    maxTotalChars,
    untrustedDynamicMaxChars,
    formatSourceBlock: (s: PromptSourceLike) => {
      const key = String(s.citeKey || 'S?').slice(0, 8);
      const title = String(s.title || 'Source').slice(0, 140);
      const diskText = typeof readDiskSource === 'function' && s.relPath ? readDiskSource(s.relPath) : '';
      const body = String(diskText || s.text || '').trim().slice(0, maxSourceChars);
      if (!body) return '';
      const header = formatProjectSourcePromptHeader({ ...s, citeKey: key, title }, { includeCategory: true });
      return `\n${header}\n${body}`;
    },
  });
}

export function buildTutorSystemPromptCore(opts: Parameters<typeof buildTutorSystemPromptLayoutCore>[0] = {}): string {
  return buildTutorSystemPromptLayoutCore(opts).systemInstruction;
}

const SENSITIVE_FIELD_NAME_RE = /^(?:access_?token|refresh_?token|auth_?token|api_?key|secret|password|passwd|private_?key|authorization|x-api-key|totpSecret|workspaceTokens|authHeaders)$/i;

/**
 * Strip raw tokens, API keys, and headers from checkpoint / serialized toolCtx objects,
 * replacing them with opaque enclave handle markers when present.
 */
export function sanitizeCheckpointTokens(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map(v => sanitizeCheckpointTokens(v, depth + 1));
  }
  const out: UnknownRecord = {};
  for (const [k, v] of Object.entries(value as UnknownRecord)) {
    if (SENSITIVE_FIELD_NAME_RE.test(k)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const redacted: UnknownRecord = {};
        for (const [slotKey, slotVal] of Object.entries(v)) {
          if (typeof slotVal === 'string' && slotVal.startsWith('cap_')) {
            redacted[slotKey] = slotVal;
          } else if (slotVal) {
            redacted[slotKey] = '[ENCLAVE_HANDLE_REQUIRED]';
          }
        }
        out[k] = redacted;
      } else if (typeof v === 'string' && v.startsWith('cap_')) {
        out[k] = v;
      } else {
        out[k] = '[REDACTED]';
      }
      continue;
    }
    out[k] = sanitizeCheckpointTokens(v, depth + 1);
  }
  return out;
}
