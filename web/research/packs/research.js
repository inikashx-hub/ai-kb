/**
 * Declarative PackManifest for the General Research built-in domain pack.
 */
import { getBuiltInDomainPack } from '../studio/domain-packs.js';
import { getPackFunctionScope } from '../workspace/code-pack-connectors.js';
function toCapabilities(domainPack) {
    const scope = getPackFunctionScope(domainPack);
    return {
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
    };
}
export function createResearchPackManifest() {
    const domainPack = getBuiltInDomainPack('general-research');
    return {
        id: domainPack.id,
        name: domainPack.name,
        shortLabel: domainPack.shortLabel,
        tagline: domainPack.tagline,
        profile: 'research',
        version: 1,
        isBuiltIn: true,
        uiEntry: 'web/index.html',
        connectorProviders: ['google_workspace'],
        slots: domainPack.workspaceSlots,
        capabilities: toCapabilities(domainPack),
        commands: [
            { name: 'brief', description: 'Generate a morning research brief', scope: 'pack' },
            { name: 'synthesize', description: 'Synthesize sources with citations', scope: 'pack' },
            { name: 'gaps', description: 'Surface open research questions and gaps', scope: 'pack' },
            { name: 'notes', description: 'Search or update literature notes', scope: 'pack' },
        ],
        tools: {
            allowedTools: [
                'kb_search',
                'kb_read',
                'workspace_drive_read',
                'workspace_docs_read',
                'gmail_read',
                'wasm_run_python',
                'narrow_run_policy',
            ],
            deniedTools: [
                'bash',
                'vm_exec',
                'git_push',
                'repo_pr_create',
                'deploy_production',
            ],
            allowExternalNetwork: false,
            allowProcessExec: false,
            requireEndorsementForExec: true,
            onViolation: 'deny',
            maxTimeoutMs: 45_000,
        },
        memory: {
            namespace: 'general-research',
            untrustedShareRatio: 0.25,
            maxContextTokens: 56_000,
            maxContextBytes: 224_000,
            trustedPolicyTokens: 2_500,
        },
        routing: {
            thinkingLevel: 'high',
            preferFreeTier: false,
        },
        domainPack,
    };
}
export const RESEARCH_PACK_MANIFEST = createResearchPackManifest();
//# sourceMappingURL=research.js.map