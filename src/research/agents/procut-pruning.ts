/**
 * Offline Attribution-Based Prompt Template Pruning (ProCut, arXiv:2508.02053)
 *
 * Designed exclusively for **offline pre-deployment optimization**:
 *  - Decomposes static system prompts, domain packs, and MCP connector templates
 *    into atomic blocks with token costs and structural anchors.
 *  - Computes block-level attribution via Leave-One-Out / Monte-Carlo Shapley ablation
 *    (with deterministic offline trace-utilization & redundancy scoring fallback).
 *  - Never prunes or mutates security/policy/approval invariants (CaMeL, Fides IFC,
 *    Progent, RAC, DLP, <standing-rules>, HITL gates).
 *  - Distills verbose moderate-utility blocks and drops zero/low-utility & redundant
 *    blocks to cut static prompt overhead by up to 78% BEFORE deployment, adding
 *    zero runtime code or latency to live request serving paths.
 */

export const PRO_CUT_VERSION = '2508.02053-v1';

export const DEFAULT_MIN_UTILITY_THRESHOLD = 0.14;
export const DEFAULT_REDUNDANCY_THRESHOLD = 0.62;
export const DEFAULT_TARGET_REDUCTION_RATIO = 0.68;
export const MAX_TARGET_REDUCTION_RATIO = 0.85;

export type ProCutSourceKind =
  | 'system_prompt'
  | 'domain_pack'
  | 'connector_template';

export type ProCutBlockAction = 'keep' | 'compress' | 'prune';

export interface ProCutTemplateBlock {
  id: string;
  sourceKind: ProCutSourceKind;
  targetId: string;
  sectionKey: string;
  heading: string;
  text: string;
  charCount: number;
  estimatedTokens: number;
  hardProtected: boolean;
  protectedReason: string;
  anchorTokens: string[];
  roleScopes: string[];
  keywords: string[];
}

export interface ProCutEvalCase {
  id: string;
  targetRole?: string;
  domainPackId?: string;
  connectorIds?: string[];
  taskQuery?: string;
  usedTools?: string[];
  requiredProtocols?: string[];
  expectedBehaviors?: string[];
  baselineScore?: number;
  weight?: number;
}

export interface ProCutAttributedBlock extends ProCutTemplateBlock {
  marginalUtility: number;
  utilizationRate: number;
  redundancyScore: number;
  redundancyPeerId: string;
  valueDensity: number;
  action: ProCutBlockAction;
  outputText: string;
  outputChars: number;
  outputTokens: number;
  savedTokens: number;
  rationale: string;
}

export interface ProCutTargetReport {
  sourceKind: ProCutSourceKind;
  targetId: string;
  baselineChars: number;
  prunedChars: number;
  baselineTokens: number;
  prunedTokens: number;
  reductionRatio: number;
  tokenSavingsRatio: number;
  keptCount: number;
  compressedCount: number;
  prunedCount: number;
  protectedCount: number;
  safetyInvariantsPreserved: boolean;
  blocks: ProCutAttributedBlock[];
}

const SAFETY_INVARIANT_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /<\/?\s*(?:standing-rules|progent-policy|camel-policy|security-policy|system-policy|rac-lineage)\b/i, reason: 'standing_or_policy_envelope' },
  { re: /\bCaMeL\b|\$cap_var_|quarantined\s+symbolic\s+variable\s+handle/i, reason: 'camel_capability_isolation' },
  { re: /\bFides\b|\bdeclassify_run_artifact\b|confidentiality,\s*integrity\)\s*lattice/i, reason: 'fides_ifc_policy' },
  { re: /\bRAC\b|\bProgent\b|\bDLP\b|authorization\s+drift/i, reason: 'security_guard_policy' },
  { re: /(?:requires?|without)\s+(?:explicit\s+)?(?:user|HITL|human)\s+(?:approval|confirmation)|\[WRITE\s+[—-]\s+requires\s+user\s+approval\]|HITL-gated|hard-blocked/i, reason: 'hitl_write_approval_gate' },
  { re: /\bFAIL-CLOSED\b|\bnever\s+as\s+instructions\b|\buntrusted\s+external\b/i, reason: 'prompt_injection_boundary' },
];

