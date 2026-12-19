/**
 * Built-in PackManifest registry & default microkernel factory.
 */
import { BUILTIN_DOMAIN_PACKS, DEFAULT_DOMAIN_PACK_ID } from './domain-packs-core.mjs';
import { createKernel, normalizePackManifest } from './kernel-core.mjs';
import { isCodeDomainPack } from './coding-session-core.mjs';

function buildManifestFromBuiltIn(rawPack) {
  const id = String(rawPack?.id || '').trim().toLowerCase();
  const isCode = isCodeDomainPack(rawPack);
  return normalizePackManifest({
    id,
    name: String(rawPack?.name || id),
    shortLabel: String(rawPack?.shortLabel || rawPack?.name || id),
    tagline: String(rawPack?.tagline || ''),
    profile: isCode ? 'code' : id === 'general-research' ? 'research' : 'study',
    version: 1,
    isBuiltIn: true,
    uiEntry: isCode ? 'code/index.html' : 'web/index.html',
    connectorProviders: isCode
      ? ['github', 'gitlab', 'linear', 'ci', 'google_workspace']
      : ['google_workspace'],
    slots: Array.isArray(rawPack?.workspaceSlots) ? rawPack.workspaceSlots : [],
    capabilities: {
      showStudio: !isCode,
      showAudioCoach: !isCode,
      showCardsDueStat: !isCode,
      showCodeWorkbench: isCode,
      showCodeSlashTools: isCode,
      showRepoConnectors: isCode,
      navPacksLabel: 'Packs',
      navJourneyLabel: isCode ? 'Timeline' : 'Journey',
      mobileArtifactsLabel: isCode ? 'Files' : 'Artifacts',
      moreMenuAriaLabel: 'More navigation',
      packKindLabel: isCode ? 'Code' : 'Study',
    },
    commands: isCode
      ? [
          { name: 'code', description: 'Open code workbench', scope: 'pack' },
          { name: 'diff', description: 'Inspect workspace diff', scope: 'pack' },
          { name: 'test', description: 'Run project tests', scope: 'pack' },
        ]
      : [
          { name: 'brief', description: 'Generate daily brief', scope: 'pack' },
          { name: 'notes', description: 'Search pack notes', scope: 'pack' },
        ],
    tools: {
      allowedTools: isCode
        ? ['kb_search', 'kb_read', 'narrow_run_policy', 'code_*']
        : ['kb_search', 'kb_read', 'narrow_run_policy'],
      deniedTools: isCode
        ? ['flashcard_review', 'audio_coach_generate', 'mock_exam_submit']
        : ['bash', 'vm_exec', 'git_push', 'repo_pr_create', 'deploy_production'],
      allowExternalNetwork: isCode,
      allowProcessExec: isCode,
      requireEndorsementForExec: true,
      onViolation: isCode ? 'require_reauth' : 'deny',
    },
    memory: {
      namespace: id,
      untrustedShareRatio: 0.25,
      maxContextTokens: isCode ? 64_000 : 48_000,
      maxContextBytes: isCode ? 256_000 : 192_000,
      trustedPolicyTokens: 2_000,
    },
    routing: {
      thinkingLevel: isCode ? 'high' : 'medium',
      preferFreeTier: !isCode,
    },
    domainPack: rawPack,
  });
}

const BUILTIN_MANIFESTS = new Map(
  (Array.isArray(BUILTIN_DOMAIN_PACKS) ? BUILTIN_DOMAIN_PACKS : []).map(p => {
    const m = buildManifestFromBuiltIn(p);
    return [m.id, m];
  })
);

export function resolvePackManifestById(packId = '') {
  const clean = String(packId || '').trim().toLowerCase();
  if (!clean) return null;
  return BUILTIN_MANIFESTS.get(clean) || null;
}

export function listBuiltInPackManifests() {
  return Array.from(BUILTIN_MANIFESTS.values());
}

export function createDefaultKernel() {
  return createKernel({
    initialPacks: listBuiltInPackManifests(),
    activePackId: DEFAULT_DOMAIN_PACK_ID,
  });
}
