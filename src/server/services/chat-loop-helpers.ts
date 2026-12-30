import { buildToolInstructionsSection } from '../../../web/lib/project-core.mjs';
import { logSwallowed } from './error-log.js';

export interface DomainPackLike {
  name?: string;
  persona?: {
    coordinatorRoleLabel?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export function filterAllowedMcpConnectors<T extends { id?: string }>(
  rawEnabledMcp: T[],
  allowedConnectors: string[]
): T[] {
  if (allowedConnectors.includes('__deny_all__')) {
    return [];
  }
  if (
    !allowedConnectors.length ||
    allowedConnectors.includes('*') ||
    allowedConnectors.includes('mcp') ||
    allowedConnectors.includes('mcp:*')
  ) {
    return rawEnabledMcp;
  }
  return rawEnabledMcp.filter((c) => {
    const idLow = String(c?.id || '').toLowerCase();
    return allowedConnectors.includes(`mcp:${idLow}`) || allowedConnectors.includes(idLow);
  });
}

export function pickSubagentModelForTier(
  tier: string,
  primaryModel: string,
  fallbackModels: string[] = []
): string {
  const candidates = [primaryModel, ...(Array.isArray(fallbackModels) ? fallbackModels : [])]
    .map((m) => String(m || '').trim())
    .filter(Boolean);
  if (!candidates.length) return primaryModel;
  if (tier === 'fast') {
    const fastHit = candidates.find((m) => /(?:flash|lite|\bmini\b|haiku)/i.test(m));
    if (fastHit) return fastHit;
  } else if (tier === 'frontier') {
    const frontierHit = candidates.find((m) => /(pro|ultra|opus)/i.test(m));
    if (frontierHit) return frontierHit;
  }
  return primaryModel || candidates[0];
}

export interface SubagentJsonSummary {
  status?: string;
  findings?: unknown[];
  changedFiles?: unknown[];
  confidence?: unknown;
  verification?: {
    passed?: boolean;
    summary?: string;
    checksRun?: unknown[];
  };
  [key: string]: unknown;
}

export function extractSubagentJsonSummary(rawText = ''): SubagentJsonSummary | null {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return null;
  try {
    const parsed: unknown = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as SubagentJsonSummary)
      : null;
  } catch (err: unknown) {
    logSwallowed('chat-loop-helpers:extractSubagentJsonSummary', err);
    return null;
  }
}

export function buildSynthesizeSystemInstruction({
  activePack,
  preferArtifact = false,
  visualArtifacts = false,
  enableTools = false,
  instructions = '',
  projectMemory = '',
}: {
  activePack?: DomainPackLike | null;
  preferArtifact?: boolean;
  visualArtifacts?: boolean;
  enableTools?: boolean;
  instructions?: string;
  projectMemory?: string;
}): string {
  const cleanInst = String(instructions || '').trim().slice(0, 8000);
  const cleanMem = String(projectMemory || '').trim().slice(0, 6000);
  const pack = activePack || {};
  return [
    `You are the ${pack.persona?.coordinatorRoleLabel || 'Chief-of-Staff Project Coordinator'} for a ${
      pack.name || 'curated knowledge'
    } workspace.`,
    'Multiple parallel worker threads have finished executing sub-tasks. Your job is Two-Way Coordinator Synthesis:',
    '1. Synthesize the combined findings across all workers into one clear, structured executive brief (avoid repeating raw fluff).',
    '2. Cross-reference worker outputs against any Weak Areas & Mistake Radar, Semantic Cluster Links, L1 Topic Mastery anchors, and Retrieved KB Evidence ([S#]) provided.',
    '3. Call out any gaps, cross-source contradictions, or workers that failed/stalled so the user knows what still needs attention.',
    '4. End with a prioritized 1-2-3 Next Action Plan.',
    '5. Optionally emit <kb-memory>- 1-line cross-thread insight</kb-memory> for reusable takeaways, and preserve/summarize key [TRACK | ...] items if issues were flagged.',
    visualArtifacts
      ? '6. Visually Interactive Artifacts mode is ON: pair the synthesis with an interactive <kb-artifact title="Visual Synthesis Map" type="html">...</kb-artifact> SVG/timeline explainer or call create_study_artifact when interactive study tools are enabled.'
      : preferArtifact
        ? '6. When a combined comparison table or consolidated reference sheet adds clear value, wrap it in <kb-artifact title="Consolidated Study Brief" type="markdown|table">...</kb-artifact>.'
        : '6. Keep the synthesis crisp in conversational markdown unless a consolidated <kb-artifact> table clearly improves clarity.',
    enableTools ? `\n${buildToolInstructionsSection('coordinator', { activePack: pack })}` : '',
    cleanInst ? `\n### Project Instructions\n${cleanInst}` : '',
    cleanMem ? `\n### Shared Project Memory\n${cleanMem}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