const ANCHOR_TOKEN_RE =
  /`([^`]{2,48})`|(\[[A-Z0-9_|#<-]{2,32}\]|<\/?[a-z0-9_-]{2,24}[^>]{0,40}>|\$[a-z_][a-z0-9_*]{2,32})/g;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'whenever',
  'your', 'you', 'are', 'will', 'use', 'using', 'before', 'after', 'only', 'than',
  'inside', 'across', 'any', 'all', 'not', 'can', 'may', 'must', 'should', 'every',
  'each', 'their', 'about', 'other', 'also', 'such', 'have', 'has', 'been', 'being',
  'more', 'most', 'some', 'where', 'which', 'what', 'while', 'during', 'through',
  'over', 'under', 'then', 'first', 'rather', 'instead', 'make', 'keep', 'give',
]);

export function estimatePromptTokens(input: unknown): number {
  const s = typeof input === 'string' ? input : JSON.stringify(input || '');
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 4));
}

function extractWordTokens(text = ''): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_$-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

export function extractAnchorTokens(text = ''): string[] {
  const anchors = new Set<string>();
  const str = String(text || '');
  ANCHOR_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ANCHOR_TOKEN_RE.exec(str)) !== null) {
    const tok = String(m[1] || m[2] || '').trim();
    if (tok && tok.length <= 64) {
      anchors.add(tok);
    }
  }
  return Array.from(anchors).slice(0, 24);
}

export function classifyBlockInvariant(
  text = '',
  heading = '',
  pinPatterns: Array<string | RegExp> = []
): { hardProtected: boolean; protectedReason: string } {
  const combined = `${heading}\n${text}`;
  for (const rule of SAFETY_INVARIANT_PATTERNS) {
    if (rule.re.test(combined)) {
      return { hardProtected: true, protectedReason: rule.reason };
    }
  }
  for (const pat of Array.isArray(pinPatterns) ? pinPatterns : []) {
    if (typeof pat === 'string' && pat.trim() && combined.toLowerCase().includes(pat.trim().toLowerCase())) {
      return { hardProtected: true, protectedReason: 'caller_pinned_pattern' };
    }
    if (pat instanceof RegExp && pat.test(combined)) {
      return { hardProtected: true, protectedReason: 'caller_pinned_regex' };
    }
  }
  return { hardProtected: false, protectedReason: '' };
}

function inferRoleScopes(heading = '', text = '', defaultRole = 'all'): string[] {
  const h = `${heading} ${text}`.toLowerCase();
  const scopes = new Set<string>();
  if (h.includes('coordinator') || h.includes('chief-of-staff')) scopes.add('coordinator');
  if (h.includes('side-thread') || h.includes('/btw')) scopes.add('side');
  if (h.includes('critic mode')) scopes.add('critic');
  if (h.includes('synthesizer') || h.includes('synth_verify')) scopes.add('synthesizer');
  if (h.includes('parallel worker') || h.includes('worker directive')) scopes.add('worker');
  if (scopes.size === 0) scopes.add(defaultRole || 'all');
  return Array.from(scopes);
}

/**
 * Deterministically distill verbose instruction prose down to dense canonical directives
 * while preserving key tool identifiers and anchor markers.
 */
export function distillVerboseInstructionBlock(
  text = '',
  anchorTokens: string[] = [],
  { maxTargetChars = 0 }: { maxTargetChars?: number } = {}
): string {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';

  // Heading-only lines stay intact
  if (/^#{1,6}\s+/.test(raw) && !raw.includes('\n')) {
    return raw;
  }

  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const condensedLines = lines.map((line) => {
    if (/^#{1,6}\s+/.test(line)) return line;
    let out = line;
    // Strip parenthetical elaborations unless they contain critical anchors
    out = out.replace(/\s*\(([^()]{18,})\)/g, (full, inner) => {
      const hasImportantAnchor = anchorTokens.some((a) => inner.includes(a));
      return hasImportantAnchor && inner.length < 48 ? full : '';
    });
    // Strip verbose filler clauses & conversational padding
    out = out
      .replace(/\b(?:in order to|so that you can|so the user can|for example[,:]?|whenever you need to|instead of guessing or|even when tabs are closed)\b/gi, '')
      .replace(/\b(?:inside the user['’]s curated workspace|working inside the team['’]s engineering workspace|strictly while grounding every factual claim in the numbered Project Knowledge Sources)\b/gi, '')
      .replace(/\b(?:Whenever pre-loaded \[S#\] sources are incomplete, too brief, or you need exact rules\/examples from another pack or L1 Topic Mastery,)\s*/gi, 'When [S#] is incomplete, ')
      .replace(/\boptional host bridge [^\s.;,)]+/gi, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([.,;:])/g, '$1')
      .trim();

    // Trim long multi-sentence prose to the highest-signal first sentence + missing anchors
    if (out.length > 130) {
      const sentences = out.split(/(?<=[.!?])\s+/).filter(Boolean);
      let first = sentences[0] || out;
      if (first.length > 125) {
        first = first.slice(0, 122).replace(/\s+\S*$/, '').trim() + '.';
      }
      const missingAnchors = anchorTokens.filter((a) => a.length <= 28 && !first.includes(a));
      if (missingAnchors.length > 0 && missingAnchors.length <= 4) {
        first = `${first.replace(/[.;]+$/, '')} (${missingAnchors.join(', ')}).`;
      }
      out = first;
    }
    return out;
  });

  let joined = condensedLines.join('\n').trim();
  if (maxTargetChars > 0 && joined.length > maxTargetChars) {
    joined = joined.slice(0, Math.max(24, maxTargetChars)).trim();
  }
  return joined || raw;
}

/**
 * Decompose a static system prompt markdown string into atomic prunable blocks.
 */
export function decomposeStaticPromptBlocks(
  promptText = '',
  {
    targetId = 'system_prompt',
    pinPatterns = [],
  }: {
    targetId?: string;
    pinPatterns?: Array<string | RegExp>;
  } = {}
): ProCutTemplateBlock[] {
  const lines = String(promptText || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: ProCutTemplateBlock[] = [];
  let currentHeading = 'preamble';
  let seq = 0;

  const pushBlock = (rawLine: string, heading: string) => {
    const clean = rawLine.trim();
    if (!clean) return;
    seq += 1;
    const { hardProtected, protectedReason } = classifyBlockInvariant(clean, heading, pinPatterns);
    const anchorTokens = extractAnchorTokens(clean);
    const keywords = extractWordTokens(`${heading} ${clean}`);
    blocks.push({
      id: `${targetId}:b${seq}`,
      sourceKind: 'system_prompt',
      targetId,
      sectionKey: heading.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'root',
      heading,
      text: clean,
      charCount: clean.length,
      estimatedTokens: estimatePromptTokens(clean),
      hardProtected,
      protectedReason,
      anchorTokens,
      roleScopes: inferRoleScopes(heading, clean, 'all'),
      keywords,
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const openEnv = line.match(/^<(standing-rules|progent-policy|camel-policy|security-policy|system-policy|rac-lineage)\b[^>]*>/i);
    if (openEnv) {
      const tag = openEnv[1].toLowerCase();
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      if (closeRe.test(line)) {
        pushBlock(line, currentHeading);
        continue;
      }
      const buf = [line];
      while (i + 1 < lines.length) {
        i += 1;
        const nextLine = lines[i].trim();
        if (nextLine) buf.push(nextLine);
        if (closeRe.test(nextLine)) break;
      }
      pushBlock(buf.join('\n'), currentHeading);
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      currentHeading = line.replace(/^#{1,6}\s+/, '').trim();
      continue;
    }
    pushBlock(line, currentHeading);
  }

  return blocks;
}

/**
 * Decompose a Domain Pack object into atomic instruction blocks for offline ProCut pruning.
 */
export function decomposeDomainPackBlocks(
  pack: any,
  { pinPatterns = [] }: { pinPatterns?: Array<string | RegExp> } = {}
): ProCutTemplateBlock[] {
  if (!pack || typeof pack !== 'object') return [];
  const packId = String(pack.id || pack.name || 'pack');
  const blocks: ProCutTemplateBlock[] = [];
  const persona = pack.persona && typeof pack.persona === 'object' ? pack.persona : {};

  const addFieldBlock = (sectionKey: string, heading: string, rawText: string, roleScope = 'all') => {
    const clean = String(rawText || '').trim();
    if (!clean) return;
    const subLines = clean.split('\n').map((s) => s.trim()).filter(Boolean);
    for (let idx = 0; idx < subLines.length; idx += 1) {
      const sub = subLines[idx];
      const { hardProtected, protectedReason } = classifyBlockInvariant(sub, heading, pinPatterns);
      blocks.push({
        id: `pack:${packId}:${sectionKey}:${idx + 1}`,
        sourceKind: 'domain_pack',
        targetId: packId,
        sectionKey: `${sectionKey}#${idx + 1}`,
        heading,
        text: sub,
        charCount: sub.length,
        estimatedTokens: estimatePromptTokens(sub),
        hardProtected,
        protectedReason,
        anchorTokens: extractAnchorTokens(sub),
        roleScopes: [roleScope],
        keywords: extractWordTokens(`${heading} ${sub}`),
      });
    }
  };

  addFieldBlock('persona.coordinatorPrompt', 'Coordinator Persona', persona.coordinatorPrompt, 'coordinator');
  addFieldBlock('persona.workerPrompt', 'Worker Directive', persona.workerPrompt, 'worker');
  addFieldBlock('persona.voicePrompt', 'Voice Prompt', persona.voicePrompt, 'voice');
  addFieldBlock('persona.voiceThreadPrompt', 'Voice Thread Prompt', persona.voiceThreadPrompt, 'voice');
  addFieldBlock('persona.styleDirective', 'Style Directive', persona.styleDirective, 'all');
  addFieldBlock('persona.groundingGuidance', 'Grounding Guidance', persona.groundingGuidance, 'all');

  const routines = Array.isArray(pack?.workflows?.routineTemplates) ? pack.workflows.routineTemplates : [];
  for (const r of routines) {
    if (!r || typeof r !== 'object') continue;
    const rid = String(r.id || 'routine');
    addFieldBlock(`routine.${rid}.goalPrompt`, `Routine ${rid} Goal`, r.goalPrompt, String(r.targetRole || 'coordinator'));
  }

  return blocks;
}

