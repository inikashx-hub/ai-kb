/**
 * lib/coding-stratum-memory.mjs
 *
 * Extracted Edit Plan, Stratum L0/L1/L2 memory, MemCoder commit distillation,
 * subtask episode logging, and ACE playbook subsystem for server-coding.mjs.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  appendStratumL2LedgerEntry,
  appendSubtaskEpisode,
  applyAcePlaybookDeltas,
  buildMemCoderL1NoteCandidates,
  computeGitCoChangeEdges,
  createEmptyAcePlaybook,
  createSubtaskEpisode,
  distillCommitEntriesToMemory,
  evaluateExpectedWorktreeEpoch,
  evaluateStratumL1ProvenanceGate,
  markStaleL1Notes,
  normalizeAcePlaybook,
  normalizeEditPlan,
  parseGitCommitLogForDistillation,
  recordStratumL1Hits,
  selectRelevantPlaybookBullets,
  selectRelevantStratumContext,
  summarizeSymbolGraphForStratum,
  upsertStratumL1Note,
} from '../web/lib/coding-session-core.mjs';
import { buildCodeGraph } from '../code/repo-graph.mjs';

export function createCodingStratumMemoryManager({
  requireSession,
  persistCodingState,
  emitSessionEvent,
  sandboxRuntime,
  ablationConfig,
  resolveStratumTargetDir,
  loadStratumStore,
  persistStratumStore,
  getGitHeadCommit,
  readGitLogCoChangeRaw,
  readGitLogDistillRaw,
  getGitChangedFilesBetween,
  sessionCodeGraphs,
  walkTrackableFiles,
}) {
  const resolveMemoryProvenanceInputs = ({
    workspaceId = 'default',
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'internal_memory',
  } = {}) => {
    const wsTaint = sandboxRuntime?.getWorkspaceTaintStatus?.(workspaceId) || null;
    const wsTainted = Boolean(wsTaint?.workspaceTainted);
    const wsReasons = Array.isArray(wsTaint?.reasons) ? wsTaint.reasons.map(String).filter(Boolean) : [];
    const extraReasons = Array.isArray(taintedReasons) ? taintedReasons.map(String).filter(Boolean) : [];
    const mergedTaintReasons = Array.from(new Set([...wsReasons, ...extraReasons]));
    const effectiveTainted = Boolean(tainted || wsTainted || mergedTaintReasons.length > 0);
    const effectiveRacState = racState && typeof racState === 'object'
      ? racState
      : wsTainted
        ? { poisoned: true, taintSignals: wsReasons.length > 0 ? wsReasons : ['workspace_tainted'] }
        : null;
    const effectiveSource = wsTainted && !String(source || '').startsWith('untrusted')
      ? 'untrusted_workspace'
      : String(source || 'internal_memory');
    return {
      tainted: effectiveTainted,
      taintedReasons: mergedTaintReasons,
      racState: effectiveRacState,
      source: effectiveSource,
    };
  };

  function recordSubtaskEpisode({
    workspaceId = 'default',
    sessionId = '',
    episode = {},
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'coding_subtask',
    verifiedBy = 'subtask_outcome',
  } = {}) {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const prov = resolveMemoryProvenanceInputs({
      workspaceId: tgt.workspaceId,
      racState,
      tainted,
      taintedReasons,
      source,
    });
    const gate = evaluateStratumL1ProvenanceGate({
      title: episode?.goal,
      content: `${episode?.lesson || ''}\n${episode?.evidence || ''}`,
      source: prov.source,
      verifiedBy,
      tainted: prov.tainted,
      taintedReasons: prov.taintedReasons,
      racState: prov.racState,
      sessionId: tgt.session?.sessionId || '',
      workspaceId: tgt.workspaceId,
    });
    if (!gate.allowed) {
      const rejection = {
        title: String(episode?.goal || episode?.subtaskType || '(subtask_episode)').trim().slice(0, 160),
        reason: gate.reason || 'Blocked by RAC provenance gate.',
        source: prov.source,
        at: new Date().toISOString(),
      };
      store.rejectedPromotions.push(rejection);
      if (store.rejectedPromotions.length > 100) store.rejectedPromotions = store.rejectedPromotions.slice(-100);
      store.updatedAt = rejection.at;
      persistStratumStore(store);
      return {
        ok: false,
        status: 403,
        blocked: true,
        gate,
        rejection,
        error: rejection.reason,
      };
    }
    const created = createSubtaskEpisode({
      ...episode,
      sessionId: tgt.session?.sessionId || episode?.sessionId || '',
      worktreeEpoch: episode?.worktreeEpoch ?? (tgt.session ? Math.max(0, Number(tgt.session.worktreeEpoch) || 0) : 0),
      commitHash: episode?.commitHash || getGitHeadCommit(activeDir) || store.l0.headCommit || '',
    });
    if (!created) {
      return { ok: false, status: 400, error: 'Episode rejected (empty or failed injection check).' };
    }
    const appended = appendSubtaskEpisode(store.subtaskEpisodes || [], created);
    store.subtaskEpisodes = appended.episodes;
    store.updatedAt = new Date().toISOString();
    persistStratumStore(store);
    return {
      ok: true,
      added: appended.added,
      deduplicated: appended.deduplicated,
      episode: created,
      totalEpisodes: store.subtaskEpisodes.length,
      repoKey: store.repoKey,
      gate,
    };
  }

  const declareEditPlan = ({
    workspaceId = 'default',
    sessionId = '',
    summary = '',
    targetFiles = [],
    invariants = [],
    verificationCommands = [],
    risks = [],
    expectedEpoch = undefined,
    racState = null,
    tainted = false,
    taintedReasons = [],
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    const norm = normalizeEditPlan(
      { summary, targetFiles, invariants, verificationCommands, risks },
      { worktreeEpoch: epChk.currentEpoch }
    );
    if (!norm.ok) return norm;
    s.editPlan = norm.plan;
    if (!Array.isArray(s.attemptedHypotheses)) s.attemptedHypotheses = [];
    s.attemptedHypotheses.push(`Plan: ${norm.plan.summary}`.slice(0, 200));
    if (s.attemptedHypotheses.length > 20) s.attemptedHypotheses = s.attemptedHypotheses.slice(-20);
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'plan_declared',
      sessionId: s.sessionId,
      worktreeEpoch: epChk.currentEpoch,
      summary: norm.plan.summary,
      targetFileCount: norm.plan.targetFiles.length,
      timestamp: s.updatedAt,
    });
    try {
      recordSubtaskEpisode({
        workspaceId,
        sessionId: s.sessionId,
        racState,
        tainted,
        taintedReasons,
        episode: {
          subtaskType: 'plan',
          goal: norm.plan.summary,
          targetFiles: norm.plan.targetFiles,
          outcome: 'success',
          lesson: norm.plan.invariants.length > 0
            ? `Plan invariants: ${norm.plan.invariants.slice(0, 3).join('; ')}`
            : `Planned edits for ${norm.plan.targetFiles.slice(0, 4).join(', ') || 'worktree'}.`,
          evidence: `epoch=${epChk.currentEpoch}`,
          worktreeEpoch: epChk.currentEpoch,
        },
      });
    } catch (err) {
      console.warn('[coding-stratum-memory] declareEditPlan episode record failed:', String(err?.message || err));
    }
    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: epChk.currentEpoch,
      plan: norm.plan,
    };
  };

  const getEditPlan = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const currentEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
    const plan = s.editPlan || null;
    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: currentEpoch,
      plan,
      isStale: Boolean(plan && Math.max(0, Number(plan.worktreeEpoch) || 0) !== currentEpoch),
    };
  };

  const refreshStratumMemory = ({
    workspaceId = 'default',
    sessionId = '',
    maxCommits = 60,
    buildSymbols = true,
    force = false,
    racState = null,
    tainted = false,
    taintedReasons = [],
  } = {}) => {
    if (!ablationConfig.stratum) {
      return { ok: true, skipped: true, reason: 'ablated:stratum', l0: null, l1Notes: [], l2Ledger: [] };
    }
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const headCommit = getGitHeadCommit(activeDir) || getGitHeadCommit(tgt.repoRoot);
    const nowIso = new Date().toISOString();
    const prov = resolveMemoryProvenanceInputs({
      workspaceId: tgt.workspaceId,
      racState,
      tainted,
      taintedReasons,
      source: 'memcoder_commit_history',
    });
    const distillGate = evaluateStratumL1ProvenanceGate({
      title: 'Stratum refresh commit distillation',
      content: 'git history distillation',
      source: prov.source,
      verifiedBy: 'memcoder_git_history',
      tainted: prov.tainted,
      taintedReasons: prov.taintedReasons,
      racState: prov.racState,
      sessionId: tgt.session?.sessionId || '',
      workspaceId: tgt.workspaceId,
    });

    const gitRoot = fs.existsSync(path.join(activeDir, '.git')) ? activeDir : tgt.repoRoot;
    const needLogScan = force || !store.l0.lastIndexedCommit || (headCommit && headCommit !== store.l0.lastIndexedCommit);
    let commitsParsed = 0;
    let commitsDistilled = 0;
    let commitsDistilledBlocked = false;
    if (needLogScan && gitRoot && fs.existsSync(path.join(gitRoot, '.git'))) {
      const logRaw = readGitLogCoChangeRaw(gitRoot, maxCommits);
      const parsed = computeGitCoChangeEdges(logRaw, force ? [] : store.l0.coChangeEdges, {
        stopAtCommit: force ? '' : store.l0.lastIndexedCommit,
      });
      store.l0.coChangeEdges = parsed.edges;
      commitsParsed = parsed.commitsParsed;
      store.l0.indexedCommits = force ? parsed.commitsParsed : store.l0.indexedCommits + parsed.commitsParsed;
      if (parsed.newestCommitHash) {
        store.l0.lastIndexedCommit = parsed.newestCommitHash;
      }
      if (!distillGate.allowed) {
        commitsDistilledBlocked = true;
      } else {
        try {
          const distillRaw = readGitLogDistillRaw(gitRoot, maxCommits);
          const parsedCommits = parseGitCommitLogForDistillation(distillRaw);
          const distilled = distillCommitEntriesToMemory(
            parsedCommits,
            force ? [] : (store.commitMemories || []),
            { headCommit: headCommit || parsed.newestCommitHash || '' }
          );
          store.commitMemories = distilled.memories;
          commitsDistilled = distilled.addedCount;
        } catch (err) {
          console.warn('[coding-stratum-memory] commit distillation failed:', String(err?.message || err));
        }
      }
    }
    if (headCommit) store.l0.headCommit = headCommit;

    if (buildSymbols && activeDir && fs.existsSync(activeDir)) {
      let graph = null;
      if (tgt.session) {
        const curEpoch = Math.max(0, Number(tgt.session.worktreeEpoch) || 0);
        const cached = sessionCodeGraphs.get(tgt.session.sessionId);
        if (cached && cached.epoch === curEpoch) {
          graph = cached.graph;
        }
      }
      if (!graph) {
        const paths = walkTrackableFiles(activeDir, activeDir, [], 0, {
          maxFiles: 2_000,
          maxDepth: 12,
          includeAllText: false,
        });
        const filesMap = new Map();
        for (const rel of paths) {
          try {
            const raw = fs.readFileSync(path.join(activeDir, rel), 'utf8');
            if (raw.includes('\0')) continue;
            filesMap.set(rel, raw);
          } catch (err) {
            console.warn(`[coding-stratum-memory] repo graph file read failed for ${rel}:`, String(err?.message || err));
          }
        }
        graph = buildCodeGraph(filesMap);
        if (tgt.session) {
          sessionCodeGraphs.set(tgt.session.sessionId, {
            graph,
            files: filesMap,
            epoch: Math.max(0, Number(tgt.session.worktreeEpoch) || 0),
          });
        }
      }
      store.l0.symbolSummary = summarizeSymbolGraphForStratum(graph);
    }
    store.l0.updatedAt = nowIso;

    const changedByCommit = {};
    if (headCommit && gitRoot && fs.existsSync(path.join(gitRoot, '.git'))) {
      const uniquePins = new Set(
        (store.l1Notes || [])
          .map(n => n.pinnedCommit)
          .filter(pin => pin && pin !== headCommit)
      );
      for (const pin of uniquePins) {
        changedByCommit[pin] = getGitChangedFilesBetween(gitRoot, pin, headCommit);
      }
    }
    const staleRes = markStaleL1Notes(store.l1Notes, changedByCommit, headCommit, nowIso);
    store.l1Notes = staleRes.notes;
    store.updatedAt = nowIso;
    persistStratumStore(store);

    return {
      ok: true,
      workspaceId: tgt.workspaceId,
      repoKey: store.repoKey,
      headCommit,
      commitsParsed,
      commitsDistilled,
      commitsDistilledBlocked,
      newlyStaleIds: staleRes.newlyStaleIds,
      staleCount: staleRes.staleCount,
      l0: store.l0,
      l1Notes: store.l1Notes,
      l2Ledger: store.l2Ledger,
      subtaskEpisodes: store.subtaskEpisodes || [],
      commitMemories: store.commitMemories || [],
      rejectedPromotions: store.rejectedPromotions,
      store,
    };
  };

  const getStratumMemory = ({
    workspaceId = 'default',
    sessionId = '',
    query = '',
    activeFiles = [],
    includeStale = false,
    includeEpisodic = true,
    includeCommitDistilled = true,
    includePlaybook = true,
    maxChars = 3200,
    recordHits = false,
  } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const relevant = selectRelevantStratumContext(store, {
      query,
      activeFiles,
      includeStale,
      includeEpisodic,
      includeCommitDistilled,
      includePlaybook,
      maxChars,
    });
    if (recordHits && relevant.l1Notes.length > 0) {
      const bumped = recordStratumL1Hits(store, relevant.l1Notes.map(n => n.id));
      if (bumped > 0) persistStratumStore(store);
    }
    return {
      ok: true,
      workspaceId: tgt.workspaceId,
      sessionId: tgt.session?.sessionId || '',
      repoKey: store.repoKey,
      l0: store.l0,
      l1Notes: store.l1Notes,
      l2Ledger: store.l2Ledger,
      subtaskEpisodes: store.subtaskEpisodes || [],
      commitMemories: store.commitMemories || [],
      acePlaybook: store.acePlaybook || createEmptyAcePlaybook(),
      rejectedPromotions: store.rejectedPromotions,
      staleCount: relevant.staleL1Count,
      relevant,
      promptContext: relevant.promptContext,
    };
  };

  const recordStratumL1Note = ({
    workspaceId = 'default',
    sessionId = '',
    note = {},
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'manual_verified',
    verifiedBy = 'user_verified',
  } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const headCommit = note?.pinnedCommit || getGitHeadCommit(activeDir) || store.l0.headCommit || '';
    const prov = resolveMemoryProvenanceInputs({
      workspaceId: tgt.workspaceId,
      racState,
      tainted,
      taintedReasons,
      source,
    });
    const gate = evaluateStratumL1ProvenanceGate({
      title: note?.title,
      content: note?.content,
      command: note?.command,
      source: prov.source,
      verifiedBy,
      tainted: prov.tainted,
      taintedReasons: prov.taintedReasons,
      racState: prov.racState,
      sessionId: tgt.session?.sessionId || '',
      workspaceId: tgt.workspaceId,
    });
    const res = upsertStratumL1Note(
      store,
      {
        ...note,
        pinnedCommit: headCommit,
        verifiedBy,
        source: prov.source,
      },
      gate
    );
    persistStratumStore(store);
    if (!res.ok) {
      return {
        ok: false,
        status: 403,
        blocked: true,
        action: res.action,
        gate,
        rejection: res.rejection,
        error: res.rejection?.reason || 'Blocked by RAC provenance gate.',
      };
    }
    return {
      ok: true,
      action: res.action,
      gate,
      note: res.note,
      repoKey: store.repoKey,
    };
  };

  const deleteStratumL1Note = ({ workspaceId = 'default', sessionId = '', noteId = '' } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const cleanId = String(noteId || '').trim();
    if (!cleanId) return { ok: false, status: 400, error: 'noteId is required.' };
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const prev = store.l1Notes.length;
    store.l1Notes = store.l1Notes.filter(n => n.id !== cleanId);
    if (store.l1Notes.length === prev) {
      return { ok: false, status: 404, error: `Stratum L1 note "${cleanId}" not found.` };
    }
    store.updatedAt = new Date().toISOString();
    persistStratumStore(store);
    return { ok: true, deletedId: cleanId, remaining: store.l1Notes.length };
  };

  const recordStratumL2Entry = ({ workspaceId = 'default', sessionId = '', entry = {} } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const saved = appendStratumL2LedgerEntry(store, {
      sessionId: tgt.session?.sessionId || entry?.sessionId || '',
      branch: tgt.session?.branch || entry?.branch || 'main',
      title: entry?.title || tgt.session?.title || 'Autonomous Run',
      commitHash: entry?.commitHash || getGitHeadCommit(activeDir) || store.l0.headCommit || '',
      ...entry,
    });
    persistStratumStore(store);
    return { ok: true, entry: saved, repoKey: store.repoKey };
  };

  const distillCommitsToMemory = ({
    workspaceId = 'default',
    sessionId = '',
    maxCommits = 60,
    promoteToL1 = false,
    minConfidence = 0.8,
    force = false,
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'memcoder_commit_history',
  } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const prov = resolveMemoryProvenanceInputs({
      workspaceId: tgt.workspaceId,
      racState,
      tainted,
      taintedReasons,
      source,
    });
    const sessionGate = evaluateStratumL1ProvenanceGate({
      title: 'MemCoder commit distillation',
      content: 'git history distillation',
      source: prov.source,
      verifiedBy: 'memcoder_git_history',
      tainted: prov.tainted,
      taintedReasons: prov.taintedReasons,
      racState: prov.racState,
      sessionId: tgt.session?.sessionId || '',
      workspaceId: tgt.workspaceId,
    });
    if (!sessionGate.allowed) {
      const rejection = {
        title: 'MemCoder commit distillation',
        reason: sessionGate.reason || 'Blocked by RAC provenance gate.',
        source: prov.source,
        at: new Date().toISOString(),
      };
      store.rejectedPromotions.push(rejection);
      if (store.rejectedPromotions.length > 100) store.rejectedPromotions = store.rejectedPromotions.slice(-100);
      store.updatedAt = rejection.at;
      persistStratumStore(store);
      return {
        ok: false,
        status: 403,
        blocked: true,
        gate: sessionGate,
        rejection,
        error: rejection.reason,
      };
    }

    const gitRoot = fs.existsSync(path.join(activeDir, '.git')) ? activeDir : tgt.repoRoot;
    const headCommit = getGitHeadCommit(activeDir) || getGitHeadCommit(tgt.repoRoot) || store.l0.headCommit || '';
    const logRaw = readGitLogDistillRaw(gitRoot, maxCommits);
    const parsedCommits = parseGitCommitLogForDistillation(logRaw);
    const distilled = distillCommitEntriesToMemory(
      parsedCommits,
      force ? [] : (store.commitMemories || []),
      { headCommit }
    );
    store.commitMemories = distilled.memories;
    if (headCommit) store.l0.headCommit = headCommit;

    const promotedNoteIds = [];
    const blockedNoteTitles = [];
    if (promoteToL1 && distilled.memories.length > 0) {
      const candidates = buildMemCoderL1NoteCandidates(distilled.memories, { minConfidence, maxNotes: 8 });
      for (const cand of candidates) {
        const gate = evaluateStratumL1ProvenanceGate({
          title: cand.title,
          content: cand.content,
          source: prov.source === 'untrusted_workspace' ? prov.source : cand.source,
          verifiedBy: cand.verifiedBy,
          tainted: prov.tainted,
          taintedReasons: prov.taintedReasons,
          racState: prov.racState,
          sessionId: tgt.session?.sessionId || '',
          workspaceId: tgt.workspaceId,
        });
        const up = upsertStratumL1Note(store, cand, gate);
        if (up.ok && up.note?.id) promotedNoteIds.push(up.note.id);
        else if (!up.ok) blockedNoteTitles.push(cand.title);
      }
    }

    store.updatedAt = new Date().toISOString();
    persistStratumStore(store);
    return {
      ok: true,
      workspaceId: tgt.workspaceId,
      repoKey: store.repoKey,
      headCommit,
      commitsScanned: parsedCommits.length,
      addedCount: distilled.addedCount,
      skippedNoise: distilled.skippedNoise,
      blockedInjection: distilled.blockedInjection,
      totalMemories: store.commitMemories.length,
      commitMemories: store.commitMemories,
      promotedNoteIds,
      blockedNoteTitles,
      gate: sessionGate,
    };
  };

  function applyPlaybookDeltas({ workspaceId = 'default', sessionId = '', deltas = [] } = {}) {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const res = applyAcePlaybookDeltas(store.acePlaybook, deltas);
    store.acePlaybook = res.state;
    store.updatedAt = new Date().toISOString();
    persistStratumStore(store);
    return {
      ok: true,
      workspaceId: tgt.workspaceId,
      repoKey: store.repoKey,
      addedIds: res.addedIds,
      deduplicatedIds: res.deduplicatedIds,
      updatedIds: res.updatedIds,
      deprecatedIds: res.deprecatedIds,
      blockedCount: res.blockedCount,
      totalBullets: res.state.bullets.length,
      activeBullets: res.state.bullets.filter(b => b.active).length,
      acePlaybook: res.state,
    };
  }

  const getAcePlaybook = ({ workspaceId = 'default', sessionId = '', query = '', activeFiles = [], maxItems = 12 } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const state = normalizeAcePlaybook(store.acePlaybook);
    const selected = selectRelevantPlaybookBullets(state, { query, activeFiles, maxItems });
    return {
      ok: true,
      workspaceId: tgt.workspaceId,
      repoKey: store.repoKey,
      totalBullets: state.bullets.length,
      activeBullets: state.bullets.filter(b => b.active).length,
      selected,
      acePlaybook: state,
    };
  };

  return {
    declareEditPlan,
    getEditPlan,
    resolveMemoryProvenanceInputs,
    refreshStratumMemory,
    getStratumMemory,
    recordStratumL1Note,
    deleteStratumL1Note,
    recordStratumL2Entry,
    recordSubtaskEpisode,
    distillCommitsToMemory,
    applyPlaybookDeltas,
    getAcePlaybook,
  };
}
