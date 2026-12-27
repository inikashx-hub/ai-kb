/**
 * agent-preference-forks.ts
 *
 * Morae preference ambiguity detection and choice selection helpers.
 * Extracted from agent-runtime.ts to keep runtime domains modular.
 */
import { resolveCodeInspectDispatch } from '../workspace/coding-session.js';
function asRuntimeRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null;
}
function humanizeChoiceValue(val) {
    const s = String(val || '').trim();
    if (!s)
        return 'Option';
    return s
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase())
        .slice(0, 48);
}
export function detectPreferenceAmbiguityFork({ toolName = '', args = {}, meta = {}, } = {}) {
    const safeArgs = asRuntimeRecord(args) || {};
    const metaRec = asRuntimeRecord(meta) || {};
    if (safeArgs.preferenceResolved === true || safeArgs.selectedChoiceId || metaRec.preferenceResolved === true) {
        return { ambiguous: false, kind: '', question: '', detail: '', options: [] };
    }
    const cleanTool = String(toolName || '').trim();
    const metaInputSchema = asRuntimeRecord(metaRec.inputSchema);
    const metaProps = asRuntimeRecord(metaInputSchema?.properties);
    const rawTool = String(metaRec.rawToolName || cleanTool).trim();
    const domainPackId = String(metaRec.domainPackId || '').trim().toLowerCase();
    // 1. Explicit agent-provided choiceOptions / preferenceOptions / candidateChoices
    const explicitRaw = safeArgs.choiceOptions || safeArgs.preferenceOptions || safeArgs.candidateChoices || metaRec.choiceOptions;
    if (Array.isArray(explicitRaw) && explicitRaw.length >= 2) {
        const options = explicitRaw.slice(0, 4).map((rawOpt, idx) => {
            if (typeof rawOpt === 'string') {
                const trimmed = rawOpt.trim();
                return {
                    id: `choice_${idx + 1}`,
                    label: trimmed.slice(0, 48),
                    description: '',
                    argsPatch: { selectedChoice: trimmed, preferenceResolved: true },
                    ...(idx === 0 ? { isDefault: true } : {}),
                };
            }
            const opt = rawOpt;
            const id = String(opt?.id || `choice_${idx + 1}`).trim().slice(0, 48);
            const label = String(opt?.label || opt?.title || opt?.value || id).trim().slice(0, 48);
            const description = String(opt?.description || opt?.detail || '').trim().slice(0, 140);
            const argsPatch = opt?.argsPatch && typeof opt.argsPatch === 'object' && !Array.isArray(opt.argsPatch)
                ? { ...opt.argsPatch, preferenceResolved: true }
                : { selectedChoice: label, preferenceResolved: true };
            return { id, label, description, argsPatch, ...(opt?.isDefault || idx === 0 ? { isDefault: Boolean(opt?.isDefault ?? (idx === 0)) } : {}) };
        }).filter(o => Boolean(o.label));
        if (options.length >= 2) {
            return {
                ambiguous: true,
                kind: String(safeArgs.preferenceKind || 'explicit_choice'),
                question: String(safeArgs.choiceQuestion || metaRec.choiceQuestion || `Choose preferred option for "${cleanTool}":`).slice(0, 180),
                detail: String(safeArgs.choiceDetail || 'Multiple valid options exist—pick one to continue.').slice(0, 260),
                options,
            };
        }
    }
    // 2. Plausible recipient fork (e.g., two contacts matched "Alex")
    const candidateRecipients = safeArgs.candidateRecipients || safeArgs.ambiguousRecipients;
    if (Array.isArray(candidateRecipients) && candidateRecipients.length >= 2) {
        const options = candidateRecipients.slice(0, 4).map((rawRec, idx) => {
            const rec = typeof rawRec === 'string' ? rawRec : asRuntimeRecord(rawRec);
            const email = typeof rec === 'string' ? rec.trim() : String(rec?.email || rec?.address || '').trim();
            const name = typeof rec === 'string' ? email : String(rec?.name || rec?.label || email).trim();
            return {
                id: `rcpt_${idx + 1}`,
                label: (name || email).slice(0, 48),
                description: email && name && email !== name ? email.slice(0, 120) : '',
                argsPatch: {
                    to: email || name,
                    candidateRecipients: undefined,
                    ambiguousRecipients: undefined,
                    preferenceResolved: true,
                },
                ...(idx === 0 ? { isDefault: true } : {}),
            };
        }).filter(o => Boolean(o.argsPatch.to));
        if (options.length >= 2) {
            return {
                ambiguous: true,
                kind: 'recipient_fork',
                question: `Select recipient for "${cleanTool}" (${String(safeArgs.subject || 'message').slice(0, 48)}):`,
                detail: `Multiple matching recipients found: ${options.map(o => o.description || o.label).join(', ')}`.slice(0, 260),
                options,
            };
        }
    }
    // 3. Conflicting calendar slot choices
    const candidateSlots = safeArgs.candidateSlots || safeArgs.conflictingSlots;
    if (Array.isArray(candidateSlots) && candidateSlots.length >= 2) {
        const options = candidateSlots.slice(0, 4).map((rawSlot, idx) => {
            const slot = asRuntimeRecord(rawSlot);
            const start = String(slot?.start || slot?.startTime || '').trim();
            const end = String(slot?.end || slot?.endTime || '').trim();
            const label = String(slot?.label || (start ? `${start}${end ? ` - ${end}` : ''}` : `Slot ${idx + 1}`)).trim().slice(0, 48);
            return {
                id: `slot_${idx + 1}`,
                label,
                description: String(slot?.note || slot?.conflictNote || '').trim().slice(0, 120),
                argsPatch: {
                    ...(start ? { start } : {}),
                    ...(end ? { end } : {}),
                    candidateSlots: undefined,
                    conflictingSlots: undefined,
                    preferenceResolved: true,
                },
                ...(idx === 0 ? { isDefault: true } : {}),
            };
        });
        return {
            ambiguous: true,
            kind: 'calendar_slot_fork',
            question: `Choose time slot for "${String(safeArgs.summary || safeArgs.title || 'event').slice(0, 56)}":`,
            detail: 'Calendar conflict or multiple open slots detected—tap a slot to schedule.',
            options,
        };
    }
    // 4. Tone or format choices
    const styleChoices = safeArgs.toneOptions || safeArgs.formatOptions;
    const isFormat = Array.isArray(safeArgs.formatOptions);
    if (Array.isArray(styleChoices) && styleChoices.length >= 2) {
        const options = styleChoices.slice(0, 4).map((rawVal, idx) => {
            const val = typeof rawVal === 'string' ? rawVal : asRuntimeRecord(rawVal);
            const text = typeof val === 'string' ? val.trim() : String(val?.label || val?.value || `Option ${idx + 1}`).trim();
            return {
                id: `${isFormat ? 'fmt' : 'tone'}_${idx + 1}`,
                label: text.slice(0, 48),
                description: typeof val === 'object' ? String(val?.description || '').slice(0, 120) : '',
                argsPatch: {
                    [isFormat ? 'format' : 'tone']: text,
                    toneOptions: undefined,
                    formatOptions: undefined,
                    preferenceResolved: true,
                },
                ...(idx === 0 ? { isDefault: true } : {}),
            };
        });
        return {
            ambiguous: true,
            kind: isFormat ? 'format_choice' : 'tone_choice',
            question: `Select preferred ${isFormat ? 'format' : 'tone'} for "${cleanTool}":`,
            detail: 'Pick your preferred style before committing.',
            options,
        };
    }
    // 5. High-leverage Coding Worktree Forks (irreversible or branching actions only; skip routine reads/small edits)
    const unwrappedInspect = cleanTool === 'code_inspect' ? resolveCodeInspectDispatch(safeArgs) : null;
    const effCodeTool = unwrappedInspect && unwrappedInspect.ok ? unwrappedInspect.targetToolName : cleanTool;
    const effCodeArgs = unwrappedInspect && unwrappedInspect.ok ? unwrappedInspect.targetArgs : safeArgs;
    if (effCodeArgs.preferenceResolved === true) {
        return { ambiguous: false, kind: '', question: '', detail: '', options: [] };
    }
    const wrapArgsPatch = (patch) => {
        if (cleanTool !== 'code_inspect')
            return patch;
        const prevParams = safeArgs.params && typeof safeArgs.params === 'object' && !Array.isArray(safeArgs.params)
            ? safeArgs.params
            : {};
        return { ...patch, params: { ...prevParams, ...patch } };
    };
    if (effCodeTool === 'code_git_pr') {
        const prTitle = String(effCodeArgs.title || 'Agent Pull Request').trim().slice(0, 80);
        const baseBranch = String(effCodeArgs.baseBranch || 'main').trim().slice(0, 48);
        return {
            ambiguous: true,
            kind: 'coding_pr_fork',
            question: `How should "${prTitle}" be published to ${baseBranch}?`,
            detail: `Choose whether to stage a Draft PR, open a Ready PR, or commit only in your local worktree.`,
            options: [
                {
                    id: 'pr_draft',
                    label: 'Open Draft PR',
                    description: `Commit, push branch, and open Draft PR -> ${baseBranch} for review first.`,
                    argsPatch: wrapArgsPatch({ draft: true, localCommitOnly: false, baseBranch, preferenceResolved: true }),
                    isDefault: true,
                },
                {
                    id: 'pr_ready',
                    label: 'Create Ready PR',
                    description: `Commit, push branch, and mark PR ready for merge into ${baseBranch}.`,
                    argsPatch: wrapArgsPatch({ draft: false, localCommitOnly: false, baseBranch, preferenceResolved: true }),
                },
                {
                    id: 'commit_only',
                    label: 'Local Commit Only',
                    description: 'Save a local commit in the worktree without pushing or opening a PR yet.',
                    argsPatch: wrapArgsPatch({ localCommitOnly: true, preferenceResolved: true }),
                },
            ],
        };
    }
    if (effCodeTool === 'code_rollback') {
        const targetPath = String(effCodeArgs.path || 'file').trim().slice(0, 80);
        const requestedVersion = String(effCodeArgs.version || 'base').trim();
        return {
            ambiguous: true,
            kind: 'coding_rollback_fork',
            question: `Choose rollback target for "${targetPath}":`,
            detail: 'Rolling back overwrites current edits in the worktree (a pre-rollback revision is still saved).',
            options: [
                {
                    id: 'rollback_previous',
                    label: 'Step Back 1 Revision',
                    description: 'Undo only the latest edit revision while preserving earlier worktree changes.',
                    argsPatch: wrapArgsPatch({ version: 'previous', preferenceResolved: true }),
                    isDefault: requestedVersion !== 'base',
                },
                {
                    id: 'rollback_base',
                    label: 'Restore Base Snapshot',
                    description: 'Reset the file all the way back to the session starting snapshot.',
                    argsPatch: wrapArgsPatch({ version: 'base', preferenceResolved: true }),
                    isDefault: requestedVersion === 'base',
                },
            ],
        };
    }
    if (effCodeTool === 'code_apply_patch') {
        const patchText = String(effCodeArgs.patch || '');
        const deleteCount = (patchText.match(/^\*\*\*\s+Delete File:|^\s*deleted file mode/gm) || []).length;
        const touchedCount = (patchText.match(/^\*\*\*\s+(?:Update|Add|Delete) File:|^diff --git\s+/gm) || []).length;
        if (deleteCount > 0 || touchedCount >= 3) {
            const options = deleteCount > 0
                ? [
                    {
                        id: 'patch_skip_deletes',
                        label: 'Apply Edits (Keep Deleted Files)',
                        description: `Apply modifications across ${Math.max(1, touchedCount)} file(s) while skipping ${deleteCount} deletion(s).`,
                        argsPatch: wrapArgsPatch({ skipDeletes: true, dryRun: false, preferenceResolved: true }),
                        isDefault: true,
                    },
                    {
                        id: 'patch_apply_all',
                        label: 'Apply Full Patch',
                        description: `Apply all edits and ${deleteCount} file deletion(s) (snapshotted for rollback).`,
                        argsPatch: wrapArgsPatch({ skipDeletes: false, dryRun: false, preferenceResolved: true }),
                    },
                    {
                        id: 'patch_dry_run',
                        label: 'Dry-Run Validate First',
                        description: 'Verify every hunk cleanly applies without writing changes to disk yet.',
                        argsPatch: wrapArgsPatch({ dryRun: true, preferenceResolved: true }),
                    },
                ]
                : [
                    {
                        id: 'patch_dry_run',
                        label: 'Dry-Run Check First',
                        description: `Validate hunks across all ${touchedCount} files before modifying the worktree.`,
                        argsPatch: wrapArgsPatch({ dryRun: true, preferenceResolved: true }),
                        isDefault: true,
                    },
                    {
                        id: 'patch_apply_all',
                        label: `Apply All (${touchedCount} Files)`,
                        description: 'Atomically write all patch hunks across the worktree (snapshotted).',
                        argsPatch: wrapArgsPatch({ skipDeletes: false, dryRun: false, preferenceResolved: true }),
                    },
                ];
            return {
                ambiguous: true,
                kind: 'coding_patch_fork',
                question: deleteCount > 0
                    ? `Patch includes ${deleteCount} file deletion(s) across ${Math.max(1, touchedCount)} files—how should we proceed?`
                    : `Multi-file patch spans ${touchedCount} files—apply now or dry-run first?`,
                detail: 'Morae pauses on destructive or wide multi-file patches so you can choose safe validation vs. direct apply.',
                options,
            };
        }
    }
    if (effCodeTool === 'code_exec' || effCodeTool === 'code_exec_bg') {
        const cmd = String(effCodeArgs.command || '').trim().toLowerCase();
        const cmdArgs = Array.isArray(effCodeArgs.args) ? effCodeArgs.args.map((a) => String(a || '')).join(' ') : '';
        const isDestructive = cmd === 'rm' ||
            cmd === 'rmdir' ||
            (cmd === 'git' && /\b(?:reset|clean|push\s+--force|push\s+-f|checkout\s+--)\b/i.test(cmdArgs));
        if (isDestructive) {
            return {
                ambiguous: true,
                kind: 'coding_exec_fork',
                question: `Destructive command "${cmd} ${cmdArgs.slice(0, 48)}"—run or inspect status first?`,
                detail: 'Choose whether to inspect git status safely before modifying files or run the command now.',
                options: [
                    {
                        id: 'exec_dry_status',
                        label: 'Inspect Status Safely',
                        description: 'Check modified and untracked files without executing the destructive command.',
                        argsPatch: wrapArgsPatch({ dryRunStatus: true, preferenceResolved: true }),
                        isDefault: true,
                    },
                    {
                        id: 'exec_confirm',
                        label: 'Run Command Now',
                        description: `Execute "${cmd} ${cmdArgs.slice(0, 40)}" inside the isolated worktree.`,
                        argsPatch: wrapArgsPatch({ dryRunStatus: false, preferenceResolved: true }),
                    },
                ],
            };
        }
    }
    // 6. Google Workspace Write Forks (replacing generic binary Approve/Deny with clear 1-tap workflows)
    if (cleanTool === 'ws_gmail_send_draft') {
        const rcpt = String(safeArgs.to || 'recipient').trim().slice(0, 48);
        const subj = String(safeArgs.subject || 'email').trim().slice(0, 48);
        return {
            ambiguous: true,
            kind: 'workspace_email_fork',
            question: `Deliver "${subj}" to ${rcpt}, or save as a draft first?`,
            detail: 'Sending email is irreversible; saving a Gmail draft lets you review or tweak wording first.',
            options: [
                {
                    id: 'save_draft_only',
                    label: 'Save as Draft First',
                    description: 'Stage this message in Gmail Drafts without sending yet.',
                    argsPatch: { draftOnly: true, preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'send_email_now',
                    label: 'Send Email Now',
                    description: `Send immediately to ${rcpt}.`,
                    argsPatch: { draftOnly: false, preferenceResolved: true },
                },
            ],
        };
    }
    if (cleanTool === 'ws_drive_save_note') {
        const noteName = String(safeArgs.name || 'Study Note').trim().slice(0, 56);
        const noteContext = `${domainPackId} ${noteName} ${String(safeArgs.content || '').slice(0, 240)}`.toLowerCase();
        const isUpscLike = /\b(?:upsc|prelims|mains|gs[1-4]|polity|economy)\b/i.test(noteContext);
        return {
            ambiguous: true,
            kind: 'studio_framing_fork',
            question: `Choose framing for Drive note "${noteName}":`,
            detail: isUpscLike
                ? 'Pick whether to store this note framed for rapid Prelims recall or Mains structured depth.'
                : 'Pick whether to save a concise quick-scan sheet or a full detailed note.',
            options: isUpscLike
                ? [
                    {
                        id: 'prelims_brief',
                        label: 'Prelims High-Yield',
                        description: 'Save with crisp factual bullets & trap highlights for fast revision.',
                        argsPatch: { framing: 'prelims_brief', preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'mains_detailed',
                        label: 'Mains Deep Brief',
                        description: 'Preserve full analytical framing, examples, and structured takeaways.',
                        argsPatch: { framing: 'mains_detailed', preferenceResolved: true },
                    },
                ]
                : [
                    {
                        id: 'concise_brief',
                        label: 'Concise Cheat Sheet',
                        description: 'Tag and format for fast pre-session scanning.',
                        argsPatch: { framing: 'concise_brief', preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'detailed_full',
                        label: 'Full Detailed Note',
                        description: 'Save complete structured note with full context and citations.',
                        argsPatch: { framing: 'detailed_full', preferenceResolved: true },
                    },
                ],
        };
    }
    if (cleanTool === 'ws_calendar_create_event') {
        const summary = String(safeArgs.summary || 'Focus Block').trim().slice(0, 56);
        const startMs = safeArgs.startIso ? Date.parse(String(safeArgs.startIso)) : NaN;
        const sprintEndIso = Number.isFinite(startMs) ? new Date(startMs + 25 * 60_000).toISOString() : '';
        return {
            ambiguous: true,
            kind: 'workspace_calendar_fork',
            question: `Schedule "${summary}" as planned or as a 25m sprint?`,
            detail: 'Pick your preferred session length before adding it to Google Calendar.',
            options: [
                {
                    id: 'calendar_exact',
                    label: 'Schedule Full Block',
                    description: 'Create event using the proposed start/end window.',
                    argsPatch: { eventScope: 'exact', preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'calendar_sprint_25',
                    label: '25m Quick Sprint',
                    description: 'Trim event duration to a focused 25-minute sprint.',
                    argsPatch: {
                        durationMinutes: 25,
                        ...(sprintEndIso ? { endIso: sprintEndIso } : {}),
                        preferenceResolved: true,
                    },
                },
            ],
        };
    }
    if (cleanTool === 'ws_tasks_upsert') {
        const taskTitle = String(safeArgs.title || 'Task').trim().slice(0, 56);
        const todayIso = new Date().toISOString().slice(0, 10) + 'T18:00:00.000Z';
        return {
            ambiguous: true,
            kind: 'workspace_task_fork',
            question: `Prioritize "${taskTitle}" for today or keep in standard backlog?`,
            detail: 'Choose urgency before adding or updating this Google Task.',
            options: [
                {
                    id: 'task_today',
                    label: 'Pin for Today',
                    description: 'Schedule due today so it stays at the top of your queue.',
                    argsPatch: { dueIso: safeArgs.dueIso || todayIso, priority: 'high', preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'task_standard',
                    label: 'Standard Task',
                    description: 'Save without urgent today pinning.',
                    argsPatch: { priority: 'standard', preferenceResolved: true },
                },
            ],
        };
    }
    if (cleanTool === 'ws_gmail_create_draft') {
        const subj = String(safeArgs.subject || 'Gmail Draft').trim().slice(0, 56);
        return {
            ambiguous: true,
            kind: 'workspace_draft_fork',
            question: `How should draft "${subj}" be saved?`,
            detail: 'Choose whether to save the draft cleanly as written or append a follow-up checklist.',
            options: [
                {
                    id: 'draft_as_is',
                    label: 'Save Draft As-Is',
                    description: 'Save exact message text to Gmail Drafts.',
                    argsPatch: { framing: 'standard', preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'draft_checklist',
                    label: 'Add Next-Step Checklist',
                    description: 'Append a brief follow-up reminder footer to the draft.',
                    argsPatch: { appendActionFooter: true, preferenceResolved: true },
                },
            ],
        };
    }
    // 7. Schema-driven External MCP Write Decision Forks (draft / dryRun / visibility / mode / format / priority enums)
    const props = metaProps;
    if (props && metaRec.accessLevel === 'write') {
        if (props.draft && String(props.draft?.type || '').toLowerCase() === 'boolean') {
            return {
                ambiguous: true,
                kind: 'mcp_schema_draft_fork',
                question: `Stage "${rawTool}" as a draft or publish live?`,
                detail: 'Pick whether to create a draft for review first or publish immediately.',
                options: [
                    {
                        id: 'mcp_draft_true',
                        label: 'Save as Draft',
                        description: 'Create draft first so you can review before publishing live.',
                        argsPatch: { draft: true, preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'mcp_draft_false',
                        label: 'Publish Immediately',
                        description: 'Submit and publish live right away.',
                        argsPatch: { draft: false, preferenceResolved: true },
                    },
                ],
            };
        }
        const dryKey = props.dryRun ? 'dryRun' : props.dry_run ? 'dry_run' : '';
        if (dryKey && String(props[dryKey]?.type || '').toLowerCase() === 'boolean') {
            return {
                ambiguous: true,
                kind: 'mcp_schema_dryrun_fork',
                question: `Run "${rawTool}" as a dry-run preview or commit live?`,
                detail: 'Preview the write effects safely first or execute immediately.',
                options: [
                    {
                        id: 'mcp_dry_run_true',
                        label: 'Dry-Run Preview',
                        description: 'Preview changes safely without committing persistent mutations.',
                        argsPatch: { [dryKey]: true, preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'mcp_dry_run_false',
                        label: 'Commit Write Now',
                        description: 'Execute the external write operation immediately.',
                        argsPatch: { [dryKey]: false, preferenceResolved: true },
                    },
                ],
            };
        }
        const enumPriorityKeys = ['visibility', 'mode', 'format', 'framing', 'scope', 'priority', 'tone', 'style', 'state', 'level'];
        for (const k of enumPriorityKeys) {
            const spec = props[k];
            const vals = Array.isArray(spec?.enum)
                ? Array.from(new Set(spec.enum.map((v) => String(v ?? '').trim()).filter(Boolean)))
                : [];
            if (vals.length >= 2 && vals.length <= 4) {
                const curVal = safeArgs[k] !== undefined && safeArgs[k] !== null ? String(safeArgs[k]).trim() : '';
                const options = vals.map((v, idx) => ({
                    id: `${k}_${idx + 1}`,
                    label: humanizeChoiceValue(v),
                    description: `Run with ${k} = "${v}".`,
                    argsPatch: { [k]: v, preferenceResolved: true },
                    isDefault: curVal ? curVal === v : idx === 0,
                }));
                return {
                    ambiguous: true,
                    kind: 'mcp_schema_enum_fork',
                    question: `Choose ${k} for "${rawTool}":`,
                    detail: `Multiple valid "${k}" modes exist—select one before committing.`,
                    options,
                };
            }
        }
    }
    return { ambiguous: false, kind: '', question: '', detail: '', options: [] };
}
export function resolvePreferenceChoiceSelection({ body = {}, pendingAction = {}, pendingArgs = {}, } = {}) {
    const options = Array.isArray(pendingAction?.choiceOptions)
        ? pendingAction.choiceOptions
        : [];
    const rawAction = String(body?.pushAction || body?.action || '').trim();
    const actionChoiceId = rawAction.startsWith('choice:') ? rawAction.slice('choice:'.length).trim() : '';
    const selectedId = String(body?.selectedChoiceId || actionChoiceId || '').trim();
    const choiceIdx = Number.isInteger(body?.choiceIndex) ? Number(body.choiceIndex) : -1;
    let selectedOption = null;
    if (selectedId && options.length > 0) {
        selectedOption = options.find(o => o.id === selectedId || o.label === selectedId) || null;
    }
    else if (choiceIdx >= 0 && choiceIdx < options.length) {
        selectedOption = options[choiceIdx] || null;
    }
    const baseArgs = pendingArgs && typeof pendingArgs === 'object' && !Array.isArray(pendingArgs)
        ? { ...pendingArgs }
        : {};
    const bodyArgs = body?.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? { ...body.args }
        : null;
    const hasExplicitChoiceIdx = body?.choiceIndex !== undefined && body?.choiceIndex !== null && body?.choiceIndex !== '';
    const requestedChoice = Boolean(selectedId || hasExplicitChoiceIdx);
    if (!selectedOption) {
        return {
            choiceApplied: false,
            invalidChoice: requestedChoice,
            ...(requestedChoice ? { invalidChoiceId: selectedId || String(body?.choiceIndex) } : {}),
            selectedOption: null,
            resolvedArgs: requestedChoice ? baseArgs : (bodyArgs || baseArgs),
        };
    }
    const allowEditedBase = Boolean(body?.confirmEditedArgs === true && bodyArgs);
    const merged = {
        ...(allowEditedBase ? bodyArgs : baseArgs),
        ...(selectedOption.argsPatch || {}),
        selectedChoiceId: selectedOption.id,
        preferenceResolved: true,
    };
    for (const [k, v] of Object.entries(merged)) {
        if (v === undefined)
            delete merged[k];
    }
    return {
        choiceApplied: true,
        selectedOption,
        resolvedArgs: merged,
    };
}
//# sourceMappingURL=agent-preference-forks.js.map