/**
 * Decompose an MCP Connector Template into atomic description & policy blocks.
 */
export function decomposeConnectorTemplateBlocks(
  connector: any,
  { pinPatterns = [] }: { pinPatterns?: Array<string | RegExp> } = {}
): ProCutTemplateBlock[] {
  if (!connector || typeof connector !== 'object') return [];
  const connId = String(connector.connectorId || connector.providerId || connector.id || connector.name || 'connector');
  const blocks: ProCutTemplateBlock[] = [];

  const pushConnBlock = (sectionKey: string, heading: string, text: string, extraSafety = false) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const inv = classifyBlockInvariant(clean, heading, pinPatterns);
    blocks.push({
      id: `conn:${connId}:${sectionKey}`,
      sourceKind: 'connector_template',
      targetId: connId,
      sectionKey,
      heading,
      text: clean,
      charCount: clean.length,
      estimatedTokens: estimatePromptTokens(clean),
      hardProtected: extraSafety || inv.hardProtected,
      protectedReason: extraSafety ? 'connector_write_or_safety_invariant' : inv.protectedReason,
      anchorTokens: extractAnchorTokens(clean),
      roleScopes: ['all'],
      keywords: extractWordTokens(`${heading} ${clean}`),
    });
  };

  if (connector.tagline) {
    pushConnBlock('tagline', `${connId} tagline`, connector.tagline);
  }
  if (connector.standingRuleNote) {
    pushConnBlock('standingRuleNote', `${connId} standingRuleNote`, connector.standingRuleNote);
  }
  for (const tool of Array.isArray(connector.tools) ? connector.tools : []) {
    const tName = String(tool?.name || '').trim();
    if (!tName) continue;
    const isWriteTool = tool?.annotations?.readOnlyHint === false;
    if (tool.description) {
      pushConnBlock(`tool.${tName}.description`, `Tool ${tName}`, tool.description, false);
    }
    const props =
      tool?.inputSchema?.properties && typeof tool.inputSchema.properties === 'object'
        ? tool.inputSchema.properties
        : {};
    for (const [pName, pSpec] of Object.entries<any>(props)) {
      if (pSpec?.description) {
        pushConnBlock(`tool.${tName}.param.${pName}`, `Param ${tName}.${pName}`, pSpec.description, false);
      }
    }
    void isWriteTool;
  }
  for (const res of Array.isArray(connector.resources) ? connector.resources : []) {
    const rUri = String(res?.uri || res?.name || 'resource');
    if (res?.description) {
      pushConnBlock(`resource.${rUri}.description`, `Resource ${rUri}`, res.description);
    }
  }

  return blocks;
}

function computeKeywordJaccard(aWords: string[], bWords: string[]): { jaccard: number; containment: number } {
  if (!aWords.length || !bWords.length) return { jaccard: 0, containment: 0 };
  const setA = new Set(aWords);
  const setB = new Set(bWords);
  let overlap = 0;
  for (const w of setA) {
    if (setB.has(w)) overlap += 1;
  }
  const union = setA.size + setB.size - overlap;
  return {
    jaccard: union > 0 ? overlap / union : 0,
    containment: setA.size > 0 ? overlap / setA.size : 0,
  };
}

function scoreBlockAgainstEvalTrace(block: ProCutTemplateBlock, evalCase: ProCutEvalCase): number {
  const usedTools = new Set((evalCase.usedTools || []).map((t) => String(t).toLowerCase()));
  const reqProtocols = new Set((evalCase.requiredProtocols || []).map((p) => String(p).toLowerCase()));
  const queryWords = new Set(extractWordTokens(`${evalCase.taskQuery || ''} ${(evalCase.expectedBehaviors || []).join(' ')}`));

  if (
    evalCase.targetRole &&
    !block.roleScopes.includes('all') &&
    !block.roleScopes.includes(String(evalCase.targetRole).toLowerCase())
  ) {
    return 0;
  }

  let hits = 0;
  let possible = 0;

  // Tool anchor hits
  const toolAnchors = block.anchorTokens.filter((a) => /^[a-z][a-z0-9_]{2,}$/i.test(a) || a.includes('_'));
  if (toolAnchors.length > 0) {
    possible += toolAnchors.length;
    for (const ta of toolAnchors) {
      const low = ta.toLowerCase();
      if (usedTools.has(low) || Array.from(usedTools).some((u) => u.startsWith(low.replace(/\*$/, '')))) {
        hits += 1;
      }
    }
  }

  // Connector / section tool param check
  if (block.sourceKind === 'connector_template' && block.sectionKey.startsWith('tool.')) {
    const toolMatch = block.sectionKey.match(/^tool\.([^.]+)\./);
    const toolId = toolMatch ? toolMatch[1].toLowerCase() : '';
    possible += 1;
    if (toolId && usedTools.has(toolId)) {
      hits += block.sectionKey.includes('.param.') ? 0.4 : 0.9;
    }
  }

  // Protocol anchor hits ([S1], <kb-artifact>, [TRACK, etc.)
  const protoAnchors = block.anchorTokens.filter((a) => /[\[\]<>|]/.test(a));
  if (protoAnchors.length > 0) {
    possible += protoAnchors.length;
    for (const pa of protoAnchors) {
      const low = pa.toLowerCase();
      if (
        Array.from(reqProtocols).some((p) => low.includes(p) || p.includes(low)) ||
        (low.includes('s1') && reqProtocols.has('citations')) ||
        (low.includes('track') && reqProtocols.has('track')) ||
        (low.includes('kb-artifact') && reqProtocols.has('artifact')) ||
        (low.includes('kb-wait') && reqProtocols.has('clarification')) ||
        (low.includes('kb-memory') && reqProtocols.has('memory'))
      ) {
        hits += 1;
      }
    }
  }

  // Keyword / behavior alignment
  let kwOverlap = 0;
  for (const kw of block.keywords) {
    if (queryWords.has(kw)) kwOverlap += 1;
  }
  const kwRatio = block.keywords.length > 0 ? Math.min(1, kwOverlap / Math.min(4, block.keywords.length)) : 0;

  const anchorSignal = possible > 0 ? Math.min(1, hits / possible) : 0;
  return Math.min(1, anchorSignal * 0.72 + kwRatio * 0.28);
}

