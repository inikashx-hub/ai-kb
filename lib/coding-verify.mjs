/**
 * lib/coding-verify.mjs
 *
 * Extracted patch verification (deterministic checks, Assay cache skip-check
 * gating, RETRACE/Aspect blind verification, Red->Green reproduction, hunk
 * mutation gating) and Delta Residue Attribution (DRA) pruning subsystem.
 */

import fs from 'node:fs';
import {
  DEFAULT_MAX_MUTANTS,
  DEFAULT_MIN_MUTATION_KILL_SCORE,
  PATCH_VERIFICATION_ASPECTS,
  analyzeDeltaResidue,
  buildAspectVerifierPrompt,
  buildRetraceReconciliationPrompt,
  buildRetraceReconstructionPrompt,
  buildRevealTestRefinementPrompt,
  computePatchVerificationReport,
  createLegoRlTrajectoryBuilder,
  detectUiFilesChanged,
  evaluateJointValidation,
  parseAspectVerifierResult,
  parseRetraceReconciliation,
  parseRetraceReconstruction,
  reflectToolOutcomeToPlaybookDeltas,
  revertHunksFromFileContent,
  splitCodingShellCommand,
} from '../web/lib/coding-session-core.mjs';
import { runHunkMutationSuite, runReproTestRedGreen } from './coding-mutation-runner.mjs';

const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

