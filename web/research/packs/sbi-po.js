/**
 * Declarative PackManifest for SBI PO 2027 study pack.
 * Reuses existing domain-packs.ts and code-pack-connectors.ts definitions
 * without modifying legacy runtime behavior.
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
export function createSbiPoPackManifest() {
    const domainPack = getBuiltInDomainPack('sbi-po-2027');
    return {
        id: domainPack.id,
        name: domainPack.name,
        shortLabel: domainPack.shortLabel,
        tagline: domainPack.tagline,
        profile: 'study',
        version: 1,
        isBuiltIn: true,
        uiEntry: 'web/index.html',
        connectorProviders: ['google_workspace'],
        slots: domainPack.workspaceSlots,
        capabilities: toCapabilities(domainPack),
        commands: [
            { name: 'brief', description: 'Generate the daily study practice brief', scope: 'pack' },
            { name: 'drill', description: 'Launch a timed Quant/Reasoning/English drill', scope: 'pack' },
            { name: 'mock', description: 'Inspect or log mock exam scorecards', scope: 'pack' },
            { name: 'cards', description: 'Review due rapid-fire flashcards', scope: 'pack' },
            { name: 'calc', description: 'Open rapid arithmetic/DI calculation practice', scope: 'pack' },
            { name: 'audio', description: 'Start the spoken audio study coach', scope: 'pack' },
            { name: 'ga', description: 'Scan RBI/SEBI/banking GA alerts', scope: 'pack' },
            { name: 'notes', description: 'Search or synthesize study notes', scope: 'pack' },
        ],
        tools: {
            allowedTools: [
                'kb_search',
                'kb_read',
                'workspace_drive_read',
                'workspace_docs_read',
                'workspace_sheets_read',
                'workspace_tasks_write',
                'gmail_read',
                'flashcard_review',
                'audio_coach_generate',
                'wasm_run_python',
                'narrow_run_policy',
            ],
            deniedTools: [
                'bash',
                'vm_exec',
                'vm_write_file',
                'vm_edit_file',
                'git_push',
                'repo_pr_create',
                'ci_trigger',
                'deploy_production',
            ],
            allowExternalNetwork: false,
            allowProcessExec: false,
            requireEndorsementForExec: true,
            onViolation: 'deny',
            maxTimeoutMs: 30_000,
        },
        memory: {
            namespace: 'sbi-po-2027',
            untrustedShareRatio: 0.25,
            maxContextTokens: 48_000,
            maxContextBytes: 192_000,
            trustedPolicyTokens: 2_000,
        },
        routing: {
            thinkingLevel: 'medium',
            preferFreeTier: true,
        },
        domainPack,
    };
}
export const SBI_PO_PACK_MANIFEST = createSbiPoPackManifest();
//# sourceMappingURL=sbi-po.js.map