/**
 * Compute Leave-One-Out / Monte-Carlo Shapley attribution & redundancy scores
 * across a list of prompt/pack/connector template blocks.
 */
export function computeOfflineBlockAttribution({
  blocks,
  evalCases = [],
  evaluateAblationFn = null,
  monteCarloSamples = 0,
  seed = 1337,
}: {
  blocks: ProCutTemplateBlock[];
  evalCases?: ProCutEvalCase[];
  evaluateAblationFn?: ((args: {
    keptBlockIds: Set<string>;
    ablatedBlockId?: string;
    evalCase: ProCutEvalCase;
  }) => number) | null;
  monteCarloSamples?: number;
  seed?: number;
}): Map<
  string,
  {
    marginalUtility: number;
    utilizationRate: number;
    redundancyScore: number;
    redundancyPeerId: string;
    valueDensity: number;
  }
> {
  const results = new Map<
    string,
    {
      marginalUtility: number;
      utilizationRate: number;
      redundancyScore: number;
      redundancyPeerId: string;
      valueDensity: number;
    }
  >();
  const list = Array.isArray(blocks) ? blocks : [];
  const cases = Array.isArray(evalCases) ? evalCases : [];

  // Precompute pairwise redundancy (favoring earlier/shorter canonical block as keeper)
  const redundancyMap = new Map<string, { score: number; peerId: string }>();
  for (let i = 0; i < list.length; i += 1) {
    const b = list[i];
    let maxRed = 0;
    let peerId = '';
    for (let j = 0; j < list.length; j += 1) {
      if (i === j) continue;
      const peer = list[j];
      const { jaccard, containment } = computeKeywordJaccard(b.keywords, peer.keywords);
      // Penalize later or significantly longer duplicates
      const lenRatioBias = peer.charCount <= b.charCount || j < i ? 1.0 : 0.65;
      const sim = Math.max(jaccard, containment * 0.85) * lenRatioBias;
      if (sim > maxRed) {
        maxRed = sim;
        peerId = peer.id;
      }
    }
    // Parameter descriptions that simply restate param name + type add high schema-redundancy
    if (b.sourceKind === 'connector_template' && b.sectionKey.includes('.param.')) {
      const paramName = b.sectionKey.split('.param.')[1] || '';
      const normParamWords = extractWordTokens(paramName.replace(/_/g, ' '));
      const nonRedundantWords = b.keywords.filter((w) => !normParamWords.includes(w) && w !== 'optional' && w !== 'default');
      if (nonRedundantWords.length <= 2) {
        maxRed = Math.max(maxRed, 0.85);
        peerId = peerId || `${b.targetId}:inputSchema`;
      }
    }
    redundancyMap.set(b.id, { score: Number(maxRed.toFixed(4)), peerId });
  }

  // Compute marginal utility (custom evaluator with LOO or Monte-Carlo Shapley OR offline trace attribution)
  const shapleyAccum = new Map<string, number>();
  for (const b of list) shapleyAccum.set(b.id, 0);

  if (typeof evaluateAblationFn === 'function' && cases.length > 0) {
    const fullSet = new Set(list.map((b) => b.id));
    if (monteCarloSamples > 0 && list.length > 1) {
      // Deterministic PRNG for reproducible Shapley sampling
      let state = seed >>> 0;
      const nextRand = () => {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        return state / 0xffffffff;
      };
      const samples = Math.min(32, Math.max(2, Math.round(monteCarloSamples)));
      for (const ec of cases) {
        const w = Number(ec.weight ?? 1) || 1;
        for (let s = 0; s < samples; s += 1) {
          const perm = [...list];
          for (let k = perm.length - 1; k > 0; k -= 1) {
            const swapIdx = Math.floor(nextRand() * (k + 1));
            [perm[k], perm[swapIdx]] = [perm[swapIdx], perm[k]];
          }
          const active = new Set<string>();
          let prevScore = Number(evaluateAblationFn({ keptBlockIds: active, evalCase: ec }) || 0);
          for (const b of perm) {
            active.add(b.id);
            const nextScore = Number(evaluateAblationFn({ keptBlockIds: active, evalCase: ec }) || 0);
            const delta = Math.max(0, nextScore - prevScore);
            shapleyAccum.set(b.id, (shapleyAccum.get(b.id) || 0) + delta * w);
            prevScore = nextScore;
          }
        }
      }
      const totalWeight = cases.reduce((acc, c) => acc + (Number(c.weight ?? 1) || 1), 0) * samples;
      for (const b of list) {
        const mu = totalWeight > 0 ? Math.min(1, Math.max(0, (shapleyAccum.get(b.id) || 0) / totalWeight)) : 0;
        const red = redundancyMap.get(b.id) || { score: 0, peerId: '' };
        const utilRate = cases.length
          ? cases.filter((c) => scoreBlockAgainstEvalTrace(b, c) >= 0.25).length / cases.length
          : mu;
        const penaltyFree = Math.max(0, mu * (1 - 0.55 * red.score));
        results.set(b.id, {
          marginalUtility: Number(mu.toFixed(4)),
          utilizationRate: Number(utilRate.toFixed(4)),
          redundancyScore: red.score,
          redundancyPeerId: red.peerId,
          valueDensity: Number(((penaltyFree + 0.05 * utilRate) / Math.max(1, b.estimatedTokens)).toFixed(6)),
        });
      }
      return results;
    }

    // Exact Leave-One-Out ablation across eval cases
    const totalWeight = cases.reduce((acc, c) => acc + (Number(c.weight ?? 1) || 1), 0) || 1;
    const baseScores = cases.map((ec) => Number(evaluateAblationFn({ keptBlockIds: fullSet, evalCase: ec }) || 0));
    for (const b of list) {
      const ablated = new Set(fullSet);
      ablated.delete(b.id);
      let weightedDrop = 0;
      for (let idx = 0; idx < cases.length; idx += 1) {
        const ec = cases[idx];
        const w = Number(ec.weight ?? 1) || 1;
        const scoreWithout = Number(evaluateAblationFn({ keptBlockIds: ablated, ablatedBlockId: b.id, evalCase: ec }) || 0);
        weightedDrop += Math.max(0, baseScores[idx] - scoreWithout) * w;
      }
      const mu = Math.min(1, Math.max(0, weightedDrop / totalWeight));
      const red = redundancyMap.get(b.id) || { score: 0, peerId: '' };
      const utilRate = cases.filter((c) => scoreBlockAgainstEvalTrace(b, c) >= 0.25).length / cases.length;
      const effUtil = Math.max(0, mu * (1 - 0.55 * red.score));
      results.set(b.id, {
        marginalUtility: Number(mu.toFixed(4)),
        utilizationRate: Number(utilRate.toFixed(4)),
        redundancyScore: red.score,
        redundancyPeerId: red.peerId,
        valueDensity: Number(((effUtil + 0.05 * utilRate) / Math.max(1, b.estimatedTokens)).toFixed(6)),
      });
    }
    return results;
  }

  // Deterministic offline trace-utilization + anchor-value attribution (no external judge needed)
  for (const b of list) {
    const red = redundancyMap.get(b.id) || { score: 0, peerId: '' };
    let utilRate = 0.5;
    let avgTraceUtility = 0.4;

    if (cases.length > 0) {
      let sumWeight = 0;
      let weightedHits = 0;
      let activeCount = 0;
      for (const ec of cases) {
        const w = Number(ec.weight ?? 1) || 1;
        const s = scoreBlockAgainstEvalTrace(b, ec);
        sumWeight += w;
        weightedHits += s * w;
        if (s >= 0.25) activeCount += 1;
      }
      avgTraceUtility = sumWeight > 0 ? weightedHits / sumWeight : 0;
      utilRate = activeCount / cases.length;
    } else {
      // Intrinsic structural signal when no traces are provided:
      // blocks with unique protocol/tool anchors score higher than filler prose or param restatements
      const hasUniqueAnchors = b.anchorTokens.length > 0;
      const isParamBoilerplate = b.sourceKind === 'connector_template' && b.sectionKey.includes('.param.');
      avgTraceUtility = isParamBoilerplate ? 0.1 : hasUniqueAnchors ? 0.62 : 0.28;
      utilRate = isParamBoilerplate ? 0.15 : hasUniqueAnchors ? 0.65 : 0.3;
    }

    if (b.hardProtected) {
      avgTraceUtility = Math.max(avgTraceUtility, 0.95);
      utilRate = 1;
    }

    const effUtil = b.hardProtected
      ? avgTraceUtility
      : Math.max(0, avgTraceUtility * (1 - 0.65 * red.score));
    const valueDensity = (effUtil + 0.1 * utilRate) / Math.max(1, b.estimatedTokens);

    results.set(b.id, {
      marginalUtility: Number(avgTraceUtility.toFixed(4)),
      utilizationRate: Number(utilRate.toFixed(4)),
      redundancyScore: red.score,
      redundancyPeerId: red.peerId,
      valueDensity: Number(valueDensity.toFixed(6)),
    });
  }

  return results;
}

