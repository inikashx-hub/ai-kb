/**
 * lib/coding-ultracode.mjs
 *
 * Extracted Ultracode K=2..5 parallel worktree scaling, Recursive Tournament
 * Voting (RTV), Prompt-Distilled Refinement (PDR), SWE-Replay DeltaBox
 * checkpoint branching, and ELITE compatible patch integration.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeDeltaResidue,
  applyDisjointHunksToBaseText,
  buildPdrRefinementPrompt,
  buildUltracodeCandidateSpecs,
  clampUltracodeK,
  compressCandidateTrajectory,
  createLegoRlTrajectoryBuilder,
  distillFailureModesForPdr,
  planElitePatchIntegration,
  reflectToolOutcomeToPlaybookDeltas,
  runRecursiveTournamentVoting,
  selectReplayCheckpoints,
  shouldTriggerPdrRound,
  splitCodingShellCommand,
} from '../web/lib/coding-session-core.mjs';

export function createCodingUltracodeManager({
  requireSession,
  runGitSync,
  localizeSessionFiles,
  startSession,
  hydrateSnapshotFromTreeOid,
  restoreWorktreeSnapshot,
  bumpWorktreeEpoch,
  getDiff,
  runDiagnostics,
  runSecurityAudit,
  execInSession,
  recordDeltaBoxCheckpoint,
  resolveInsideDir,
  verifyPatch,
  mergeSubagentWorktree,
  snapshotWorkspaceFiles,
  closeSession,
  persistCodingState,
  emitSessionEvent,
  recordSubtaskEpisode,
  applyPlaybookDeltas,
  recordLegoRlTrajectory,
  ablation = null,
}) {
  const ultracodeEnabled = ablation?.ultracode !== false;
  const eliteEnabled = ablation?.elite !== false;
  const draEnabled = ablation?.dra !== false;
  const legoRlEnabled = ablation?.legoRl !== false;

  const runUltracodeScaling = async ({
    workspaceId = 'default',
    sessionId = '',
    originalRequest = '',
    k = 3,
    maxRounds = 2,
    localizedFiles = null,
    runTests = false,
    testCommand = 'npm test',
    candidateRunnerFn = null,
    judgeFn = null,
    blindVerifierFn = null,
    autoCleanupLosers = true,
    promoteWinnerToParent = false,
    enableReplayBranching = true,
    enableEliteMerge = true,
    racState = null,
    tainted = false,
    taintedReasons = [],
  } = {}) => {
    const parentChk = requireSession(workspaceId, sessionId);
    if (!parentChk.ok) return parentChk;
    const parent = parentChk.session;

    if (!ultracodeEnabled) {
      return {
        ok: false,
        skipped: true,
        status: 409,
        reason: 'ablated:ultracode',
        error: 'Ultracode scaling disabled by ablation config.',
      };
    }

    const effectiveEliteMerge = Boolean(enableEliteMerge && eliteEnabled);
    const clampedK = clampUltracodeK(k);
    const clampedRounds = Math.max(1, Math.min(3, Math.floor(Number(maxRounds) || 2)));

    const headRes = runGitSync(parent.worktreeDir, ['rev-parse', 'HEAD'], 10_000);
    const baseCommit = headRes.ok && /^[a-f0-9]{7,40}$/i.test(String(headRes.stdout || '').trim())
      ? String(headRes.stdout || '').trim()
      : String(parent.baseRef || 'HEAD');

    let rankedFiles = Array.isArray(localizedFiles)
      ? localizedFiles.map(f => String(f || '').trim()).filter(Boolean)
      : [];
    if (rankedFiles.length === 0 && originalRequest && typeof localizeSessionFiles === 'function') {
      try {
        const loc = localizeSessionFiles({
          workspaceId,
          sessionId,
          query: String(originalRequest),
          topK: 8,
        });
        const locItems = Array.isArray(loc?.results) ? loc.results : (Array.isArray(loc?.files) ? loc.files : []);
        if (loc?.ok && locItems.length > 0) {
          rankedFiles = locItems.map(f => String(f?.path || f || '')).filter(Boolean);
        }
      } catch (err) {
        console.warn('[coding-ultracode] File localization failed:', String(err?.message || err));
      }
    }

    const rounds = [];
    const allCreatedSessionIds = [];
    const allTrajectories = [];
    const candidatePatchSets = [];
    const checkpointByCandidate = {};
    const replayHistory = [];
    let replaySeeds = [];
    let replayedCandidatesCount = 0;
    let failureNotes = [];
    let prevWinningStrategy = '';
    let finalWinner = null;
    let finalRtv = null;

    for (let round = 1; round <= clampedRounds; round += 1) {
      const specs = buildUltracodeCandidateSpecs({
        k: clampedK,
        originalRequest,
        localizedFiles: rankedFiles,
        failureNotes,
        round,
        replayCheckpoints: enableReplayBranching ? replaySeeds : [],
      });

      const pdrPrompt = round > 1
        ? buildPdrRefinementPrompt({
            originalRequest,
            distilledFailures: failureNotes,
            winningStrategy: prevWinningStrategy,
            round,
          })
        : '';

      const spawnResults = await Promise.all(
        specs.map(async spec => {
          const branchName = `${String(parent.branch || 'aikb/uc').slice(0, 32)}-${spec.branchSuffix}-${Date.now().toString(36).slice(-3)}`.slice(0, 62);
          const created = await startSession({
            workspaceId,
            title: `[ultracode r${round}] ${spec.strategyLabel}`,
            branchName,
            baseRef: baseCommit,
          });
          let replayedFromCheckpoint = null;
          if (
            enableReplayBranching &&
            round > 1 &&
            spec.parentTreeOid &&
            created?.ok &&
            created.session?.sessionId &&
            created.session?.isGitWorktree
          ) {
            try {
              const snap = hydrateSnapshotFromTreeOid(created.session.worktreeDir, spec.parentTreeOid);
              if (snap?.ok) {
                const rb = restoreWorktreeSnapshot(created.session.worktreeDir, snap);
                if (rb?.ok) {
                  bumpWorktreeEpoch(created.session, 'swe_replay_branch');
                  replayedFromCheckpoint = {
                    checkpointId: spec.parentCheckpointId || '',
                    treeOid: spec.parentTreeOid,
                    sourceCandidateId: spec.replaySourceCandidateId || '',
                  };
                  replayedCandidatesCount += 1;
                }
              }
            } catch (err) {
              console.warn(`[coding-ultracode] Failed replaying candidate checkpoint ${spec?.replaySourceCandidateId || ''}:`, String(err?.message || err));
            }
          }
          return { spec, created, replayedFromCheckpoint };
        })
      );

      const evaluated = await Promise.all(
        spawnResults.map(async ({ spec, created, replayedFromCheckpoint }) => {
          if (!created?.ok || !created.session?.sessionId) {
            return compressCandidateTrajectory({
              candidateId: spec.candidateId,
              round,
              strategy: spec.strategy,
              strategyLabel: spec.strategyLabel,
              runnerError: String(created?.error || 'Failed to spawn candidate worktree.'),
            });
          }
          const candSession = created.session;
          allCreatedSessionIds.push(candSession.sessionId);

          let runnerError = '';
          if (typeof candidateRunnerFn === 'function') {
            try {
              await candidateRunnerFn({
                spec,
                candidateSession: candSession,
                workspaceId,
                parentSessionId: parent.sessionId,
                baseCommit,
                pdrPrompt,
                replayedFromCheckpoint,
              });
            } catch (err) {
              runnerError = String(err?.message || err).slice(0, 200);
            }
          }

          const diffRes = await getDiff({ workspaceId, sessionId: candSession.sessionId });
          const rawPatch = String(diffRes?.patch || '');
          const maxPatchChars = 2 * 1024 * 1024;
          const patchTruncated = Boolean(diffRes?.patchTruncated || rawPatch.length > maxPatchChars);
          const patchText = rawPatch.length > maxPatchChars ? rawPatch.slice(0, maxPatchChars) : rawPatch;
          if (patchTruncated) {
            console.warn(`[coding-ultracode] Candidate ${candSession.sessionId} patch truncated at ${maxPatchChars} chars (original=${rawPatch.length}).`);
          }
          const totalLinesChanged = Number(diffRes?.totalAdditions || 0) + Number(diffRes?.totalDeletions || 0);
          const changedFiles = diffRes?.ok && Array.isArray(diffRes.files)
            ? diffRes.files.map(f => String(f?.path || '')).filter(Boolean)
            : [];
          const dra = draEnabled
            ? analyzeDeltaResidue(patchText, {
                originalRequest,
                targetFiles: spec.focusFiles.length ? spec.focusFiles : rankedFiles,
              })
            : { flaggedHunks: 0, churnRatio: 0, summary: 'DRA ablated (skipped).' };
          const diag = await runDiagnostics({ workspaceId, sessionId: candSession.sessionId });
          const security = await runSecurityAudit({ workspaceId, sessionId: candSession.sessionId, scope: 'diff' });

          let testRes = { ok: true, exitCode: 0, skipped: true };
          if (runTests && !runnerError) {
            const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
            if (parsed.command) {
              const ex = await execInSession({
                workspaceId,
                sessionId: candSession.sessionId,
                command: parsed.command,
                args: parsed.args || [],
                timeoutMs: 45_000,
              });
              testRes = {
                ok: Boolean(ex.ok && ex.exitCode === 0),
                exitCode: Number(ex.exitCode ?? (ex.ok ? 0 : 1)),
                skipped: false,
              };
            }
          }

          let checkpointId = '';
          let treeOid = '';
          if (enableReplayBranching && candSession.isGitWorktree && totalLinesChanged > 0) {
            try {
              const dbx = recordDeltaBoxCheckpoint(candSession, {
                operation: 'ultracode_candidate',
                label: `ultracode:${spec.candidateId}:${spec.strategy}`,
                hypothesis: spec.approachHint.slice(0, 120),
              });
              if (dbx?.ok && dbx.checkpoint?.treeOid) {
                checkpointId = String(dbx.checkpoint.id || '');
                treeOid = String(dbx.checkpoint.treeOid || '');
                checkpointByCandidate[spec.candidateId] = {
                  id: checkpointId,
                  checkpointId,
                  treeOid,
                  label: dbx.checkpoint.label || `ultracode:${spec.candidateId}`,
                };
              }
            } catch (err) {
              console.warn(`[coding-ultracode] Failed recording checkpoint for candidate ${spec?.candidateId || ''}:`, String(err?.message || err));
            }
          }

          const traj = compressCandidateTrajectory({
            candidateId: spec.candidateId,
            sessionId: candSession.sessionId,
            branch: candSession.branch,
            round,
            strategy: spec.strategy,
            strategyLabel: spec.strategyLabel,
            changedFiles,
            additions: Number(diffRes?.totalAdditions || 0),
            deletions: Number(diffRes?.totalDeletions || 0),
            diagnostics: {
              ok: Boolean(diag?.ok),
              errorCount: Number(diag?.errorCount || 0),
              warningCount: Number(diag?.warningCount || 0),
            },
            tests: testRes,
            security: {
              ok: Boolean(security?.ok),
              passed: security?.passed !== false,
              findingCount: Array.isArray(security?.findings) ? security.findings.length : Number(security?.findingCount || 0),
            },
            dra: {
              flaggedHunks: dra.flaggedHunks,
              churnRatio: dra.churnRatio,
              summary: dra.summary,
            },
            runnerError,
            checkpointId,
            treeOid,
          });

          if (patchText.trim().length > 0) {
            candidatePatchSets.push({
              candidateId: spec.candidateId,
              strategy: spec.strategy,
              deterministicPassed: traj.deterministicPassed,
              fitnessScore: traj.fitnessScore,
              patchText,
              changedFiles,
            });
          }

          return traj;
        })
      );

      allTrajectories.push(...evaluated);
      const rtv = await runRecursiveTournamentVoting({
        candidates: evaluated,
        task: originalRequest,
        judgeFn,
      });

      const distilled = distillFailureModesForPdr(evaluated, 8);
      const triggerPdr = shouldTriggerPdrRound(evaluated, clampedRounds, round);

      rounds.push({
        round,
        pdrTriggered: round > 1,
        pdrPromptUsed: Boolean(pdrPrompt),
        replaySeedCount: round > 1 ? replaySeeds.length : 0,
        candidates: evaluated,
        rtv,
        distilledFailures: distilled,
      });

      finalWinner = rtv.winner;
      finalRtv = rtv;
      prevWinningStrategy = rtv.winner?.strategy || '';

      if (!triggerPdr) break;
      failureNotes = distilled;
      if (enableReplayBranching) {
        replaySeeds = selectReplayCheckpoints(allTrajectories, checkpointByCandidate, {
          maxSeeds: clampedK,
          minDiffLines: 1,
          minFitnessScore: 1,
        });
        replayHistory.push({
          forRound: round + 1,
          selected: replaySeeds.map(s => ({
            checkpointId: s.checkpointId,
            sourceCandidateId: s.sourceCandidateId,
            treeOid: s.treeOid,
            fitnessScore: s.fitnessScore,
          })),
        });
      }
    }

    if (rounds.length > 1) {
      const roundWinners = rounds.map(r => r.rtv?.winner).filter(Boolean);
      if (roundWinners.length > 1) {
        finalRtv = await runRecursiveTournamentVoting({
          candidates: roundWinners,
          task: originalRequest,
          judgeFn,
        });
        finalWinner = finalRtv.winner;
      }
    }

    let eliteIntegration = {
      enabled: effectiveEliteMerge,
      attempted: false,
      accepted: false,
      baseCandidateId: finalWinner?.candidateId || '',
      mergedCandidateIds: [],
      integratedFiles: [],
      conflicts: [],
      skippedCandidates: [],
      compositeSessionId: '',
      compositeScore: null,
      summary: effectiveEliteMerge
        ? 'Not triggered (fewer than 2 non-empty candidate patches).'
        : eliteEnabled
          ? 'ELITE integration disabled.'
          : 'ELITE ablated (disabled via ablation config).',
    };
    if (effectiveEliteMerge && candidatePatchSets.length >= 2) {
      const plan = planElitePatchIntegration(candidatePatchSets, {
        baseCandidateId: finalWinner?.candidateId || '',
        allowPartialMerge: true,
        proximityBuffer: 1,
        maxMergedCandidates: clampedK,
        minFitnessScore: 1,
      });
      eliteIntegration = {
        ...eliteIntegration,
        baseCandidateId: plan.baseCandidateId,
        mergedCandidateIds: plan.mergedCandidateIds,
        integratedFiles: plan.integratedFiles,
        conflicts: plan.conflicts,
        skippedCandidates: plan.skippedCandidates,
        summary: plan.summary,
      };
      if (plan.shouldAttemptMerge) {
        eliteIntegration.attempted = true;
        const compBranch = `${String(parent.branch || 'aikb/uc').slice(0, 32)}-elite-${Date.now().toString(36).slice(-4)}`.slice(0, 62);
        const compCreated = await startSession({
          workspaceId,
          title: '[ultracode] ELITE composite integration',
          branchName: compBranch,
          baseRef: baseCommit,
        });
        if (compCreated?.ok && compCreated.session?.sessionId) {
          const compSession = compCreated.session;
          allCreatedSessionIds.push(compSession.sessionId);
          eliteIntegration.compositeSessionId = compSession.sessionId;
          let applyError = '';
          for (const relPath of plan.integratedFiles) {
            const hunks = plan.integratedHunksByFile[relPath] || [];
            if (hunks.length === 0) continue;
            try {
              const targetAbs = resolveInsideDir(compSession.worktreeDir, relPath).absPath;
              const baseText = fs.existsSync(targetAbs) ? fs.readFileSync(targetAbs, 'utf8') : '';
              const applied = applyDisjointHunksToBaseText(baseText, hunks);
              if (!applied.ok) {
                applyError = applied.error || `Failed applying hunks to ${relPath}`;
                break;
              }
              fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
              fs.writeFileSync(targetAbs, applied.content, 'utf8');
            } catch (err) {
              applyError = String(err?.message || err).slice(0, 200);
              break;
            }
          }
          if (applyError) {
            eliteIntegration.summary = `ELITE merge aborted: ${applyError}`;
          } else {
            bumpWorktreeEpoch(compSession, 'elite_integrate');
            const compDiff = await getDiff({ workspaceId, sessionId: compSession.sessionId });
            const rawCompPatch = String(compDiff?.patch || '');
            const maxCompPatchChars = 2 * 1024 * 1024;
            const compPatchTruncated = Boolean(compDiff?.patchTruncated || rawCompPatch.length > maxCompPatchChars);
            const compPatch = rawCompPatch.length > maxCompPatchChars ? rawCompPatch.slice(0, maxCompPatchChars) : rawCompPatch;
            if (compPatchTruncated) {
              console.warn(`[coding-ultracode] ELITE integrated patch truncated at ${maxCompPatchChars} chars (original=${rawCompPatch.length}).`);
            }
            const compChangedFiles = compDiff?.ok && Array.isArray(compDiff.files)
              ? compDiff.files.map(f => String(f?.path || '')).filter(Boolean)
              : plan.integratedFiles;
            const compDra = analyzeDeltaResidue(compPatch, {
              originalRequest,
              targetFiles: compChangedFiles,
            });
            const compDiag = await runDiagnostics({ workspaceId, sessionId: compSession.sessionId });
            const compSecurity = await runSecurityAudit({ workspaceId, sessionId: compSession.sessionId, scope: 'diff' });
            let compTestRes = { ok: true, exitCode: 0, skipped: true };
            if (runTests) {
              const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
              if (parsed.command) {
                const ex = await execInSession({
                  workspaceId,
                  sessionId: compSession.sessionId,
                  command: parsed.command,
                  args: parsed.args || [],
                  timeoutMs: 45_000,
                });
                compTestRes = {
                  ok: Boolean(ex.ok && ex.exitCode === 0),
                  exitCode: Number(ex.exitCode ?? (ex.ok ? 0 : 1)),
                  skipped: false,
                };
              }
            }
            const compTraj = compressCandidateTrajectory({
              candidateId: 'uc_elite_merged',
              sessionId: compSession.sessionId,
              branch: compSession.branch,
              round: rounds.length,
              strategy: 'elite_integrated',
              strategyLabel: 'ELITE Integrated',
              changedFiles: compChangedFiles,
              additions: Number(compDiff?.totalAdditions || 0),
              deletions: Number(compDiff?.totalDeletions || 0),
              diagnostics: {
                ok: Boolean(compDiag?.ok),
                errorCount: Number(compDiag?.errorCount || 0),
                warningCount: Number(compDiag?.warningCount || 0),
              },
              tests: compTestRes,
              security: {
                ok: Boolean(compSecurity?.ok),
                passed: compSecurity?.passed !== false,
                findingCount: Array.isArray(compSecurity?.findings) ? compSecurity.findings.length : Number(compSecurity?.findingCount || 0),
              },
              dra: {
                flaggedHunks: compDra.flaggedHunks,
                churnRatio: compDra.churnRatio,
                summary: compDra.summary,
              },
            });
            allTrajectories.push(compTraj);
            eliteIntegration.compositeScore = compTraj.fitnessScore;
            const beatsWinner =
              compTraj.diffLines > 0 &&
              (
                !finalWinner ||
                (compTraj.deterministicPassed && !finalWinner.deterministicPassed) ||
                (compTraj.deterministicPassed && finalWinner.deterministicPassed && compTraj.fitnessScore >= finalWinner.fitnessScore) ||
                (!compTraj.deterministicPassed && !finalWinner.deterministicPassed && compTraj.fitnessScore > finalWinner.fitnessScore)
              );
            if (beatsWinner) {
              eliteIntegration.accepted = true;
              finalWinner = compTraj;
              eliteIntegration.summary = `ELITE composite accepted: merged ${plan.mergedCandidateIds.join(' + ')} across ${plan.integratedFiles.length} file(s) (score ${compTraj.fitnessScore}, det=${compTraj.deterministicPassed ? 'PASS' : 'FAIL'}).`;
            } else {
              eliteIntegration.summary = `ELITE composite rejected (score ${compTraj.fitnessScore}, det=${compTraj.deterministicPassed ? 'PASS' : 'FAIL'}) in favor of ${finalWinner?.candidateId || 'winner'} (score ${finalWinner?.fitnessScore ?? 0}).`;
            }
          }
        } else {
          eliteIntegration.summary = `ELITE merge skipped: failed to spawn composite worktree (${String(compCreated?.error || 'unknown error')}).`;
        }
      }
    }

    const replayBranching = {
      enabled: Boolean(enableReplayBranching),
      checkpointsRecorded: Object.keys(checkpointByCandidate).length,
      replayedCandidatesCount,
      rounds: replayHistory,
    };

    let winnerVerification = null;
    if (typeof blindVerifierFn === 'function' && finalWinner?.sessionId && finalWinner.diffLines > 0) {
      try {
        winnerVerification = await verifyPatch({
          workspaceId,
          sessionId: finalWinner.sessionId,
          originalRequest,
          runTests: false,
          skipBlindVerification: false,
          blindVerifierFn,
        });
      } catch (err) {
        const msg = String(err?.message || err);
        console.warn(`[coding-ultracode] Winner verification failed for ${finalWinner.sessionId}:`, msg);
        winnerVerification = {
          ok: false,
          status: 'error',
          error: msg.slice(0, 240),
        };
      }
    }

    let promotion = null;
    if (promoteWinnerToParent && finalWinner?.sessionId && finalWinner.diffLines > 0) {
      try {
        if (parent.isGitWorktree && finalWinner.branch) {
          const winChk = requireSession(workspaceId, finalWinner.sessionId);
          if (winChk.ok) {
            runGitSync(winChk.session.worktreeDir, ['add', '-A'], 10_000);
            runGitSync(
              winChk.session.worktreeDir,
              ['commit', '--allow-empty', '-m', `ultracode winner (${finalWinner.candidateId}: ${finalWinner.strategy})`],
              10_000
            );
          }
          const merged = await mergeSubagentWorktree({
            workspaceId,
            sessionId: parent.sessionId,
            childSessionId: finalWinner.sessionId,
            childBranch: finalWinner.branch,
            dryRun: false,
          });
          promotion = {
            promoted: Boolean(merged?.ok && merged?.merged),
            method: 'git_merge',
            conflict: Boolean(merged?.conflict),
            error: merged?.ok ? '' : String(merged?.error || 'Merge failed'),
            worktreeEpoch: Math.max(0, Number(parent.worktreeEpoch) || 0),
          };
        } else {
          const winDiff = await getDiff({ workspaceId, sessionId: finalWinner.sessionId });
          if (winDiff?.ok && Array.isArray(winDiff.files)) {
            const winChk = requireSession(workspaceId, finalWinner.sessionId);
            if (winChk.ok) {
              for (const wf of winDiff.files) {
                const rel = String(wf?.path || '').trim();
                if (!rel) continue;
                const srcAbs = resolveInsideDir(winChk.session.worktreeDir, rel).absPath;
                const dstAbs = resolveInsideDir(parent.worktreeDir, rel).absPath;
                if (fs.existsSync(srcAbs)) {
                  fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
                  fs.copyFileSync(srcAbs, dstAbs);
                  if (!parent.modifiedFiles) parent.modifiedFiles = new Set();
                  parent.modifiedFiles.add(rel);
                }
              }
              bumpWorktreeEpoch(parent, 'ultracode_promote');
              snapshotWorkspaceFiles(parent, 'ultracode_promote');
              promotion = {
                promoted: true,
                method: 'worktree_copy',
                worktreeEpoch: Math.max(0, Number(parent.worktreeEpoch) || 0),
              };
            }
          }
        }
      } catch (err) {
        promotion = { promoted: false, error: String(err?.message || err).slice(0, 200) };
      }
    }

    if (!Array.isArray(parent.attemptedHypotheses)) parent.attemptedHypotheses = [];
    if (!Array.isArray(parent.rejectedPatches)) parent.rejectedPatches = [];
    for (const traj of allTrajectories) {
      parent.attemptedHypotheses.push(`[${traj.candidateId}/${traj.strategy}] ${traj.digest}`.slice(0, 240));
      if (traj.candidateId !== finalWinner?.candidateId && !traj.deterministicPassed) {
        parent.rejectedPatches.push(`${traj.candidateId} (${traj.strategy}): ${traj.errorSummary || 'lower RTV rank'}`.slice(0, 240));
      }
    }
    if (parent.attemptedHypotheses.length > 20) parent.attemptedHypotheses = parent.attemptedHypotheses.slice(-20);
    if (parent.rejectedPatches.length > 20) parent.rejectedPatches = parent.rejectedPatches.slice(-20);

    const cleanedSessionIds = [];
    if (autoCleanupLosers) {
      const winnerSid = finalWinner?.sessionId || '';
      for (const sid of allCreatedSessionIds) {
        if (!sid || sid === winnerSid) continue;
        try {
          const rm = await closeSession({ workspaceId, sessionId: sid, removeBranch: true });
          if (rm?.ok) cleanedSessionIds.push(sid);
        } catch (err) {
          console.warn(`[coding-ultracode] Failed cleaning up loser session ${sid}:`, String(err?.message || err));
        }
      }
    }

    const result = {
      ok: true,
      parentSessionId: parent.sessionId,
      baseCommit,
      k: clampedK,
      maxRounds: clampedRounds,
      roundsCompleted: rounds.length,
      pdrUsed: rounds.length > 1,
      runnerConfigured: typeof candidateRunnerFn === 'function',
      winner: finalWinner,
      winnerVerification,
      promotion,
      replayBranching,
      eliteIntegration,
      rtv: finalRtv,
      rounds,
      totalCandidatesEvaluated: allTrajectories.length,
      cleanedLoserSessionIds: cleanedSessionIds,
    };

    parent.lastUltracode = {
      baseCommit,
      k: clampedK,
      roundsCompleted: rounds.length,
      winnerId: finalWinner?.candidateId || '',
      winnerSessionId: finalWinner?.sessionId || '',
      winnerBranch: finalWinner?.branch || '',
      winnerScore: finalWinner?.fitnessScore || 0,
      pdrUsed: rounds.length > 1,
      promoted: Boolean(promotion?.promoted),
      at: new Date().toISOString(),
    };
    parent.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(parent.sessionId, {
      type: 'ultracode_completed',
      sessionId: parent.sessionId,
      winnerId: finalWinner?.candidateId || '',
      winnerBranch: finalWinner?.branch || '',
      roundsCompleted: rounds.length,
      pdrUsed: rounds.length > 1,
      promoted: Boolean(promotion?.promoted),
    });
    try {
      const ucLesson = finalWinner?.deterministicPassed
        ? `Ultracode winner ${finalWinner.candidateId} (${finalWinner.strategy}, score ${finalWinner.fitnessScore})${eliteIntegration?.accepted ? ' via ELITE merge' : ''}.`
        : `Ultracode incomplete (${failureNotes.slice(0, 2).join('; ') || 'no deterministic pass'}).`;
      recordSubtaskEpisode({
        workspaceId,
        sessionId: parent.sessionId,
        racState,
        tainted,
        taintedReasons,
        episode: {
          subtaskType: 'ultracode',
          goal: String(originalRequest || parent.title || 'Ultracode scaling'),
          targetFiles: Array.isArray(finalWinner?.changedFiles) ? finalWinner.changedFiles : [],
          outcome: finalWinner?.deterministicPassed ? 'success' : 'partial',
          lesson: ucLesson,
          evidence: `rounds=${rounds.length}; k=${clampedK}; elite=${Boolean(eliteIntegration?.accepted)}; replay=${replayedCandidatesCount}`,
          worktreeEpoch: Math.max(0, Number(parent.worktreeEpoch) || 0),
          commitHash: baseCommit,
        },
      });
      const ucDeltas = reflectToolOutcomeToPlaybookDeltas({
        source: 'ultracode',
        verified: Boolean(finalWinner?.deterministicPassed),
        targetFiles: Array.isArray(finalWinner?.changedFiles) ? finalWinner.changedFiles : [],
        eliteMerged: Boolean(eliteIntegration?.accepted),
        replayedCount: replayedCandidatesCount,
      });
      if (ucDeltas.length > 0) {
        applyPlaybookDeltas({ workspaceId, sessionId: parent.sessionId, deltas: ucDeltas });
      }
    } catch (err) {
      console.warn('[coding-ultracode] Failed applying ultracode playbook deltas:', String(err?.message || err));
    }
    if (legoRlEnabled) {
      try {
        const ucBuilder = createLegoRlTrajectoryBuilder({
        sessionId: parent.sessionId,
        workspaceId,
        domainPackId: 'software-engineering',
        source: 'ultracode',
        promptText: originalRequest || parent.title || '',
      });
      ucBuilder.setFinalDiff({
        totalFiles: Array.isArray(finalWinner?.changedFiles) ? finalWinner.changedFiles.length : 0,
        additions: Number(finalWinner?.additions || 0),
        deletions: Number(finalWinner?.deletions || 0),
        draFlaggedHunks: Number(finalWinner?.draFlaggedCount || 0),
        draChurnRatio: Number(finalWinner?.draChurnRatio || 0),
      });
      const ucOutcome = {
        status: finalWinner?.testsPassed ? 'passed' : runTests ? 'failed' : 'skipped',
        command: String(testCommand || ''),
        exitCode: finalWinner?.testsPassed ? 0 : runTests ? 1 : null,
        diagnosticsPassed: finalWinner ? Boolean(finalWinner.diagnosticsPassed) : null,
        securityPassed: finalWinner ? Boolean(finalWinner.securityPassed) : null,
        draFlaggedHunks: finalWinner ? Number(finalWinner.draFlaggedCount || 0) : null,
      };
      ucBuilder.recordToolStep({
        round: rounds.length,
        stepSeq: 0,
        toolName: 'code_ultracode_scale',
        accessLevel: 'write',
        args: { k: clampedK, maxRounds: clampedRounds, runTests, testCommand },
        worktreeEpoch: Math.max(0, Number(parent.worktreeEpoch) || 0),
        toolResult: {
          winnerId: finalWinner?.candidateId || '',
          fitnessScore: finalWinner?.fitnessScore || 0,
          totalCandidatesEvaluated: allTrajectories.length,
        },
        testOutcome: ucOutcome,
      });
      const finalizedUc = ucBuilder.finalize({
        completed: true,
        resolved: Boolean(finalWinner?.deterministicPassed),
        testOutcome: ucOutcome,
      });
      const rec = recordLegoRlTrajectory(finalizedUc, { workspaceId });
      if (rec?.ok) result.legoTrajectoryId = rec.trajectoryId;
      } catch (err) {
        console.warn('[coding-ultracode] Failed recording LEGO-RL trajectory:', String(err?.message || err));
      }
    }
    return result;
  };

  return {
    runUltracodeScaling,
  };
}
