/**
 * Declarative PackManifest for the Code / Software Engineering pack.
 * Derives its slash commands directly from CODE_ONLY_SLASH_COMMANDS so the
 * kernel replaces hardcoded `isCodePack` branches with manifest declarations.
 */
import { getBuiltInDomainPack } from '../studio/domain-packs.js';
import { CODE_ONLY_SLASH_COMMANDS, SLOT_CONNECTOR_PROVIDERS, getPackFunctionScope, } from '../workspace/code-pack-connectors.js';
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
export function createCodePackManifest() {
    const domainPack = getBuiltInDomainPack('software-engineering');
    const codeCommands = Array.from(CODE_ONLY_SLASH_COMMANDS).sort().map(name => ({
        name,
        description: `Code workbench command /${name}`,
        scope: 'pack',
    }));
    return {
        id: domainPack.id,
        name: domainPack.name,
        shortLabel: domainPack.shortLabel,
        tagline: domainPack.tagline,
        profile: 'code',
        version: 1,
        isBuiltIn: true,
        uiEntry: 'code/index.html',
        connectorProviders: [...SLOT_CONNECTOR_PROVIDERS],
        slots: domainPack.workspaceSlots,
        capabilities: toCapabilities(domainPack),
        commands: codeCommands,
        tools: {
            allowedTools: [
                'kb_search',
                'kb_read',
                'vm_read_file',
                'vm_write_file',
                'vm_edit_file',
                'vm_exec',
                'bash',
                'sandbox_run_python',
                'wasm_run_python',
                'wasm_run_js',
                'repo_diff',
                'repo_test',
                'lsp_query',
                'ci_status',
                'github_pr',
                'load_workspace_skill',
                'replay_workspace_script',
                'narrow_run_policy',
            ],
            deniedTools: [
                'flashcard_review',
                'audio_coach_generate',
                'mock_exam_submit',
            ],
            allowExternalNetwork: true,
            allowProcessExec: true,
            requireEndorsementForExec: true,
            onViolation: 'require_reauth',
            maxTimeoutMs: 60_000,
        },
        memory: {
            namespace: 'software-engineering',
            untrustedShareRatio: 0.2,
            maxContextTokens: 64_000,
            maxContextBytes: 256_000,
            trustedPolicyTokens: 3_000,
        },
        routing: {
            thinkingLevel: 'high',
            preferFreeTier: false,
        },
        domainPack,
    };
}
export const CODE_PACK_MANIFEST = createCodePackManifest();
//# sourceMappingURL=code.js.map