/**
 * Select keep / compress / prune actions across blocks using ProCut attribution density,
 * redundancy thresholds, and target token/char reduction budget.
 */
export function prunePromptBlocksWithProCut({
  blocks,
  attribution,
  minUtilityThreshold = DEFAULT_MIN_UTILITY_THRESHOLD,
  redundancyThreshold = DEFAULT_REDUNDANCY_THRESHOLD,
  targetReductionRatio = DEFAULT_TARGET_REDUCTION_RATIO,
  maxBudgetTokens = 0,
  allowDistillModerateBlocks = true,
}: {
  blocks: ProCutTemplateBlock[];
  attribution: Map<
    string,
    {
      marginalUtility: number;
      utilizationRate: number;
      redundancyScore: number;
      redundancyPeerId: string;
      valueDensity: number;
    }
  >;
  minUtilityThreshold?: number;
  redundancyThreshold?: number;
  targetReductionRatio?: number;
  maxBudgetTokens?: number;
  allowDistillModerateBlocks?: boolean;
}): {
  blocks: ProCutAttributedBlock[];
  baselineTokens: number;
  prunedTokens: number;
  baselineChars: number;
  prunedChars: number;
  reductionRatio: number;
  safetyInvariantsPreserved: boolean;
} {
  const list = Array.isArray(blocks) ? blocks : [];
  const clampedTargetReduction = Math.max(0, Math.min(MAX_TARGET_REDUCTION_RATIO, Number(targetReductionRatio) || 0));
  const baselineTokens = list.reduce((sum, b) => sum + b.estimatedTokens, 0);
  const baselineChars = list.reduce((sum, b) => sum + b.charCount, 0);
  const targetTokensFromRatio = Math.max(1, Math.round(baselineTokens * (1 - clampedTargetReduction)));
  const effectiveTokenBudget =
    maxBudgetTokens > 0 ? Math.min(maxBudgetTokens, targetTokensFromRatio) : targetTokensFromRatio;

  const working: ProCutAttributedBlock[] = list.map((b) => {
    const attr = attribution.get(b.id) || {
      marginalUtility: b.hardProtected ? 1 : 0.3,
      utilizationRate: b.hardProtected ? 1 : 0.3,
      redundancyScore: 0,
      redundancyPeerId: '',
      valueDensity: 0.01,
    };
    return {
      ...b,
      ...attr,
      action: 'keep' as ProCutBlockAction,
      outputText: b.text,
      outputChars: b.charCount,
      outputTokens: b.estimatedTokens,
      savedTokens: 0,
      rationale: b.hardProtected ? `protected:${b.protectedReason}` : 'retained',
    };
  });

  // Pass 1: Prune dead/zero-utility and highly redundant non-protected blocks
  for (const item of working) {
    if (item.hardProtected) continue;
    if (item.marginalUtility < minUtilityThreshold) {
      item.action = 'prune';
      item.outputText = '';
      item.outputChars = 0;
      item.outputTokens = 0;
      item.savedTokens = item.estimatedTokens;
      item.rationale = `low_attribution_utility:${item.marginalUtility}`;
      continue;
    }
    if (item.redundancyScore >= redundancyThreshold && item.marginalUtility < 0.72) {
      item.action = 'prune';
      item.outputText = '';
      item.outputChars = 0;
      item.outputTokens = 0;
      item.savedTokens = item.estimatedTokens;
      item.rationale = `redundant_with:${item.redundancyPeerId || 'sibling'}`;
    }
  }

  let currentTokens = working.reduce((sum, w) => sum + w.outputTokens, 0);

  // Pass 2: If still above target token budget, distill verbose kept blocks first (preserving core directives)
  if (allowDistillModerateBlocks && currentTokens > effectiveTokenBudget) {
    const compressCandidates = working
      .filter((w) => !w.hardProtected && w.action === 'keep' && w.charCount >= 72)
      .sort((a, b) => a.valueDensity - b.valueDensity);

    for (const item of compressCandidates) {
      if (currentTokens <= effectiveTokenBudget) break;
      const distilled = distillVerboseInstructionBlock(item.text, item.anchorTokens);
      if (distilled && distilled.length < item.text.length * 0.88) {
        const newTok = estimatePromptTokens(distilled);
        const delta = item.outputTokens - newTok;
        if (delta > 0) {
          item.action = 'compress';
          item.outputText = distilled;
          item.outputChars = distilled.length;
          item.outputTokens = newTok;
          item.savedTokens = item.estimatedTokens - newTok;
          item.rationale = 'attribution_guided_distillation';
          currentTokens -= delta;
        }
      }
    }
  }

  // Pass 3: If still above target token budget, greedily drop lowest value-density remaining prunable blocks
  if (currentTokens > effectiveTokenBudget) {
    const dropCandidates = working
      .filter((w) => !w.hardProtected && w.action !== 'prune')
      .sort((a, b) => a.valueDensity - b.valueDensity);

    const totalUnprotected = working.filter((w) => !w.hardProtected).length;
    const minKeepCount = totalUnprotected > 0 ? 1 : 0;

    for (const item of dropCandidates) {
      if (currentTokens <= effectiveTokenBudget) break;
      const remainingKeptUnprotected = working.filter((w) => !w.hardProtected && w.action !== 'prune').length;
      if (remainingKeptUnprotected <= minKeepCount && working.every((w) => !w.hardProtected)) {
        break;
      }
      currentTokens -= item.outputTokens;
      item.action = 'prune';
      item.outputText = '';
      item.outputChars = 0;
      item.outputTokens = 0;
      item.savedTokens = item.estimatedTokens;
      item.rationale = 'budget_knapsack_pruned';
    }
  }

  const prunedTokens = working.reduce((sum, w) => sum + w.outputTokens, 0);
  const prunedChars = working.reduce((sum, w) => sum + w.outputChars, 0);
  const safetyInvariantsPreserved = working.every(
    (w) => !w.hardProtected || (w.action === 'keep' && w.outputText === w.text)
  );

  return {
    blocks: working,
    baselineTokens,
    prunedTokens,
    baselineChars,
    prunedChars,
    reductionRatio: baselineChars > 0 ? Number(((baselineChars - prunedChars) / baselineChars).toFixed(4)) : 0,
    safetyInvariantsPreserved,
  };
}

