/**
 * Built-in pack manifest registry and default kernel factory.
 * Bridges built-in DomainPacks into normalized PackManifests.
 */
import { BUILTIN_DOMAIN_PACKS, DEFAULT_DOMAIN_PACK_ID } from './domain-packs-core.mjs';
import { createKernel, normalizePackManifest } from './kernel-core.mjs';
import { getPackFunctionScope, isCodeDomainPack } from './coding-session-core.mjs';

function buildManifestFromBuiltin(rawPack) {
  const id = String(rawPack?.id || '').trim().toLowerCase();
  const scope = getPackFunctionScope(rawPack);
  const isCode = isCodeDomainPack(rawPack);
  return normalizePackManifest({
    id,
    name: String(rawPack?.name || id),
    shortLabel: String(rawPack?.shortLabel || rawPack?.name || id),
    tagline: String(rawPack?.tagline || ''),
    profile: scope.profile,
    version: 1,
    isBuiltIn: true,
    uiEntry: isCode ? 'code/index.html' : 'web/index.html',
    connectorProviders: isCode
      ? ['github', 'gitlab', 'linear', 'ci', 'google_workspace']
      : ['google_workspace'],
    slots: Array.isArray(rawPack?.workspaceSlots) ? rawPack.workspaceSlots : [],
    capabilities: {
      showStudio: scope.showStudio,
      showAudioCoach: scope.showAudioCoach,
      showCardsDueStat: scope.showCardsDueStat,
      showCodeWorkbench: scope.showCodeWorkbench,
      showCodeSlashTools: scope.showCodeSlashTools,
      showRepoConnectors: scope.showRepoConnectors,
      navPacksLabel: scope.navPacksLabel,
      navJourneyLabel: scope.navJourneyLabel,
      mobileArtifactsLabel: scope.mobileArtifactsLabel,
      moreMenuAriaLabel: scope.moreMenuAriaLabel,
      packKindLabel: scope.packKindLabel,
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
      allowedTools: ['kb_search', 'kb_read', 'narrow_run_policy'],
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
      maxContextTokens: 48_000,
      maxContextBytes: 192_000,
      trustedPolicyTokens: 2_000,
    },
    routing: {
      thinkingLevel: isCode ? 'high' : 'medium',
      preferFreeTier: !isCode,
    },
    domainPack: rawPack,
  });
}

const BUILTIN_MANIFESTS = new Map();
for (const p of Array.isArray(BUILTIN_DOMAIN_PACKS) ? BUILTIN_DOMAIN_PACKS : []) {
  const m = buildManifestFromBuiltin(p);
  BUILTIN_MANIFESTS.set(m.id, m);
}

export function resolvePackManifestById(packId) {
  const clean = String(packId || '').trim().toLowerCase();
  if (!clean) return null;
  return BUILTIN_MANIFESTS.get(clean) || null;
}

export function listBuiltInPackManifests() {
  return Array.from(BUILTIN_MANIFESTS.values());
}

export function createDefaultKernel() {
  return createKernel({
    packs: listBuiltInPackManifests(),
    activePackId: DEFAULT_DOMAIN_PACK_ID,
  });
}
