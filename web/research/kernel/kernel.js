/**
 * Thin runtime-agnostic Microkernel for managing isolated domain packs
 * over shared src/research/ security, routing, and compression primitives.
 *
 * Four core seams:
 *   1. Pack Registry (PackManifest) — zero pack-specific conditionals
 *   2. Pack-Scoped Storage (getPackStore + explicit bridge grants)
 *   3. Policy-Guarded Syscall Boundary (dispatchTool -> allowlist -> Progent -> agent-libOS + evidence chain)
 *   4. Run Router (routeRun -> gemini-cascade + COMA isolated compression budgets)
 */
import { LIBOS_GENESIS_EVIDENCE_HASH, createEvidenceEntrySync, evaluateLibOsOperationAdmission, normalizeTrustRole, verifyEvidenceChainSync, } from '../security/agent-libos.js';
import { DEFAULT_UNTRUSTED_SHARE_RATIO, computeIsolatedCompressionBudgets, } from '../security/coma-budget.js';
import { deriveInitialProgentPolicy, evaluateProgentToolCall, } from '../security/progent-policy.js';
import { DEFAULT_FALLBACK_TEXT_MODELS, DEFAULT_PRIMARY_TEXT_MODEL, buildTextModelAttemptSequence, } from '../agents/gemini-cascade.js';
import { createInMemoryKvAdapter, createPackScopedStore, normalizePackNamespace, } from './pack-store.js';
const DEFAULT_SHARED_COMMANDS = [
    { name: 'help', description: 'Show commands available in the active pack', scope: 'shared' },
    { name: 'status', description: 'Show active pack scope and health summary', scope: 'shared' },
    { name: 'sources', description: 'Inspect retrieved knowledge base sources', scope: 'shared' },
    { name: 'clear', description: 'Clear current conversation view', scope: 'shared' },
];
function normalizeCommandName(raw = '') {
    return String(raw || '').trim().toLowerCase().replace(/^\/+/, '');
}
function dedupeLower(list = []) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
        const clean = String(item || '').trim().toLowerCase();
        if (!clean || seen.has(clean))
            continue;
        seen.add(clean);
        out.push(clean);
    }
    return out;
}
export function normalizePackManifest(raw) {
    const id = String(raw?.id || '').trim().toLowerCase();
    if (!id)
        throw new Error('PackManifest requires a non-empty id.');
    if (!raw?.name?.trim())
        throw new Error(`PackManifest "${id}" requires a non-empty name.`);
    const namespace = normalizePackNamespace(raw.memory?.namespace || id);
    const deniedSet = new Set(dedupeLower(raw.tools?.deniedTools || []));
    const allowedTools = dedupeLower(raw.tools?.allowedTools || []).filter(t => !deniedSet.has(t));
    const seenCmds = new Set();
    const commands = [];
    for (const cmd of raw.commands || []) {
        const name = normalizeCommandName(cmd.name);
        if (!name || seenCmds.has(name))
            continue;
        seenCmds.add(name);
        commands.push({
            name,
            description: String(cmd.description || '').trim(),
            scope: cmd.scope === 'shared' ? 'shared' : 'pack',
        });
    }
    return {
        ...raw,
        id,
        name: raw.name.trim(),
        shortLabel: String(raw.shortLabel || raw.name).trim(),
        tagline: String(raw.tagline || '').trim(),
        profile: raw.profile || 'study',
        version: Math.max(1, Number(raw.version) || 1),
        isBuiltIn: Boolean(raw.isBuiltIn),
        uiEntry: String(raw.uiEntry || 'web/index.html').trim(),
        connectorProviders: Array.isArray(raw.connectorProviders) ? [...raw.connectorProviders] : [],
        slots: Array.isArray(raw.slots) ? [...raw.slots] : [],
        capabilities: { ...raw.capabilities },
        commands,
        tools: {
            allowedTools,
            deniedTools: Array.from(deniedSet),
            allowedDomains: raw.tools?.allowedDomains ?? null,
            allowedReadPathPrefixes: raw.tools?.allowedReadPathPrefixes ?? null,
            allowedWritePathPrefixes: raw.tools?.allowedWritePathPrefixes ?? null,
            allowExternalNetwork: Boolean(raw.tools?.allowExternalNetwork),
            allowProcessExec: Boolean(raw.tools?.allowProcessExec),
            requireEndorsementForExec: raw.tools?.requireEndorsementForExec !== false,
            onViolation: raw.tools?.onViolation === 'require_reauth' ? 'require_reauth' : 'deny',
            maxTimeoutMs: raw.tools?.maxTimeoutMs ?? null,
        },
        memory: {
            namespace,
            untrustedShareRatio: Math.max(0.05, Math.min(0.45, Number(raw.memory?.untrustedShareRatio) || DEFAULT_UNTRUSTED_SHARE_RATIO)),
            maxContextTokens: Math.max(1024, Math.round(Number(raw.memory?.maxContextTokens) || 48_000)),
            maxContextBytes: Math.max(4096, Math.round(Number(raw.memory?.maxContextBytes) || 192_000)),
            trustedPolicyTokens: Math.max(0, Math.round(Number(raw.memory?.trustedPolicyTokens) || 0)),
        },
        routing: {
            primaryModel: raw.routing?.primaryModel || DEFAULT_PRIMARY_TEXT_MODEL,
            fallbackModels: Array.isArray(raw.routing?.fallbackModels)
                ? [...raw.routing.fallbackModels]
                : [...DEFAULT_FALLBACK_TEXT_MODELS],
            thinkingLevel: raw.routing?.thinkingLevel || 'medium',
            preferFreeTier: Boolean(raw.routing?.preferFreeTier),
        },
    };
}
export function createKernel(options = {}) {
    const kv = options.kv || createInMemoryKvAdapter();
    const now = options.now || (() => new Date());
    const sharedCommands = (options.sharedCommands || DEFAULT_SHARED_COMMANDS).map(c => ({
        name: normalizeCommandName(c.name),
        description: c.description,
        scope: 'shared',
    }));
    const packs = new Map();
    const stores = new Map();
    const handlers = new Map();
    const bridges = new Map();
    const evidenceLog = [];
    let activePackId = null;
    let bridgeSeq = 0;
    if (options.toolHandlers) {
        for (const [name, fn] of Object.entries(options.toolHandlers)) {
            handlers.set(String(name).trim().toLowerCase(), fn);
        }
    }
    function appendEvidence(payload) {
        const prevHash = evidenceLog.length
            ? evidenceLog[evidenceLog.length - 1].evidenceHash
            : LIBOS_GENESIS_EVIDENCE_HASH;
        const seq = evidenceLog.length + 1;
        const ts = now().toISOString();
        const entry = createEvidenceEntrySync({
            runId: payload.runId || 'kernel',
            seq,
            opType: payload.opType,
            toolName: payload.toolName,
            actorRole: payload.actorRole,
            decision: payload.decision,
            reason: payload.reason,
            timestamp: ts,
        }, prevHash);
        const full = {
            ...entry,
            packId: payload.packId,
            opType: payload.opType,
            toolName: payload.toolName,
            decision: payload.decision,
            reason: payload.reason,
            actorRole: payload.actorRole,
            ts,
        };
        evidenceLog.push(full);
        return full;
    }
    function requirePack(packId) {
        const id = String(packId || '').trim().toLowerCase();
        const pack = packs.get(id);
        if (!pack) {
            throw new Error(`Unknown pack "${packId}". Register it via kernel.registerPack() first.`);
        }
        return pack;
    }
    function getOrCreateStore(packId) {
        const pack = requirePack(packId);
        const existing = stores.get(pack.id);
        if (existing)
            return existing;
        const created = createPackScopedStore({
            packId: pack.id,
            namespace: pack.memory.namespace,
            kv,
            resolveNamespace: id => packs.get(String(id || '').trim().toLowerCase())?.memory.namespace ?? null,
            listBridgeGrants: () => Array.from(bridges.values()),
            now,
        });
        stores.set(pack.id, created);
        return created;
    }
    function derivePackProgentPolicy(packId, runId = 'kernel', userIntentText = '') {
        const pack = requirePack(packId);
        return deriveInitialProgentPolicy({
            runId,
            userIntentText,
            onViolation: pack.tools.onViolation,
            allowedTools: pack.tools.allowedTools,
            allowedDomains: pack.tools.allowedDomains,
            allowedReadPathPrefixes: pack.tools.allowedReadPathPrefixes,
            allowedWritePathPrefixes: pack.tools.allowedWritePathPrefixes,
            allowedCommands: pack.commands.map(c => c.name),
            allowedWorkspaceSlots: pack.slots.map(s => s.id),
            allowExternalNetwork: pack.tools.allowExternalNetwork,
            allowProcessExec: pack.tools.allowProcessExec,
            maxTimeoutMs: pack.tools.maxTimeoutMs,
        });
    }
    function listCommandsForPack(packId) {
        const pack = requirePack(packId);
        const byName = new Map();
        for (const c of sharedCommands)
            byName.set(c.name, c);
        for (const c of pack.commands)
            byName.set(c.name, c);
        return Array.from(byName.values());
    }
    function computeCompressionBudgets(packId, overrides = {}) {
        const pack = requirePack(packId);
        return computeIsolatedCompressionBudgets({
            totalMaxTokens: overrides.totalMaxTokens ?? pack.memory.maxContextTokens,
            totalMaxBytes: overrides.totalMaxBytes ?? pack.memory.maxContextBytes,
            trustedPolicyTokens: overrides.trustedPolicyTokens ?? pack.memory.trustedPolicyTokens,
            trustedPolicyBytes: overrides.trustedPolicyBytes ?? pack.memory.trustedPolicyTokens * 4,
            untrustedShareRatio: pack.memory.untrustedShareRatio,
        });
    }
    const kernel = {
        registerPack(rawManifest, opts = {}) {
            const manifest = normalizePackManifest(rawManifest);
            if (packs.has(manifest.id) && !opts.replace) {
                throw new Error(`Pack "${manifest.id}" is already registered. Pass { replace: true } to overwrite.`);
            }
            packs.set(manifest.id, manifest);
            stores.delete(manifest.id);
            if (!activePackId)
                activePackId = manifest.id;
            if (options.initialPackId && manifest.id === options.initialPackId.toLowerCase()) {
                activePackId = manifest.id;
            }
            return manifest;
        },
        unregisterPack(packId) {
            const id = String(packId || '').trim().toLowerCase();
            if (!packs.has(id))
                return false;
            packs.delete(id);
            stores.delete(id);
            if (activePackId === id) {
                activePackId = packs.size > 0 ? Array.from(packs.keys())[0] : null;
            }
            return true;
        },
        getPack(packId) {
            return packs.get(String(packId || '').trim().toLowerCase()) ?? null;
        },
        listPacks() {
            return Array.from(packs.values());
        },
        setActivePack(packId) {
            const pack = requirePack(packId);
            activePackId = pack.id;
            return pack;
        },
        getActivePack() {
            return activePackId ? packs.get(activePackId) ?? null : null;
        },
        canRunCommand(packId, command) {
            const pack = packs.get(String(packId || '').trim().toLowerCase());
            if (!pack) {
                return { allowed: false, reason: `Unknown pack "${packId}".` };
            }
            const clean = normalizeCommandName(command);
            if (!clean) {
                return { allowed: false, reason: 'Command name is empty.' };
            }
            const match = listCommandsForPack(pack.id).find(c => c.name === clean);
            if (!match) {
                return {
                    allowed: false,
                    reason: `Command "/${clean}" is not enabled in pack "${pack.id}".`,
                };
            }
            return { allowed: true, reason: '', command: match };
        },
        listCommandsForPack,
        getPackStore(packId) {
            return getOrCreateStore(packId);
        },
        grantBridge(input) {
            const fromPack = requirePack(input.fromPackId);
            const toPack = requirePack(input.toPackId);
            bridgeSeq += 1;
            const grant = {
                id: input.id || `bridge-${bridgeSeq}`,
                fromPackId: fromPack.id,
                toPackId: toPack.id,
                keyPrefix: String(input.keyPrefix || '').trim() || '*',
                reason: String(input.reason || 'Explicit cross-pack read grant').trim(),
                grantedBy: String(input.grantedBy || 'user').trim(),
                grantedAt: now().toISOString(),
                expiresAt: input.expiresAt ?? null,
            };
            bridges.set(grant.id, grant);
            appendEvidence({
                runId: 'kernel-bridge',
                opType: 'bridge_grant',
                toolName: 'grant_bridge',
                packId: toPack.id,
                decision: 'allow',
                reason: `${fromPack.id}:${grant.keyPrefix} -> ${toPack.id} (${grant.id})`,
                actorRole: 'user_endorsed',
            });
            return grant;
        },
        revokeBridge(grantId) {
            const grant = bridges.get(grantId);
            if (!grant)
                return false;
            bridges.delete(grantId);
            appendEvidence({
                runId: 'kernel-bridge',
                opType: 'bridge_revoke',
                toolName: 'revoke_bridge',
                packId: grant.toPackId,
                decision: 'revoke',
                reason: `Revoked bridge ${grantId}`,
                actorRole: 'user_endorsed',
            });
            return true;
        },
        listBridges() {
            return Array.from(bridges.values());
        },
        registerToolHandler(toolName, handler) {
            const clean = String(toolName || '').trim().toLowerCase();
            if (!clean)
                throw new Error('Tool name must be non-empty.');
            handlers.set(clean, handler);
        },
        derivePackProgentPolicy,
        async dispatchTool(req) {
            const cleanTool = String(req.toolName || '').trim().toLowerCase();
            const authorRole = normalizeTrustRole(req.authorRole || 'worker', 'worker');
            const pack = packs.get(String(req.packId || '').trim().toLowerCase());
            const runId = String(req.runId || 'kernel-run').trim();
            if (!pack) {
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: String(req.packId || ''),
                    decision: 'deny',
                    reason: `Unknown pack "${req.packId}".`,
                    actorRole: authorRole,
                });
                return {
                    allowed: false,
                    decision: 'deny',
                    stage: 'pack',
                    policy: 'kernel_unknown_pack',
                    reason: ev.reason,
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
            if (pack.tools.deniedTools.includes(cleanTool)) {
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: pack.id,
                    decision: 'deny',
                    reason: `Tool "${cleanTool}" is explicitly denied in pack "${pack.id}".`,
                    actorRole: authorRole,
                });
                return {
                    allowed: false,
                    decision: 'deny',
                    stage: 'allowlist',
                    policy: 'kernel_pack_denied_tool',
                    reason: ev.reason,
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
            if (pack.tools.allowedTools.length > 0 && !pack.tools.allowedTools.includes(cleanTool)) {
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: pack.id,
                    decision: pack.tools.onViolation,
                    reason: `Tool "${cleanTool}" is outside pack "${pack.id}" allowlist.`,
                    actorRole: authorRole,
                });
                return {
                    allowed: false,
                    decision: pack.tools.onViolation,
                    stage: 'allowlist',
                    policy: 'kernel_pack_allowlist',
                    reason: ev.reason,
                    requiresReauth: pack.tools.onViolation === 'require_reauth',
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
            const basePolicy = derivePackProgentPolicy(pack.id, runId);
            const effectivePolicy = req.policyOverride
                ? { ...basePolicy, ...req.policyOverride }
                : basePolicy;
            const progentRes = evaluateProgentToolCall(effectivePolicy, cleanTool, req.args || {}, req.meta || {});
            if (!progentRes.allowed) {
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: pack.id,
                    decision: progentRes.decision,
                    reason: progentRes.reason || `Progent denied "${cleanTool}".`,
                    actorRole: authorRole,
                });
                return {
                    allowed: false,
                    decision: progentRes.decision === 'require_reauth' ? 'require_reauth' : 'deny',
                    stage: 'progent',
                    policy: progentRes.violationKind || 'progent_policy',
                    reason: ev.reason,
                    requiresReauth: Boolean(progentRes.requiresReauth),
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
            const admission = evaluateLibOsOperationAdmission({
                toolName: cleanTool,
                args: req.args || {},
                currentRunId: runId,
                authorRole,
                claimedTrustRole: req.claimedTrustRole || '',
                workspaceProvenance: req.workspaceProvenance || null,
                targetArtifactProvenance: req.targetArtifactProvenance || null,
                targetContentsByPath: req.targetContentsByPath || null,
                evidenceChainEntries: evidenceLog,
                confirmed: Boolean(req.confirmed),
                ifcState: req.ifcState || null,
                effectClasses: req.effectClasses || [],
                meta: req.meta || {},
            });
            if (!admission.allowed) {
                const decision = admission.requireHitl ? 'require_hitl' : 'block';
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: pack.id,
                    decision,
                    reason: admission.reason || `agent-libOS blocked "${cleanTool}".`,
                    actorRole: authorRole,
                });
                return {
                    allowed: false,
                    decision,
                    stage: 'libos',
                    policy: admission.policy || 'agent_libos_block',
                    reason: ev.reason,
                    requiresEndorsement: Boolean(admission.requiresEndorsement),
                    requireHitl: Boolean(admission.requireHitl),
                    tampered: Boolean(admission.tampered),
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
            const handler = handlers.get(cleanTool);
            if (!handler) {
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: pack.id,
                    decision: 'allow',
                    reason: `Admitted "${cleanTool}" (no local handler registered).`,
                    actorRole: authorRole,
                });
                return {
                    allowed: true,
                    decision: 'allow',
                    stage: 'done',
                    policy: 'kernel_admitted',
                    reason: ev.reason,
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
            try {
                const output = (await handler(req.args || {}, {
                    pack,
                    store: getOrCreateStore(pack.id),
                    runId,
                    authorRole,
                }));
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: pack.id,
                    decision: 'allow',
                    reason: `Executed "${cleanTool}" in pack "${pack.id}".`,
                    actorRole: authorRole,
                });
                return {
                    allowed: true,
                    decision: 'allow',
                    stage: 'done',
                    policy: 'kernel_admitted',
                    reason: ev.reason,
                    output,
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
            catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                const ev = appendEvidence({
                    runId,
                    opType: 'tool_dispatch',
                    toolName: cleanTool,
                    packId: pack.id,
                    decision: 'block',
                    reason: `Handler error for "${cleanTool}": ${message}`,
                    actorRole: authorRole,
                });
                return {
                    allowed: false,
                    decision: 'block',
                    stage: 'handler',
                    policy: 'kernel_handler_error',
                    reason: ev.reason,
                    evidenceHash: ev.evidenceHash,
                    evidenceSeq: ev.seq,
                };
            }
        },
        verifyEvidence() {
            const check = verifyEvidenceChainSync(evidenceLog);
            return {
                ok: check.ok,
                valid: check.valid,
                entryCount: check.entryCount,
                headEvidenceHash: check.headEvidenceHash,
                brokenAtSeq: check.brokenAtSeq,
                reason: check.reason,
            };
        },
        getEvidenceLog() {
            return evidenceLog.map(entry => ({ ...entry }));
        },
        computeCompressionBudgets,
        routeRun(req = {}) {
            const targetId = req.packId || activePackId;
            if (!targetId) {
                throw new Error('No pack specified and no active pack is set on the kernel.');
            }
            const pack = requirePack(targetId);
            const primaryModel = pack.routing.primaryModel || DEFAULT_PRIMARY_TEXT_MODEL;
            const fallbackModels = pack.routing.fallbackModels || [...DEFAULT_FALLBACK_TEXT_MODELS];
            const modelSequence = buildTextModelAttemptSequence({
                keys: req.keys || [],
                workerOffset: req.workerOffset || 0,
                preferredKeyIndex: req.preferredKeyIndex || 0,
                primaryModel,
                fallbackModels,
                skippedModels: req.skippedModels,
                cooldownPairs: req.cooldownPairs,
                disabledKeys: req.disabledKeys,
            });
            const compressionBudgets = computeCompressionBudgets(pack.id, {
                totalMaxTokens: req.totalMaxTokens,
                totalMaxBytes: req.totalMaxBytes,
                trustedPolicyTokens: req.trustedPolicyTokens,
                trustedPolicyBytes: req.trustedPolicyBytes,
            });
            return {
                packId: pack.id,
                profile: pack.profile,
                uiEntry: pack.uiEntry,
                memoryNamespace: pack.memory.namespace,
                primaryModel,
                fallbackModels,
                thinkingLevel: pack.routing.thinkingLevel || 'medium',
                modelSequence,
                compressionBudgets,
                allowedTools: [...pack.tools.allowedTools],
                deniedTools: [...pack.tools.deniedTools],
                allowedCommands: listCommandsForPack(pack.id).map(c => c.name),
            };
        },
    };
    return kernel;
}
//# sourceMappingURL=kernel.js.map