export function createCodingVerifyManager({
  requireSession,
  getDiff,
  runDiagnostics,
  runSecurityAudit,
  execInSession,
  probeDevServerBoundary,
  walkTrackableFiles,
  resolveInsideDir,
  recordDeltaBoxCheckpoint,
  bumpWorktreeEpoch,
  snapshotWorkspaceFiles,
  refreshSessionAssayDecay,
  findFreshAssayRecord,
  recordSessionAssayChecks,
  getAssayVerificationStatus,
  persistCodingState,
  emitSessionEvent,
  recordSubtaskEpisode,
  applyPlaybookDeltas,
  recordLegoRlTrajectory,
  ablation = null,
}) {
  const assayEnabled = ablation?.assay !== false;
  const draEnabled = ablation?.dra !== false;
  const retraceEnabled = ablation?.retrace !== false;
  const legoRlEnabled = ablation?.legoRl !== false;

  const pruneDeltaResidue = async ({
    workspaceId = 'default',
    sessionId = '',
    originalRequest = '',
    targetFiles = [],
    allowedSymbols = [],
    autoRevert = false,
    revertHunkIds = [],
    runTests = false,
    testCommand = 'npm test',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    if (!draEnabled) {
      return {
        ok: true,
        skipped: true,
        reason: 'ablated:dra',
        sessionId: s.sessionId,
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        autoRevertRequested: false,
        revertedCount: 0,
        revertedHunkIds: [],
        revertErrors: [],
        checkpointId: '',
        before: { flaggedHunks: 0, totalHunks: 0, churnRatio: 0, hunks: [], autoRevertCandidateIds: [], summary: 'DRA ablated (skipped).' },
        after: { flaggedHunks: 0, totalHunks: 0, churnRatio: 0, hunks: [], autoRevertCandidateIds: [], summary: 'DRA ablated (skipped).' },
        diagnostics: null,
        tests: { ok: true, exitCode: 0, command: '', skipped: true },
        summary: 'DRA ablated (skipped).',
      };
    }

    const diffBefore = await getDiff({ workspaceId, sessionId });
    const diffText = String(diffBefore?.patch || '');
    const planTargetFiles = Array.isArray(targetFiles) && targetFiles.length > 0
      ? targetFiles
      : (Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : []);

    const draBefore = analyzeDeltaResidue(diffText, {
      originalRequest: String(originalRequest || '').trim(),
      targetFiles: planTargetFiles,
      allowedSymbols: Array.isArray(allowedSymbols) ? allowedSymbols : [],
    });

    const explicitIds = Array.isArray(revertHunkIds)
      ? revertHunkIds.map(id => String(id || '').trim()).filter(Boolean)
      : [];
    const targetHunkIds = explicitIds.length > 0
      ? new Set(explicitIds)
      : (autoRevert ? new Set(draBefore.autoRevertCandidateIds) : new Set());

    const reverted = [];
    const revertErrors = [];
    let checkpoint = null;
    let draAfter = draBefore;
    let diagnosticsAfter = null;
    let testRun = { ok: true, exitCode: 0, command: '', skipped: true };

    if (targetHunkIds.size > 0) {
      const selected = draBefore.hunks.filter(h => targetHunkIds.has(h.hunkId));
      const missingIds = Array.from(targetHunkIds).filter(id => !selected.some(h => h.hunkId === id));
      for (const mid of missingIds) {
        revertErrors.push(`Hunk "${mid}" not found in current diff.`);
      }

      const byFile = new Map();
      for (const h of selected) {
        if (h.isNewFile || h.isDeletedFile) {
          revertErrors.push(`Hunk "${h.hunkId}" (${h.filePath}) belongs to a new/deleted file; skip auto-revert.`);
          continue;
        }
        if (!byFile.has(h.filePath)) byFile.set(h.filePath, []);
        byFile.get(h.filePath).push(h);
      }

      const pendingWrites = [];
      for (const [relPath, fileHunks] of byFile.entries()) {
        try {
          const { absPath } = resolveInsideDir(s.worktreeDir, relPath);
          if (!fs.existsSync(absPath)) {
            revertErrors.push(`File "${relPath}" does not exist in worktree.`);
            continue;
          }
          const currentContent = fs.readFileSync(absPath, 'utf8');
          const revRes = revertHunksFromFileContent(currentContent, fileHunks);
          if (!revRes.ok) {
            revertErrors.push(revRes.error);
            continue;
          }
          pendingWrites.push({ relPath, absPath, content: revRes.content, hunkIds: revRes.revertedHunkIds });
        } catch (err) {
          revertErrors.push(`Failed preparing revert for "${relPath}": ${String(err?.message || err)}`);
        }
      }

      if (pendingWrites.length > 0 && revertErrors.length === 0) {
        try {
          const dbx = recordDeltaBoxCheckpoint(s, {
            operation: 'dra_prune_before_revert',
            label: `Pre-DRA prune (${pendingWrites.reduce((n, w) => n + w.hunkIds.length, 0)} hunk(s))`,
            pinned: true,
          });
          if (dbx?.ok && dbx.checkpoint) checkpoint = dbx.checkpoint;
        } catch (err) {
          console.warn('[coding-verify] Pre-DRA prune checkpoint failed:', String(err?.message || err));
        }

        for (const w of pendingWrites) {
          fs.writeFileSync(w.absPath, w.content, 'utf8');
          reverted.push(...w.hunkIds);
          if (!s.modifiedFiles) s.modifiedFiles = new Set();
          s.modifiedFiles.add(w.relPath);
        }
        bumpWorktreeEpoch(s, 'dra_prune_revert');
        snapshotWorkspaceFiles(s, 'dra_prune');

        const diffAfter = await getDiff({ workspaceId, sessionId });
        draAfter = analyzeDeltaResidue(String(diffAfter?.patch || ''), {
          originalRequest: String(originalRequest || '').trim(),
          targetFiles: planTargetFiles,
          allowedSymbols: Array.isArray(allowedSymbols) ? allowedSymbols : [],
        });

        diagnosticsAfter = await runDiagnostics({ workspaceId, sessionId });
        if (runTests) {
          const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
          if (parsed.command) {
            const res = await execInSession({
              workspaceId,
              sessionId,
              command: parsed.command,
              args: parsed.args || [],
              timeoutMs: 45_000,
            });
            testRun = {
              ok: Boolean(res.ok && res.exitCode === 0),
              exitCode: Number(res.exitCode ?? (res.ok ? 0 : 1)),
              command: String(testCommand || 'npm test').trim(),
              skipped: false,
            };
          }
        }
      }
    }

    const out = {
      ok: revertErrors.length === 0,
      ...(revertErrors.length > 0 ? { status: 409 } : {}),
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      autoRevertRequested: Boolean(autoRevert || explicitIds.length > 0),
      revertedCount: reverted.length,
      revertedHunkIds: reverted,
      revertErrors,
      checkpointId: checkpoint?.checkpointId || checkpoint?.id || '',
      before: draBefore,
      after: draAfter,
      diagnostics: diagnosticsAfter,
      tests: testRun,
      summary: reverted.length > 0
        ? `Reverted ${reverted.length} residue hunk(s). ${draAfter.summary}`
        : revertErrors.length > 0
          ? `DRA revert aborted (fail-closed): ${revertErrors[0]}`
          : draBefore.summary,
    };

    s.lastDraReport = {
      flaggedHunks: draAfter.flaggedHunks,
      totalHunks: draAfter.totalHunks,
      revertedCount: reverted.length,
      churnRatio: draAfter.churnRatio,
      summary: out.summary,
      at: new Date().toISOString(),
    };
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'dra_pruned',
      sessionId: s.sessionId,
      revertedCount: reverted.length,
      flaggedHunks: draAfter.flaggedHunks,
      worktreeEpoch: out.worktreeEpoch,
    });
    return out;
  };

  const verifyPatch = async ({
    workspaceId = 'default',
    sessionId = '',
    originalRequest = '',
    runTests = false,
    testCommand = 'npm test',
    devServerUrl = '',
    needsVisualConfirmation = false,
    skipBlindVerification = false,
    autoPruneResidue = false,
    reproTestCommand = '',
    runMutationCheck = false,
    maxMutants = DEFAULT_MAX_MUTANTS,
    minMutationKillScore = DEFAULT_MIN_MUTATION_KILL_SCORE,
    strictMutationGate = false,
    mutantTimeoutMs = 15_000,
    useAssayCache = true,
    racState = null,
    tainted = false,
    taintedReasons = [],
    blindVerifierFn = null,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    let draPruneResult = null;
    if (autoPruneResidue && draEnabled) {
      draPruneResult = await pruneDeltaResidue({
        workspaceId,
        sessionId,
        originalRequest,
        targetFiles: Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : [],
        autoRevert: true,
        runTests: false,
      });
    }

    const diffRes = await getDiff({ workspaceId, sessionId });
    const changedFiles = diffRes?.ok && Array.isArray(diffRes.files)
      ? diffRes.files.map(f => String(f?.path || '')).filter(Boolean)
      : Array.from(s.modifiedFiles || []);
    const rawFullPatch = String(diffRes?.patch || '');
    const diffText = rawFullPatch.length > 28_000
      ? `${rawFullPatch.slice(0, 28_000)}\n... [DIFF TRUNCATED FOR VERIFIER PROMPT: showing first 28000 of ${rawFullPatch.length} chars]`
      : rawFullPatch;
    const dra = draEnabled
      ? analyzeDeltaResidue(String(diffRes?.patch || ''), {
          originalRequest: String(originalRequest || '').trim(),
          targetFiles: Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : [],
        })
      : { flaggedHunks: 0, totalHunks: 0, churnRatio: 0, hunks: [], autoRevertCandidateIds: [], summary: 'DRA ablated (skipped).' };
    const uiFilesChanged = detectUiFilesChanged(changedFiles);

    // Refresh Assay decay upfront so content-addressed cache hits only reuse provably untouched files
    const effectiveUseAssay = Boolean(useAssayCache && assayEnabled);
    if (assayEnabled) {
      try {
        refreshSessionAssayDecay(s);
      } catch (err) {
        console.warn(`[coding-verify] Assay decay refresh failed for session ${s.sessionId}:`, String(err?.message || err));
      }
    }

    const codeChangedFiles = changedFiles.filter(f => !/\.(md|txt)$/i.test(f));
    const assayBindFiles = codeChangedFiles.length > 0 ? codeChangedFiles : changedFiles;
    let testBindFiles = assayBindFiles;
    if (runTests && typeof walkTrackableFiles === 'function') {
      try {
        const discoveredTests = walkTrackableFiles(s.worktreeDir, s.worktreeDir, [], 0, {
          maxFiles: 2_000,
          maxDepth: 10,
        }).filter(p => TEST_FILE_RE.test(p)).slice(0, 250);
        testBindFiles = Array.from(new Set([...assayBindFiles, ...discoveredTests]));
      } catch (err) {
        console.warn('[coding-verify] Test file discovery for Assay binding failed:', String(err?.message || err));
      }
    }

    const assayCacheHits = [];

    // 1. Deterministic gates first (with Assay cache skip-check gating)
    const freshDiag = effectiveUseAssay && assayBindFiles.length > 0
      ? findFreshAssayRecord(s, 'diagnostics', 'diagnostics', assayBindFiles)
      : null;
    let diag;
    if (freshDiag) {
      assayCacheHits.push('diagnostics');
      diag = { ok: true, errorCount: 0, warningCount: 0, summary: freshDiag.summary, cachedByAssay: true };
    } else {
      diag = await runDiagnostics({ workspaceId, sessionId });
    }

    const freshSecurity = effectiveUseAssay && assayBindFiles.length > 0
      ? findFreshAssayRecord(s, 'security', 'security:diff', assayBindFiles)
      : null;
    let security;
    if (freshSecurity) {
      assayCacheHits.push('security');
      security = { ok: true, passed: true, findings: [], findingCount: 0, summary: freshSecurity.summary, cachedByAssay: true };
    } else {
      security = await runSecurityAudit({ workspaceId, sessionId, scope: 'diff' });
    }

    let testRun = { ok: true, exitCode: 0, command: '', skipped: true };
    if (runTests) {
      const cmdStr = String(testCommand || 'npm test').trim();
      const freshTests = effectiveUseAssay && testBindFiles.length > 0
        ? findFreshAssayRecord(s, 'tests', cmdStr, testBindFiles)
        : null;
      if (freshTests) {
        assayCacheHits.push('tests');
        testRun = {
          ok: true,
          exitCode: 0,
          command: cmdStr,
          skipped: false,
          cachedByAssay: true,
        };
      } else {
        const parsed = splitCodingShellCommand(cmdStr);
        if (parsed.command) {
          const res = await execInSession({
            workspaceId,
            sessionId,
            command: parsed.command,
            args: parsed.args || [],
            timeoutMs: 45_000,
          });
          testRun = {
            ok: Boolean(res.ok && res.exitCode === 0),
            exitCode: Number(res.exitCode ?? (res.ok ? 0 : 1)),
            command: cmdStr,
            skipped: false,
          };
        }
      }
    }

    let uiProbe = null;
    if (uiFilesChanged.length > 0 && devServerUrl) {
      const probe = await probeDevServerBoundary({
        workspaceId,
        sessionId,
        devServerUrl,
        boundary: 'ship',
        needsVisualConfirmation,
      });
      uiProbe = {
        ok: Boolean(probe?.ok),
        skipped: false,
        needed: true,
        url: devServerUrl,
        summary: String(probe?.summary || probe?.error || (probe?.ok ? 'UI boundary probe passed' : 'UI boundary probe failed')),
      };
    } else if (uiFilesChanged.length > 0) {
      uiProbe = { ok: true, skipped: true, needed: true, summary: 'No devServerUrl provided for UI probe.' };
    }

    const deterministicSummary = [
      `diagnostics: ${Number(diag?.errorCount || 0)} error(s), ${Number(diag?.warningCount || 0)} warning(s)`,
      `tests: ${testRun.skipped ? 'skipped' : testRun.ok ? 'passed' : `failed (exit ${testRun.exitCode})`}`,
      `security: ${security?.passed !== false ? 'passed' : 'failed'} (${security?.summary || ''})`,
      uiFilesChanged.length
        ? `uiProbe: ${uiProbe?.skipped ? 'skipped (no URL)' : uiProbe?.ok ? 'passed' : 'failed'} (${uiFilesChanged.length} UI file(s))`
        : 'uiProbe: not required',
    ].join('; ');

    // 2. Independent blind RETRACE + parallel Aspect Verifiers
    let reconstruction = null;
    let reconciliation = null;
    let aspects = [];
    let blindSkippedReason = '';
    let blindError = '';

    if (!retraceEnabled) {
      blindSkippedReason = 'RETRACE ablated (disabled via ablation config).';
    } else if (skipBlindVerification) {
      blindSkippedReason = 'Explicitly skipped via skipBlindVerification=true.';
    } else if (typeof blindVerifierFn !== 'function') {
      blindSkippedReason = 'No blind LLM verifier runner configured.';
    } else if (!diffText.trim()) {
      blindSkippedReason = 'Worktree diff is empty.';
    } else {
      try {
        const reconPrompt = buildRetraceReconstructionPrompt({ diff: diffText, changedFiles });
        const rawRecon = await blindVerifierFn({ role: 'retrace_reconstruct', prompt: reconPrompt });
        reconstruction = parseRetraceReconstruction(rawRecon);

        const reconcilePromise = (async () => {
          const recPrompt = buildRetraceReconciliationPrompt({
            originalRequest,
            reconstructed: reconstruction,
            changedFiles,
          });
          const rawRec = await blindVerifierFn({ role: 'retrace_reconcile', prompt: recPrompt });
          return parseRetraceReconciliation(rawRec);
        })();

        const aspectPromises = PATCH_VERIFICATION_ASPECTS.map(async aspect => {
          const aspPrompt = buildAspectVerifierPrompt({
            aspect,
            diff: diffText,
            changedFiles,
            originalRequest,
            deterministicSummary,
          });
          const rawAsp = await blindVerifierFn({ role: `aspect_${aspect}`, prompt: aspPrompt });
          return parseAspectVerifierResult(rawAsp, aspect);
        });

        const [recOut, ...aspOuts] = await Promise.all([reconcilePromise, ...aspectPromises]);
        reconciliation = recOut;
        aspects = aspOuts;
      } catch (err) {
        blindError = `Blind verifier execution error: ${String(err?.message || err).slice(0, 180)}`;
      }
    }

    // 1b. Red->Green Reproduction (SWEPatchTest) & Hunk Mutation Verification (SWE-ABS / ReVeal)
    const cleanReproCmd = String(reproTestCommand || '').trim();
    const reproRes = cleanReproCmd
      ? runReproTestRedGreen({
          worktreeDir: s.worktreeDir,
          baseRef: s.baseRef || 'HEAD',
          reproTestCommand: cleanReproCmd,
          changedFiles,
          timeoutMs: 25_000,
        })
      : null;

    let mutationReport = null;
    if (runMutationCheck) {
      const effectiveMutCmd = cleanReproCmd || (runTests ? String(testCommand || '').trim() : '');
      const testsOkForMut = reproRes && !reproRes.skipped
        ? reproRes.patchExitCode === 0
        : (testRun.skipped ? true : testRun.ok);
      mutationReport = runHunkMutationSuite({
        worktreeDir: s.worktreeDir,
        diffText: String(diffRes?.patch || ''),
        testCommand: effectiveMutCmd,
        maxMutants,
        minKillScore: minMutationKillScore,
        timeoutMs: mutantTimeoutMs,
        testsPassed: testsOkForMut,
      });
    }

    const jointValidation = cleanReproCmd || runMutationCheck
      ? evaluateJointValidation({
          reproTestCommand: cleanReproCmd || String(testCommand || '').trim(),
          baseRedRan: Boolean(reproRes?.baseRedRan),
          baseExitCode: reproRes?.baseExitCode,
          patchGreenRan: Boolean(reproRes?.patchGreenRan),
          patchExitCode: reproRes?.patchExitCode,
          mutationReport,
        })
      : null;
    const revealFeedback = jointValidation
      ? buildRevealTestRefinementPrompt(jointValidation, mutationReport)
      : '';

    const report = computePatchVerificationReport({
      changedFiles,
      uiFilesChanged,
      deterministic: {
        diagnostics: {
          ok: Boolean(diag?.ok),
          errorCount: Number(diag?.errorCount || 0),
          warningCount: Number(diag?.warningCount || 0),
        },
        tests: testRun,
        security: {
          ok: Boolean(security?.ok),
          passed: security?.passed !== false,
          findingCount: Array.isArray(security?.findings) ? security.findings.length : Number(security?.findingCount || 0),
          summary: String(security?.summary || ''),
        },
        uiProbe,
      },
      reconstruction,
      reconciliation,
      aspects,
      dra,
      jointValidation,
      mutationCheck: mutationReport,
      strictMutationGate,
      revealFeedback,
      blindSkippedReason,
      blindError,
    });

    let assayEvidence = assayEnabled ? getAssayVerificationStatus(s.assayLedger) : null;
    if (assayEnabled) {
      try {
        refreshSessionAssayDecay(s);
      const vpAssayChecks = [];
      if (!diag?.cachedByAssay) {
        vpAssayChecks.push({
          kind: 'diagnostics',
          command: 'diagnostics',
          passed: Boolean(diag?.ok && Number(diag?.errorCount || 0) === 0),
          summary: `${Number(diag?.errorCount || 0)} error(s), ${Number(diag?.warningCount || 0)} warning(s)`,
        });
      }
      if (!security?.cachedByAssay) {
        vpAssayChecks.push({
          kind: 'security',
          command: 'security:diff',
          passed: security?.passed !== false,
          summary: String(security?.summary || (security?.passed !== false ? 'security passed' : 'security failed')),
        });
      }
      vpAssayChecks.push({
        kind: 'dra',
        command: 'dra:diff',
        passed: Number(dra?.flaggedHunks || 0) === 0,
        summary: String(dra?.summary || `${Number(dra?.flaggedHunks || 0)} flagged hunk(s)`),
      });
      if (jointValidation && (jointValidation.baseRed !== null || jointValidation.patchGreen !== null)) {
        vpAssayChecks.push({
          kind: 'repro_jvr',
          command: String(cleanReproCmd || testRun.command || 'repro'),
          passed: Boolean(jointValidation.passed),
          summary: String(jointValidation.summary || `baseRed=${jointValidation.baseRed} patchGreen=${jointValidation.patchGreen}`),
        });
      }
      if (mutationReport) {
        vpAssayChecks.push({
          kind: 'mutation',
          command: String(cleanReproCmd || testRun.command || 'mutation'),
          passed: Boolean(mutationReport.passed),
          summary: String(mutationReport.summary || `killScore=${Number(mutationReport.killScore || 0)}`),
        });
      }
      if (reconstruction || reconciliation || aspects.length > 0) {
        const blindPassed = Boolean(
          (!reconciliation || reconciliation.aligned !== false) &&
          aspects.every(a => a?.passed !== false)
        );
        vpAssayChecks.push({
          kind: 'blind_verify',
          command: 'retrace:aspects',
          passed: blindPassed,
          summary: blindPassed
            ? `RETRACE + ${aspects.length} aspect verifier(s) passed`
            : 'RETRACE/aspect check flagged issues',
        });
      }
      if (vpAssayChecks.length > 0) {
        assayEvidence = recordSessionAssayChecks(s, vpAssayChecks, assayBindFiles);
      }
      if (!testRun.skipped && !testRun.cachedByAssay) {
        assayEvidence = recordSessionAssayChecks(
          s,
          [
            {
              kind: 'tests',
              command: String(testRun.command || 'npm test'),
              passed: Boolean(testRun.ok),
              summary: testRun.ok ? `passed (${testRun.command})` : `failed exit ${testRun.exitCode} (${testRun.command})`,
            },
          ],
          testBindFiles
        );
      }
      } catch (err) {
        console.warn(`[coding-verify] Failed recording Assay checks for session ${s.sessionId}:`, String(err?.message || err));
      }
    }

    const reportWithAssay = { ...report, assayEvidence };
    s.lastVerification = reportWithAssay;
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'patch_verified',
      sessionId: s.sessionId,
      verified: report.verified,
      verdict: report.verdict,
      score: report.score,
      draFlaggedHunks: dra.flaggedHunks,
      assayCacheHits,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
    });
    try {
      recordSubtaskEpisode({
        workspaceId,
        sessionId: s.sessionId,
        racState,
        tainted,
        taintedReasons,
        episode: {
          subtaskType: 'verify',
          goal: String(originalRequest || s.title || 'Verify patch'),
          targetFiles: changedFiles,
          outcome: report.verified ? 'success' : 'failure',
          lesson: report.verified
            ? `Patch verified (${report.verdict}, score ${report.score}).`
            : String(revealFeedback || report.summary || `Verification failed (${report.verdict}).`).slice(0, 280),
          evidence: `verdict=${report.verdict}; score=${report.score}; dra=${dra.flaggedHunks}`,
          worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        },
      });
      const vpDeltas = reflectToolOutcomeToPlaybookDeltas({
        source: 'verify_patch',
        verified: Boolean(report.verified),
        targetFiles: changedFiles,
        vacuousTestWarning: Boolean(mutationReport?.vacuousTestWarning),
        baseRedFailed: Boolean(jointValidation && !jointValidation.baseRed),
        draFlaggedCount: Number(dra?.flaggedHunks || 0),
        failureSummary: report.verified ? '' : String(report.summary || report.verdict || ''),
      });
      if (vpDeltas.length > 0) {
        applyPlaybookDeltas({ workspaceId, sessionId: s.sessionId, deltas: vpDeltas });
      }
    } catch (err) {
      console.warn(`[coding-verify] Failed applying playbook deltas for session ${s.sessionId}:`, String(err?.message || err));
    }

    let legoTrajectoryId = '';
    if (legoRlEnabled) {
      try {
        const builder = createLegoRlTrajectoryBuilder({
        sessionId: s.sessionId,
        workspaceId,
        domainPackId: 'software-engineering',
        source: 'verify_patch',
        promptText: String(originalRequest || s.title || ''),
      });
      builder.setFinalDiff({
        patch: String(diffRes?.patch || ''),
        totalFiles: Number(diffRes?.totalFiles || changedFiles.length || 0),
        additions: Number(diffRes?.totalAdditions || 0),
        deletions: Number(diffRes?.totalDeletions || 0),
        draFlaggedHunks: Number(dra?.flaggedHunks || 0),
        draChurnRatio: Number(dra?.churnRatio || 0),
      });
      const vpTestOutcome = {
        status: testRun.skipped ? 'skipped' : testRun.ok ? 'passed' : 'failed',
        command: String(testRun.command || ''),
        exitCode: testRun.skipped ? null : Number(testRun.exitCode ?? (testRun.ok ? 0 : 1)),
        diagnosticsPassed: Boolean(diag?.ok && Number(diag?.errorCount || 0) === 0),
        securityPassed: security?.passed !== false,
        draFlaggedHunks: Number(dra?.flaggedHunks || 0),
      };
      builder.recordToolStep({
        round: 0,
        stepSeq: 0,
        toolName: 'code_verify_patch',
        accessLevel: 'read',
        args: { runTests, testCommand, skipBlindVerification, autoPruneResidue },
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        toolResult: { verified: Boolean(report.verified), verdict: report.verdict, score: report.score },
        testOutcome: vpTestOutcome,
      });
      const finalized = builder.finalize({
        completed: true,
        resolved: Boolean(report.verified),
        testOutcome: vpTestOutcome,
      });
      const rec = recordLegoRlTrajectory(finalized, { workspaceId });
      if (rec?.ok) legoTrajectoryId = rec.trajectoryId;
      } catch (err) {
        console.warn(`[coding-verify] Failed recording LEGO-RL trajectory for session ${s.sessionId}:`, String(err?.message || err));
      }
    }

    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      assayCacheHits,
      ...(draPruneResult ? { draPrune: { revertedCount: draPruneResult.revertedCount, checkpointId: draPruneResult.checkpointId } } : {}),
      ...(legoTrajectoryId ? { legoTrajectoryId } : {}),
      ...reportWithAssay,
    };
  };

  return {
    verifyPatch,
    pruneDeltaResidue,
  };
}