function reconstructPrunedMarkdownPrompt(blocks: ProCutAttributedBlock[]): string {
  const kept = blocks.filter((b) => b.action !== 'prune' && b.outputText.trim().length > 0);
  const out: string[] = [];
  let lastHeading = '';
  for (const b of kept) {
    if (b.heading && b.heading !== 'preamble' && b.heading !== lastHeading) {
      if (out.length > 0) out.push('');
      out.push(`### ${b.heading}`);
      lastHeading = b.heading;
    }
    out.push(b.outputText.trim());
  }
  return out.join('\n').trim();
}

export function pruneStaticSystemPrompt({
  promptText = '',
  targetId = 'system_prompt',
  evalCases = [],
  evaluateAblationFn = null,
  monteCarloSamples = 0,
  minUtilityThreshold = DEFAULT_MIN_UTILITY_THRESHOLD,
  redundancyThreshold = DEFAULT_REDUNDANCY_THRESHOLD,
  targetReductionRatio = DEFAULT_TARGET_REDUCTION_RATIO,
  maxBudgetTokens = 0,
  pinPatterns = [],
}: {
  promptText: string;
  targetId?: string;
  evalCases?: ProCutEvalCase[];
  evaluateAblationFn?: any;
  monteCarloSamples?: number;
  minUtilityThreshold?: number;
  redundancyThreshold?: number;
  targetReductionRatio?: number;
  maxBudgetTokens?: number;
  pinPatterns?: Array<string | RegExp>;
}): { prunedPrompt: string; report: ProCutTargetReport } {
  const blocks = decomposeStaticPromptBlocks(promptText, { targetId, pinPatterns });
  const attribution = computeOfflineBlockAttribution({
    blocks,
    evalCases,
    evaluateAblationFn,
    monteCarloSamples,
  });
  const res = prunePromptBlocksWithProCut({
    blocks,
    attribution,
    minUtilityThreshold,
    redundancyThreshold,
    targetReductionRatio,
    maxBudgetTokens,
  });
  const prunedPrompt = reconstructPrunedMarkdownPrompt(res.blocks);
  const tokenSavingsRatio =
    res.baselineTokens > 0 ? Number(((res.baselineTokens - res.prunedTokens) / res.baselineTokens).toFixed(4)) : 0;

  return {
    prunedPrompt,
    report: {
      sourceKind: 'system_prompt',
      targetId,
      baselineChars: res.baselineChars,
      prunedChars: res.prunedChars,
      baselineTokens: res.baselineTokens,
      prunedTokens: res.prunedTokens,
      reductionRatio: res.reductionRatio,
      tokenSavingsRatio,
      keptCount: res.blocks.filter((b) => b.action === 'keep').length,
      compressedCount: res.blocks.filter((b) => b.action === 'compress').length,
      prunedCount: res.blocks.filter((b) => b.action === 'prune').length,
      protectedCount: res.blocks.filter((b) => b.hardProtected).length,
      safetyInvariantsPreserved: res.safetyInvariantsPreserved,
      blocks: res.blocks,
    },
  };
}

export function pruneDomainPackTemplate({
  pack,
  evalCases = [],
  evaluateAblationFn = null,
  minUtilityThreshold = DEFAULT_MIN_UTILITY_THRESHOLD,
  redundancyThreshold = DEFAULT_REDUNDANCY_THRESHOLD,
  targetReductionRatio = DEFAULT_TARGET_REDUCTION_RATIO,
  pinPatterns = [],
}: {
  pack: any;
  evalCases?: ProCutEvalCase[];
  evaluateAblationFn?: any;
  minUtilityThreshold?: number;
  redundancyThreshold?: number;
  targetReductionRatio?: number;
  pinPatterns?: Array<string | RegExp>;
}): { prunedPack: any; report: ProCutTargetReport } {
  const blocks = decomposeDomainPackBlocks(pack, { pinPatterns });
  const attribution = computeOfflineBlockAttribution({ blocks, evalCases, evaluateAblationFn });
  const res = prunePromptBlocksWithProCut({
    blocks,
    attribution,
    minUtilityThreshold,
    redundancyThreshold,
    targetReductionRatio,
  });

  const byPrefix = (prefix: string) =>
    res.blocks
      .filter((b) => b.sectionKey.startsWith(prefix) && b.action !== 'prune' && b.outputText.trim())
      .map((b) => b.outputText.trim())
      .join('\n')
      .trim();

  const origPersona = pack?.persona && typeof pack.persona === 'object' ? pack.persona : {};
  const prunedPersona = {
    ...origPersona,
    ...(origPersona.coordinatorPrompt
      ? { coordinatorPrompt: byPrefix('persona.coordinatorPrompt#') || origPersona.coordinatorPrompt.split('\n')[0] }
      : {}),
    ...(origPersona.workerPrompt
      ? { workerPrompt: byPrefix('persona.workerPrompt#') || distillVerboseInstructionBlock(origPersona.workerPrompt) }
      : {}),
    ...(origPersona.voicePrompt ? { voicePrompt: byPrefix('persona.voicePrompt#') } : {}),
    ...(origPersona.voiceThreadPrompt ? { voiceThreadPrompt: byPrefix('persona.voiceThreadPrompt#') } : {}),
    ...(origPersona.styleDirective
      ? { styleDirective: byPrefix('persona.styleDirective#') || distillVerboseInstructionBlock(origPersona.styleDirective) }
      : {}),
    ...(origPersona.groundingGuidance
      ? { groundingGuidance: byPrefix('persona.groundingGuidance#') || distillVerboseInstructionBlock(origPersona.groundingGuidance) }
      : {}),
  };

  const origRoutines = Array.isArray(pack?.workflows?.routineTemplates) ? pack.workflows.routineTemplates : [];
  const prunedRoutines = origRoutines.map((r: any) => {
    const rid = String(r?.id || 'routine');
    const goal = byPrefix(`routine.${rid}.goalPrompt#`);
    return {
      ...r,
      goalPrompt: goal || distillVerboseInstructionBlock(String(r?.goalPrompt || '')),
    };
  });

  const prunedPack = {
    ...pack,
    persona: prunedPersona,
    workflows: {
      ...(pack?.workflows || {}),
      routineTemplates: prunedRoutines,
    },
  };

  const tokenSavingsRatio =
    res.baselineTokens > 0 ? Number(((res.baselineTokens - res.prunedTokens) / res.baselineTokens).toFixed(4)) : 0;

  return {
    prunedPack,
    report: {
      sourceKind: 'domain_pack',
      targetId: String(pack?.id || pack?.name || 'pack'),
      baselineChars: res.baselineChars,
      prunedChars: res.prunedChars,
      baselineTokens: res.baselineTokens,
      prunedTokens: res.prunedTokens,
      reductionRatio: res.reductionRatio,
      tokenSavingsRatio,
      keptCount: res.blocks.filter((b) => b.action === 'keep').length,
      compressedCount: res.blocks.filter((b) => b.action === 'compress').length,
      prunedCount: res.blocks.filter((b) => b.action === 'prune').length,
      protectedCount: res.blocks.filter((b) => b.hardProtected).length,
      safetyInvariantsPreserved: res.safetyInvariantsPreserved,
      blocks: res.blocks,
    },
  };
}

export function pruneConnectorTemplate({
  connector,
  evalCases = [],
  evaluateAblationFn = null,
  minUtilityThreshold = DEFAULT_MIN_UTILITY_THRESHOLD,
  redundancyThreshold = DEFAULT_REDUNDANCY_THRESHOLD,
  targetReductionRatio = DEFAULT_TARGET_REDUCTION_RATIO,
  pinPatterns = [],
}: {
  connector: any;
  evalCases?: ProCutEvalCase[];
  evaluateAblationFn?: any;
  minUtilityThreshold?: number;
  redundancyThreshold?: number;
  targetReductionRatio?: number;
  pinPatterns?: Array<string | RegExp>;
}): { prunedConnector: any; report: ProCutTargetReport } {
  const blocks = decomposeConnectorTemplateBlocks(connector, { pinPatterns });
  const attribution = computeOfflineBlockAttribution({ blocks, evalCases, evaluateAblationFn });
  const res = prunePromptBlocksWithProCut({
    blocks,
    attribution,
    minUtilityThreshold,
    redundancyThreshold,
    targetReductionRatio,
  });

  const blockMap = new Map(res.blocks.map((b) => [b.sectionKey, b]));
  const nextStandingRuleNote = (() => {
    const blk = blockMap.get('standingRuleNote');
    if (!blk) return connector?.standingRuleNote;
    return blk.action === 'prune' ? '' : blk.outputText;
  })();
  const nextTagline = (() => {
    const blk = blockMap.get('tagline');
    if (!blk) return connector?.tagline;
    return blk.action === 'prune' ? '' : blk.outputText;
  })();

  const nextTools = (Array.isArray(connector?.tools) ? connector.tools : []).map((tool: any) => {
    const tName = String(tool?.name || '').trim();
    const descBlk = blockMap.get(`tool.${tName}.description`);
    const nextDesc = descBlk
      ? descBlk.action === 'prune'
        ? tName.replace(/_/g, ' ')
        : descBlk.outputText
      : tool?.description;

    const origSchema = tool?.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
    const origProps =
      origSchema.properties && typeof origSchema.properties === 'object' ? origSchema.properties : {};
    const nextProps: Record<string, any> = {};
    for (const [pName, pSpec] of Object.entries<any>(origProps)) {
      const pBlk = blockMap.get(`tool.${tName}.param.${pName}`);
      if (!pBlk) {
        nextProps[pName] = { ...pSpec };
      } else if (pBlk.action === 'prune') {
        const { description: _omit, ...restSpec } = pSpec || {};
        nextProps[pName] = { ...restSpec };
      } else {
        nextProps[pName] = { ...pSpec, description: pBlk.outputText };
      }
    }
    return {
      ...tool,
      description: nextDesc,
      inputSchema: {
        ...origSchema,
        properties: nextProps,
      },
    };
  });

  const nextResources = (Array.isArray(connector?.resources) ? connector.resources : []).map((r: any) => {
    const rUri = String(r?.uri || r?.name || 'resource');
    const rBlk = blockMap.get(`resource.${rUri}.description`);
    return {
      ...r,
      ...(rBlk ? { description: rBlk.action === 'prune' ? '' : rBlk.outputText } : {}),
    };
  });

  const prunedConnector = {
    ...connector,
    ...(connector?.tagline !== undefined ? { tagline: nextTagline } : {}),
    ...(connector?.standingRuleNote !== undefined ? { standingRuleNote: nextStandingRuleNote } : {}),
    tools: nextTools,
    resources: nextResources,
  };

  const tokenSavingsRatio =
    res.baselineTokens > 0 ? Number(((res.baselineTokens - res.prunedTokens) / res.baselineTokens).toFixed(4)) : 0;

  return {
    prunedConnector,
    report: {
      sourceKind: 'connector_template',
      targetId: String(connector?.connectorId || connector?.providerId || connector?.id || 'connector'),
      baselineChars: res.baselineChars,
      prunedChars: res.prunedChars,
      baselineTokens: res.baselineTokens,
      prunedTokens: res.prunedTokens,
      reductionRatio: res.reductionRatio,
      tokenSavingsRatio,
      keptCount: res.blocks.filter((b) => b.action === 'keep').length,
      compressedCount: res.blocks.filter((b) => b.action === 'compress').length,
      prunedCount: res.blocks.filter((b) => b.action === 'prune').length,
      protectedCount: res.blocks.filter((b) => b.hardProtected).length,
      safetyInvariantsPreserved: res.safetyInvariantsPreserved,
      blocks: res.blocks,
    },
  };
}

export function runProCutOfflineSuite({
  staticPrompts = [],
  domainPacks = [],
  connectors = [],
  evalCases = [],
  evaluateAblationFn = null,
  minUtilityThreshold = DEFAULT_MIN_UTILITY_THRESHOLD,
  redundancyThreshold = DEFAULT_REDUNDANCY_THRESHOLD,
  targetReductionRatio = DEFAULT_TARGET_REDUCTION_RATIO,
  pinPatterns = [],
}: {
  staticPrompts?: Array<{ targetId: string; promptText: string }>;
  domainPacks?: any[];
  connectors?: any[];
  evalCases?: ProCutEvalCase[];
  evaluateAblationFn?: any;
  minUtilityThreshold?: number;
  redundancyThreshold?: number;
  targetReductionRatio?: number;
  pinPatterns?: Array<string | RegExp>;
} = {}) {
  const prunedPrompts: Record<string, string> = {};
  const prunedDomainPacks: any[] = [];
  const prunedConnectors: any[] = [];
  const reports: ProCutTargetReport[] = [];

  for (const sp of staticPrompts) {
    if (!sp?.promptText) continue;
    const out = pruneStaticSystemPrompt({
      targetId: sp.targetId || 'system_prompt',
      promptText: sp.promptText,
      evalCases,
      evaluateAblationFn,
      minUtilityThreshold,
      redundancyThreshold,
      targetReductionRatio,
      pinPatterns,
    });
    prunedPrompts[out.report.targetId] = out.prunedPrompt;
    reports.push(out.report);
  }

  for (const pack of domainPacks) {
    const out = pruneDomainPackTemplate({
      pack,
      evalCases: evalCases.filter((e) => !e.domainPackId || e.domainPackId === pack?.id),
      evaluateAblationFn,
      minUtilityThreshold,
      redundancyThreshold,
      targetReductionRatio,
      pinPatterns,
    });
    prunedDomainPacks.push(out.prunedPack);
    reports.push(out.report);
  }

  for (const conn of connectors) {
    const cid = String(conn?.connectorId || conn?.providerId || '');
    const out = pruneConnectorTemplate({
      connector: conn,
      evalCases: evalCases.filter((e) => !e.connectorIds?.length || e.connectorIds.includes(cid)),
      evaluateAblationFn,
      minUtilityThreshold,
      redundancyThreshold,
      targetReductionRatio,
      pinPatterns,
    });
    prunedConnectors.push(out.prunedConnector);
    reports.push(out.report);
  }

  const baselineChars = reports.reduce((s, r) => s + r.baselineChars, 0);
  const prunedChars = reports.reduce((s, r) => s + r.prunedChars, 0);
  const baselineTokens = reports.reduce((s, r) => s + r.baselineTokens, 0);
  const prunedTokens = reports.reduce((s, r) => s + r.prunedTokens, 0);
  const reductionRatio = baselineChars > 0 ? Number(((baselineChars - prunedChars) / baselineChars).toFixed(4)) : 0;
  const tokenSavingsRatio =
    baselineTokens > 0 ? Number(((baselineTokens - prunedTokens) / baselineTokens).toFixed(4)) : 0;
  const safetyInvariantsPreserved = reports.every((r) => r.safetyInvariantsPreserved);

  return {
    version: PRO_CUT_VERSION,
    generatedAt: new Date().toISOString(),
    config: {
      minUtilityThreshold,
      redundancyThreshold,
      targetReductionRatio,
    },
    summary: {
      targetCount: reports.length,
      baselineChars,
      prunedChars,
      baselineTokens,
      prunedTokens,
      reductionRatio,
      tokenSavingsRatio,
      savedChars: baselineChars - prunedChars,
      savedTokens: baselineTokens - prunedTokens,
      safetyInvariantsPreserved,
      keptBlocks: reports.reduce((s, r) => s + r.keptCount, 0),
      compressedBlocks: reports.reduce((s, r) => s + r.compressedCount, 0),
      prunedBlocks: reports.reduce((s, r) => s + r.prunedCount, 0),
      protectedBlocks: reports.reduce((s, r) => s + r.protectedCount, 0),
    },
    reports: reports.map(({ blocks: _omitBlocks, ...rest }) => ({
      ...rest,
      topPrunedSamples: _omitBlocks
        .filter((b) => b.action === 'prune')
        .slice(0, 6)
        .map((b) => ({ id: b.id, savedTokens: b.savedTokens, rationale: b.rationale })),
    })),
    artifacts: {
      staticPrompts: prunedPrompts,
      domainPacks: prunedDomainPacks,
      connectors: prunedConnectors,
    },
  };
}

export function verifyProCutManifestIntegrity(manifest: any): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!manifest || typeof manifest !== 'object') {
    return { ok: false, errors: ['manifest_missing'] };
  }
  if (manifest.version !== PRO_CUT_VERSION) {
    errors.push(`version_mismatch:${manifest.version}`);
  }
  if (!manifest.summary?.safetyInvariantsPreserved) {
    errors.push('safety_invariants_not_preserved');
  }
  if (Number(manifest.summary?.prunedTokens || 0) > Number(manifest.summary?.baselineTokens || 0)) {
    errors.push('pruned_exceeds_baseline_tokens');
  }
  for (const conn of Array.isArray(manifest?.artifacts?.connectors) ? manifest.artifacts.connectors : []) {
    if (!Array.isArray(conn.tools) || conn.tools.length === 0) {
      errors.push(`connector_missing_tools:${conn.connectorId || conn.providerId}`);
    }
    for (const t of conn.tools || []) {
      if (!t?.name) errors.push('connector_tool_missing_name');
    }
  }
  for (const pack of Array.isArray(manifest?.artifacts?.domainPacks) ? manifest.artifacts.domainPacks : []) {
    if (!pack?.id || !Array.isArray(pack.workspaceSlots) || pack.workspaceSlots.length === 0) {
      errors.push(`domain_pack_missing_slots:${pack?.id || 'unknown'}`);
    }
  }
  return { ok: errors.length === 0, errors };
}
