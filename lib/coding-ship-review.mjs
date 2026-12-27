/**
 * lib/coding-ship-review.mjs
 *
 * Extracted repository policy evaluation, PR creation, security audit,
 * branch stacking, inline review comments, dev-server boundary probe, and
 * ship-check pipeline from server-coding.mjs.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  analyzeDeltaResidue,
  appendStratumL2LedgerEntry,
  buildInlineReviewComment,
  buildShipChecklistSummary,
  buildShipStratumPayload,
  createLegoRlTrajectoryBuilder,
  evaluateRepoPolicies,
  evaluateStratumL1ProvenanceGate,
  redactBrokeredSecretsFromOutput,
  reverifyStaleStratumL1Notes,
  runStaticSecurityAudit,
  splitCodingShellCommand,
  upsertStratumL1Note,
} from '../web/lib/coding-session-core.mjs';
import {
  DEFAULT_MAX_PATCH_BYTES,
  truncatePatchWithNotice,
} from './coding-sandbox-policy.mjs';
import {
  decideVisualScreenshotEscalation,
  evaluatePreviewProbeBoundary,
  extractDeterministicDomProbeFromHtml,
  validateLocalDevServerUrl,
} from '../code/workspace-core.mjs';
import {
  SKIP_DIRS,
  TEXT_SNAPSHOT_EXTS,
  discoverRepoRulesFromDir,
  parseGithubSlug,
  parseGitStatusMap,
  resolveInsideDir,
  runGitSync,
} from './coding-worktree-helpers.mjs';
import { normalizeWorkspaceId } from '../server-sandbox.mjs';

export function createCodingShipAndReviewManager({
  dataDir,
  requireSession,
  resolveIntelRoot,
  resolveCredentialBroker,
  getDiff,
  runDiagnostics,
  execInSession,
  persistCodingState,
  emitSessionEvent,
  refreshSessionAssayDecay,
  recordSessionAssayChecks,
  getAssayVerificationStatus,
  refreshStratumMemory,
  loadStratumStore,
  persistStratumStore,
  getGitHeadCommit,
  recordLegoRlTrajectory,
}) {
  const collectSessionDiffContext = (s) => {
    const changedSet = new Set();
    let hasHead = false;
    try {
      const headRes = runGitSync(s.worktreeDir, ['rev-parse', '--verify', 'HEAD']);
      hasHead = Boolean(headRes.ok);
    } catch (err) {
      console.warn('[coding-ship-review] git rev-parse HEAD failed:', String(err?.message || err));
    }
    if (!hasHead) {
      for (const rel of s.modifiedFiles || []) {
        if (rel) changedSet.add(rel);
      }
    }
    const diffNamesRes = runGitSync(s.worktreeDir, hasHead ? ['diff', '--name-only', 'HEAD'] : ['diff', '--name-only']);
    if (diffNamesRes.ok && diffNamesRes.stdout) {
      for (const line of diffNamesRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) changedSet.add(trimmed);
      }
    }
    const untrackedRes = runGitSync(s.worktreeDir, ['ls-files', '--others', '--exclude-standard']);
    const untrackedFiles = [];
    if (untrackedRes.ok && untrackedRes.stdout) {
      for (const line of untrackedRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) {
          changedSet.add(trimmed);
          untrackedFiles.push(trimmed);
        }
      }
    }
    const diffRes = runGitSync(s.worktreeDir, hasHead ? ['diff', 'HEAD'] : ['diff']);
    const parts = [];
    if (diffRes.ok && diffRes.stdout) {
      parts.push(diffRes.stdout.slice(0, 128 * 1024));
    }
    let realRoot = '';
    try {
      realRoot = fs.realpathSync(s.worktreeDir);
    } catch (err) {
      console.warn('[coding-ship-review] worktree realpathSync failed:', String(err?.message || err));
    }
    let extraBytes = 0;
    const maxExtraBytes = 64 * 1024;
    if (realRoot && untrackedFiles.length > 0) {
      for (const rel of untrackedFiles.slice(0, 25)) {
        if (extraBytes >= maxExtraBytes) break;
        try {
          const full = path.join(realRoot, rel);
          if (!fs.existsSync(full)) continue;
          const lst = fs.lstatSync(full);
          if (lst.isSymbolicLink() || !lst.isFile() || lst.size > 32 * 1024) continue;
          const realFile = fs.realpathSync(full);
          if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) continue;
          const raw = fs.readFileSync(realFile, 'utf8');
          if (raw.includes('\0')) continue;
          const added = raw.split(/\r?\n/).map(l => `+${l}`).join('\n');
          const chunk = `diff --git a/${rel} b/${rel}\n--- /dev/null\n+++ b/${rel}\n${added}`;
          extraBytes += chunk.length;
          parts.push(chunk.slice(0, maxExtraBytes));
        } catch (err) {
          console.warn(`[coding-ship-review] untracked diff chunk read failed for ${rel}:`, String(err?.message || err));
        }
      }
    }
    return {
      changedFiles: Array.from(changedSet).sort(),
      diffText: parts.join('\n'),
    };
  };

  const evaluateSessionRepoPolicies = (
    s,
    {
      commitMessage = '',
      prTitle = '',
      prBody = '',
      diagnostics = undefined,
      testRun = undefined,
      lintPassed = undefined,
      changedFiles = undefined,
      diffText = undefined,
      userRulesDir = '',
    } = {}
  ) => {
    const cleanWs = normalizeWorkspaceId(s.workspaceId || 'default');
    const resolvedUserDir = userRulesDir || path.join(dataDir || path.join(process.cwd(), '.data'), 'user-rules', cleanWs);
    const rules = discoverRepoRulesFromDir(s.worktreeDir, { userRulesDir: resolvedUserDir });
    const ctx = (Array.isArray(changedFiles) && typeof diffText === 'string')
      ? { changedFiles, diffText }
      : collectSessionDiffContext(s);
    const report = evaluateRepoPolicies(rules.policies || {}, {
      changedFiles: Array.isArray(changedFiles) ? changedFiles : ctx.changedFiles,
      diffText: typeof diffText === 'string' ? diffText : ctx.diffText,
      commitMessage,
      prTitle,
      prBody,
      diagnostics,
      testRun,
      lintPassed,
    });
    return {
      ...report,
      ruleSources: (rules.files || []).map(f => f.path),
      ...(rules.prTemplatePath ? { prTemplatePath: rules.prTemplatePath } : {}),
      policies: rules.policies,
    };
  };

  const createPullRequestFromSession = async ({
    workspaceId = 'default',
    sessionId = '',
    title = '',
    body = '',
    baseBranch = 'main',
    remoteName = 'origin',
    githubToken = '',
    commitMessage = '',
    draft = false,
    localCommitOnly = false,
    skipPolicyGate = false,
    lintPassed = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const cleanTitle = String(title || s.title || `AI KB: ${s.branch}`).trim().slice(0, 140);
    const cleanBase = String(baseBranch || 'main').trim() || 'main';
    const cleanRemote = String(remoteName || 'origin').trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'origin';
    const msg = String(commitMessage || cleanTitle).trim().slice(0, 240);

    // Pre-PR repo policy gate (SWE-CC): evaluate before staging, committing, or pushing.
    let policyReport = null;
    if (!skipPolicyGate) {
      const prelim = evaluateSessionRepoPolicies(s, {
        commitMessage: msg,
        prTitle: cleanTitle,
        prBody: String(body || ''),
        lintPassed,
      });
      if (prelim.policies?.requireLintCheck && lintPassed === undefined) {
        const diag = await runDiagnostics({ workspaceId, sessionId });
        policyReport = evaluateSessionRepoPolicies(s, {
          commitMessage: msg,
          prTitle: cleanTitle,
          prBody: String(body || ''),
          diagnostics: diag,
          lintPassed,
        });
      } else {
        policyReport = prelim;
      }
      if (!policyReport.ok) {
        return {
          ok: false,
          status: 422,
          policyBlocked: true,
          repoPolicies: policyReport,
          actionableDiff: policyReport.actionableDiff,
          error: `Pre-PR policy check failed: ${policyReport.summary}`,
        };
      }
    }

    runGitSync(s.worktreeDir, ['add', '-A']);
    const statusRes = runGitSync(s.worktreeDir, ['status', '--porcelain']);
    let commitCreated = false;
    if (statusRes.stdout.trim()) {
      const commitRes = runGitSync(s.worktreeDir, ['commit', '-m', msg]);
      if (!commitRes.ok) {
        return { ok: false, status: 400, error: commitRes.stderr || 'git commit failed' };
      }
      commitCreated = true;
    }

    if (localCommitOnly) {
      return {
        ok: true,
        localCommitOnly: true,
        commitCreated,
        sessionId: s.sessionId,
        branch: s.branch,
        baseBranch: cleanBase,
        ...(policyReport ? { repoPolicies: policyReport } : {}),
      };
    }

    const remoteUrlRes = runGitSync(s.worktreeDir, ['remote', 'get-url', cleanRemote]);
    const slug = parseGithubSlug(remoteUrlRes.stdout);
    if (!remoteUrlRes.ok || !slug) {
      return {
        ok: false,
        status: 400,
        error: `No GitHub remote "${cleanRemote}" configured on this coding worktree.`,
      };
    }
    if (!String(githubToken || '').trim()) {
      return {
        ok: false,
        status: 401,
        error: 'GitHub OAuth token is required to push branch and open a Pull Request. Connect GitHub in MCP Connectors.',
      };
    }

    // Pass GitHub token safely via ephemeral 0o700 GIT_ASKPASS script (never embedded in URLs or argv)
    const tokenVal = String(githubToken || '').trim();
    const askPassDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-askpass-'));
    const askPassPath = path.join(askPassDir, 'askpass.sh');
    let pushRes;
    try {
      fs.writeFileSync(
        askPassPath,
        '#!/bin/sh\ncase "$1" in\n  *Username*) printf "%s\\n" "x-access-token" ;;\n  *) printf "%s\\n" "$AIKB_GIT_TOKEN" ;;\nesac\n',
        { encoding: 'utf8', mode: 0o700 }
      );
      pushRes = runGitSync(s.worktreeDir, ['push', '-u', cleanRemote, s.branch], 30_000, {
        GIT_ASKPASS: askPassPath,
        GIT_TERMINAL_PROMPT: '0',
        AIKB_GIT_TOKEN: tokenVal,
      });
    } finally {
      try {
        fs.rmSync(askPassDir, { recursive: true, force: true });
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn('[coding-ship-review] askPassDir cleanup failed:', String(err?.message || err));
        }
      }
    }
    if (!pushRes.ok) {
      const safeErr = redactBrokeredSecretsFromOutput(pushRes.stderr || 'git push failed', [tokenVal]);
      return { ok: false, status: 400, error: safeErr };
    }

    // Prefer out-of-process credential broker for GitHub PR API call so raw token stays isolated.
    let prData = {};
    let prOk = false;
    let prStatus = 500;
    let prViaBroker = false;
    const broker = await resolveCredentialBroker();
    if (broker) {
      try {
        const synced = await broker.rpc('coding.syncConnectorToken', {
          workspaceId,
          slotId: 'github',
          provider: 'github',
          token: tokenVal,
        });
        if (synced?.ok && synced.handle) {
          const brokerRes = await broker.rpc('coding.githubCreatePr', {
            handle: synced.handle,
            owner: slug.owner,
            repo: slug.repo,
            title: cleanTitle,
            body: String(body || ''),
            head: s.branch,
            base: cleanBase,
            draft: Boolean(draft),
          });
          prViaBroker = true;
          prOk = Boolean(brokerRes?.ok);
          prStatus = Number(brokerRes?.status || (prOk ? 201 : 400));
          prData = prOk
            ? { number: brokerRes.prNumber, html_url: brokerRes.url, draft: brokerRes.draft }
            : { message: brokerRes?.error || `GitHub PR creation failed (${prStatus})` };
        }
      } catch (err) {
        console.warn('[coding-ship-review] brokered GitHub PR creation failed:', String(err?.message || err));
      }
    }
    if (!prViaBroker) {
      const resp = await fetch(`https://api.github.com/repos/${slug.owner}/${slug.repo}/pulls`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${tokenVal}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'ai-kb-coding-agent',
        },
        body: JSON.stringify({
          title: cleanTitle,
          body: String(body || ''),
          head: s.branch,
          base: cleanBase,
          ...(draft ? { draft: true } : {}),
        }),
      });
      prStatus = resp.status;
      prOk = resp.ok;
      prData = await resp.json().catch(err => {
        console.warn(`[coding-ship-review] GitHub PR response JSON parse failed (${prStatus}):`, String(err?.message || err));
        return {};
      });
    }
    if (!prOk) {
      return {
        ok: false,
        status: prStatus,
        brokered: prViaBroker,
        error: redactBrokeredSecretsFromOutput(
          prData?.message || `GitHub PR creation failed (${prStatus})`,
          [tokenVal]
        ),
      };
    }
    const prUrl = prData.html_url || prData.url || '';
    s.pullRequestUrl = prUrl;
    s.pullRequestNumber = Number(prData.number || 0);
    persistCodingState();
    return {
      ok: true,
      draft: Boolean(draft || prData?.draft),
      brokered: prViaBroker,
      sessionId: s.sessionId,
      prNumber: prData.number,
      url: prUrl,
      branch: s.branch,
      baseBranch: cleanBase,
    };
  };

  const runSecurityAudit = async ({ workspaceId = 'default', sessionId = '', scope = 'worktree' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, session, mode } = rootRes;
    const effectiveScope = mode === 'repo' ? 'repo' : (scope === 'diff' ? 'diff' : 'worktree');
    const filesToScan = [];
    const seenPaths = new Set();
    const realRoot = fs.realpathSync(rootDir);

    const addFileSafe = abs => {
      if (filesToScan.length >= 160) return;
      try {
        if (fs.lstatSync(abs).isSymbolicLink()) return;
        const st = fs.statSync(abs);
        if (!st.isFile() || st.size <= 0 || st.size > 160_000) return;
        const rel = path.relative(realRoot, abs).replace(/\\/g, '/');
        if (!rel || rel.startsWith('..') || seenPaths.has(rel)) return;
        seenPaths.add(rel);
        filesToScan.push({ path: rel, content: fs.readFileSync(abs, 'utf8') });
      } catch (err) {
        console.warn(`[coding-ship-review] security audit file read failed for ${abs}:`, String(err?.message || err));
      }
    };

    const walk = (dir, depth = 0) => {
      if (depth > 6 || filesToScan.length >= 160) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-ship-review] security audit readdir failed for ${dir}:`, String(err?.message || err));
        }
        return;
      }
      for (const ent of entries) {
        if (filesToScan.length >= 160) break;
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          walk(path.join(dir, ent.name), depth + 1);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (!TEXT_SNAPSHOT_EXTS.has(ext) && ent.name !== '.env.example') continue;
          addFileSafe(path.join(dir, ent.name));
        }
      }
    };

    if (effectiveScope === 'diff' && session) {
      const diffRes = await getDiff({ workspaceId, sessionId });
      const changed = Array.isArray(diffRes?.files) ? diffRes.files : [];
      for (const f of changed.slice(0, 120)) {
        if (filesToScan.length >= 160) break;
        try {
          const safe = resolveInsideDir(realRoot, f.path);
          if (!fs.existsSync(safe.absPath)) continue;
          const st = fs.statSync(safe.absPath);
          if (st.isDirectory()) {
            walk(safe.absPath, 0);
          } else if (st.isFile()) {
            addFileSafe(safe.absPath);
          }
        } catch (err) {
          console.warn('[coding-ship-review] security audit path scan failed:', String(err?.message || err));
        }
      }
    } else {
      walk(realRoot, 0);
    }

    const report = runStaticSecurityAudit(filesToScan, { scope: effectiveScope });
    return { ...report, mode, sessionId: session?.sessionId || '' };
  };

  const getBranchStack = async ({ workspaceId = 'default', sessionId = '', baseRef = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const ref = String(baseRef || s.baseRef || 'HEAD~5').trim();
    const layers = [];
    if (s.isGitWorktree) {
      const range = `${ref}..HEAD`;
      let logRes = runGitSync(s.worktreeDir, ['log', '--format=%x1e%H%x1f%s%x1f%an%x1f%aI', '--numstat', '-n', '20', range]);
      if (!logRes.ok) {
        logRes = runGitSync(s.worktreeDir, ['log', '--format=%x1e%H%x1f%s%x1f%an%x1f%aI', '--numstat', '-n', '8']);
      }
      if (logRes.ok && logRes.stdout.trim()) {
        const blocks = logRes.stdout.split('\x1e').map(b => b.trim()).filter(Boolean);
        blocks.forEach((blk, idx) => {
          const lines = blk.split(/\r?\n/);
          const [sha = '', subject = '', author = '', date = ''] = (lines[0] || '').split('\x1f');
          let filesChanged = 0;
          let insertions = 0;
          let deletions = 0;
          for (const statLine of lines.slice(1)) {
            const parts = statLine.trim().split('\t');
            if (parts.length < 3) continue;
            filesChanged += 1;
            insertions += Number(parts[0]) || 0;
            deletions += Number(parts[1]) || 0;
          }
          if (sha) {
            layers.push({
              index: idx + 1,
              sha: sha.trim(),
              shortSha: sha.trim().slice(0, 7),
              subject: subject.trim().slice(0, 160),
              author: author.trim().slice(0, 80),
              date: date.trim().slice(0, 48),
              filesChanged,
              insertions,
              deletions,
              isWorkingTree: false,
            });
          }
        });
      }
    }
    const diffRes = await getDiff({ workspaceId, sessionId });
    const dirtyFiles = Array.isArray(diffRes?.files) ? diffRes.files : [];
    if (dirtyFiles.length > 0) {
      layers.unshift({
        index: 0,
        sha: 'WORKING_TREE',
        shortSha: 'WORK',
        subject: `Uncommitted changes (${dirtyFiles.length} file(s))`,
        author: 'local',
        date: new Date().toISOString(),
        filesChanged: dirtyFiles.length,
        insertions: dirtyFiles.reduce((s0, f) => s0 + (Number(f.additions) || 0), 0),
        deletions: dirtyFiles.reduce((s0, f) => s0 + (Number(f.deletions) || 0), 0),
        isWorkingTree: true,
      });
    }
    const comments = Array.isArray(s.reviewComments) ? s.reviewComments : [];
    return {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      baseRef: ref,
      layers,
      dirtyFilesCount: dirtyFiles.length,
      reviewComments: comments,
    };
  };

  const listInlineReviewComments = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    return {
      ok: true,
      sessionId: chk.session.sessionId,
      comments: Array.isArray(chk.session.reviewComments) ? chk.session.reviewComments : [],
    };
  };

  const addInlineReviewComment = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    line = 1,
    severity = 'suggestion',
    body = '',
    layerSha = '',
    author = 'reviewer',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const built = buildInlineReviewComment({ path: relPath, line, severity, body, layerSha, author });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    if (!Array.isArray(chk.session.reviewComments)) chk.session.reviewComments = [];
    chk.session.reviewComments.push(built.comment);
    if (chk.session.reviewComments.length > 100) {
      chk.session.reviewComments = chk.session.reviewComments.slice(-100);
    }
    persistCodingState();
    return { ok: true, comment: built.comment, total: chk.session.reviewComments.length };
  };

  const clearInlineReviewComments = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    chk.session.reviewComments = [];
    persistCodingState();
    return { ok: true, total: 0 };
  };

  const probeDevServerBoundary = async ({
    workspaceId = 'default',
    sessionId = '',
    devServerUrl = '',
    boundary = 'ship',
    changedFiles = null,
    consoleErrors = [],
    needsVisualConfirmation = false,
    force = false,
    timeoutMs = 6_000,
    fetchFn = globalThis.fetch,
    visualPreviewFn = null,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    let effectiveChanged = Array.isArray(changedFiles) ? changedFiles : null;
    if (!effectiveChanged) {
      const fromSet = s.modifiedFiles ? Array.from(s.modifiedFiles) : [];
      const diffRes = runGitSync(s.worktreeDir, ['diff', '--name-only', s.baseRef || 'HEAD']);
      const fromGit = diffRes.ok
        ? String(diffRes.stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
        : [];
      effectiveChanged = Array.from(new Set([...fromSet, ...fromGit]));
    }

    const boundaryResult = evaluatePreviewProbeBoundary({
      boundary,
      changedFiles: effectiveChanged,
      force: Boolean(force),
    });
    if (!boundaryResult.shouldProbe) {
      return {
        ok: true,
        skipped: true,
        sessionId: s.sessionId,
        boundary: boundaryResult,
        deterministic: null,
        escalation: { escalate: false, reason: boundaryResult.reason },
        visualPreview: null,
        screenshotEscalated: false,
        summary: `[DEV-PROBE SKIPPED] ${boundaryResult.reason} (boundary=${boundaryResult.boundary}, uiFiles=${boundaryResult.uiFiles.length})`,
      };
    }

    const urlCheck = validateLocalDevServerUrl(devServerUrl);
    if (!urlCheck.ok) {
      return {
        ok: false,
        status: 400,
        skipped: false,
        sessionId: s.sessionId,
        boundary: boundaryResult,
        error: urlCheck.error,
        screenshotEscalated: false,
      };
    }

    const t0 = Date.now();
    const clampedTimeout = Math.max(500, Math.min(20_000, Number(timeoutMs) || 6_000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), clampedTimeout);
    let httpStatus = 0;
    let htmlBody = '';
    let fetchError = '';
    try {
      const res = await fetchFn(urlCheck.url, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' },
      });
      httpStatus = Number(res?.status || 0);
      const rawText = await res.text();
      htmlBody = rawText.length > 512 * 1024 ? rawText.slice(0, 512 * 1024) : rawText;
    } catch (err) {
      fetchError = String(err?.message || 'Failed to reach local dev server');
    } finally {
      clearTimeout(timer);
    }

    const extraErrors = (Array.isArray(consoleErrors) ? consoleErrors : [])
      .map(e => String(e || '').trim())
      .filter(Boolean);
    if (fetchError) extraErrors.unshift(`Dev-server probe fetch failed: ${fetchError}`);

    const deterministic = extractDeterministicDomProbeFromHtml(htmlBody, {
      httpStatus,
      url: urlCheck.url,
      consoleErrors: extraErrors,
    });
    deterministic.durationMs = Date.now() - t0;

    const escalation = decideVisualScreenshotEscalation({
      boundaryResult,
      deterministicProbe: deterministic,
      needsVisualConfirmation: Boolean(needsVisualConfirmation),
    });

    let visualPreview = null;
    if (escalation.escalate) {
      try {
        const previewRunner = typeof visualPreviewFn === 'function'
          ? visualPreviewFn
          : async ({ url, timeoutMs: pTimeout }) => {
              const mod = await import('../server-browser.mjs');
              return mod.runWebVisualPreview(
                { url, timeoutMs: pTimeout, allowHttpFallback: false },
                { allowLoopbackForTest: true }
              );
            };
        const shotRes = await previewRunner({
          url: urlCheck.url,
          timeoutMs: Math.min(clampedTimeout * 2, 15_000),
        });
        visualPreview = {
          ok: Boolean(shotRes?.ok),
          runner: String(shotRes?.runner || 'playwright'),
          chromiumUnavailable: Boolean(shotRes?.chromiumUnavailable),
          hasScreenshot: Boolean(shotRes?.screenshotDataUrl),
          screenshotDataUrl: String(shotRes?.screenshotDataUrl || ''),
          interactiveCount: Array.isArray(shotRes?.interactiveElements) ? shotRes.interactiveElements.length : 0,
          ...(shotRes?.error ? { error: String(shotRes.error) } : {}),
        };
      } catch (err) {
        visualPreview = {
          ok: false,
          runner: 'error',
          chromiumUnavailable: false,
          hasScreenshot: false,
          screenshotDataUrl: '',
          interactiveCount: 0,
          error: String(err?.message || 'Playwright screenshot escalation failed'),
        };
      }
    }

    const screenshotEscalated = Boolean(escalation.escalate);
    return {
      ok: Boolean(deterministic.ok),
      skipped: false,
      sessionId: s.sessionId,
      boundary: boundaryResult,
      deterministic,
      escalation,
      visualPreview,
      screenshotEscalated,
      summary: screenshotEscalated
        ? `${deterministic.summary} · escalated to Playwright screenshot (${escalation.reason})`
        : `${deterministic.summary} · screenshot skipped (${escalation.reason})`,
    };
  };

  const runShipChecks = async ({
    workspaceId = 'default',
    sessionId = '',
    baseRef = '',
    runTests = false,
    testCommand = 'npm test',
    devServerUrl = '',
    needsVisualConfirmation = false,
    commitMessage = '',
    prTitle = '',
    prBody = '',
    lintPassed = undefined,
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'internal_ship',
    findings = [],
    hypotheses = [],
    rejectedPatches = [],
    buildCommands = [],
    flakyTests = [],
    gotchas = [],
    rootCause = '',
    skipStratumWriteback = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const diag = await runDiagnostics({ workspaceId, sessionId });
    const security = await runSecurityAudit({ workspaceId, sessionId, scope: 'diff' });
    const stack = await getBranchStack({ workspaceId, sessionId, baseRef });
    let testRun = { ok: false, exitCode: 0, command: '', skipped: true };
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
          stdoutTail: String(res.stdout || '').slice(-1200),
          stderrTail: String(res.stderr || '').slice(-1200),
        };
      }
    }
    const repoPolicies = evaluateSessionRepoPolicies(s, {
      commitMessage,
      prTitle,
      prBody,
      diagnostics: diag,
      testRun,
      lintPassed,
    });
    const previewProbe = devServerUrl
      ? await probeDevServerBoundary({
          workspaceId,
          sessionId,
          devServerUrl,
          boundary: 'ship',
          needsVisualConfirmation,
        })
      : null;
    let dra = null;
    try {
      const shipDiff = await getDiff({ workspaceId, sessionId });
      const shipPatchInfo = truncatePatchWithNotice(String(shipDiff?.patch || ''), DEFAULT_MAX_PATCH_BYTES);
      dra = analyzeDeltaResidue(shipPatchInfo.patch, {
        originalRequest: String(prTitle || prBody || s.title || '').trim(),
        targetFiles: Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : [],
      });
    } catch (err) {
      console.warn('[coding-ship-review] ship delta residue analysis failed:', String(err?.message || err));
    }
    const checklist = buildShipChecklistSummary({
      diagnostics: diag,
      security,
      stackLayers: stack.layers || [],
      dirtyFilesCount: stack.dirtyFilesCount || 0,
      testRun,
      policyReport: repoPolicies,
      ...(dra ? { draFlaggedHunks: dra.flaggedHunks, draSummary: dra.summary } : {}),
    });

    let assayEvidence = getAssayVerificationStatus(s.assayLedger);
    try {
      refreshSessionAssayDecay(s);
      const shipBoundFiles = [];
      for (const p of Array.from(s.modifiedFiles || [])) {
        if (p && !shipBoundFiles.includes(p)) shipBoundFiles.push(p);
      }
      const shipStatusMap = parseGitStatusMap(s.worktreeDir);
      for (const p of shipStatusMap.keys()) {
        if (p && !shipBoundFiles.includes(p)) shipBoundFiles.push(p);
      }
      const planTargets = Array.isArray(s.editPlan?.targetFiles)
        ? s.editPlan.targetFiles
        : Array.isArray(s.activePlan?.targetFiles)
          ? s.activePlan.targetFiles
          : [];
      for (const p of planTargets) {
        if (p && !shipBoundFiles.includes(p)) shipBoundFiles.push(p);
      }
      const shipAssayChecks = [
        {
          kind: 'diagnostics',
          command: 'diagnostics',
          passed: Boolean(diag?.ok && Number(diag?.errorCount || 0) === 0),
          summary: `${Number(diag?.errorCount || 0)} error(s), ${Number(diag?.warningCount || 0)} warning(s)`,
        },
        {
          kind: 'security',
          command: 'security:diff',
          passed: security?.passed !== false,
          summary: String(security?.summary || (security?.passed !== false ? 'security passed' : 'security failed')),
        },
      ];
      if (dra) {
        shipAssayChecks.push({
          kind: 'dra',
          command: 'dra:diff',
          passed: Number(dra.flaggedHunks || 0) === 0,
          summary: String(dra.summary || `${Number(dra.flaggedHunks || 0)} flagged hunk(s)`),
        });
      }
      if (!testRun.skipped) {
        shipAssayChecks.push({
          kind: 'tests',
          command: String(testRun.command || 'npm test'),
          passed: Boolean(testRun.ok),
          summary: testRun.ok ? `passed (${testRun.command})` : `failed exit ${testRun.exitCode} (${testRun.command})`,
        });
      }
      assayEvidence = recordSessionAssayChecks(s, shipAssayChecks, shipBoundFiles);
      persistCodingState();
    } catch (err) {
      console.warn(`[coding-ship-review] Assay check persistence failed for session ${s.sessionId}:`, String(err?.message || err));
    }

    // Phase 2: Write verified findings back to Stratum ONLY after passing /ship checks
    // and passing RAC-lineage provenance gating (never writing tainted web/MCP text to L1).
    let stratumUpdate = null;
    if (!skipStratumWriteback && checklist?.readyToShip) {
      try {
        const ref = refreshStratumMemory({
          workspaceId,
          sessionId: s.sessionId,
          maxCommits: 40,
          buildSymbols: false,
        });
        const store = ref?.ok ? ref.store : loadStratumStore(workspaceId, s.repoRoot || s.worktreeDir);
        const headCommit = ref?.headCommit || getGitHeadCommit(s.worktreeDir) || getGitHeadCommit(s.repoRoot);
        const changedFilesSet = new Set(Array.from(s.modifiedFiles || []));
        const statusMap = parseGitStatusMap(s.worktreeDir);
        for (const p of statusMap.keys()) changedFilesSet.add(p);
        const changedFiles = Array.from(changedFilesSet);

        const derived = buildShipStratumPayload({
          sessionId: s.sessionId,
          branch: s.branch,
          title: prTitle || s.title,
          commitHash: headCommit,
          changedFiles,
          editPlan: s.editPlan || null,
          recentFailures: s.recentFailures || [],
          diagnostics: diag,
          security,
          testRun,
          checklist,
          findings,
          hypotheses: [...(Array.isArray(s.attemptedHypotheses) ? s.attemptedHypotheses : []), ...(Array.isArray(hypotheses) ? hypotheses : [])],
          rejectedPatches: [...(Array.isArray(s.rejectedPatches) ? s.rejectedPatches : []), ...(Array.isArray(rejectedPatches) ? rejectedPatches : [])],
          buildCommands,
          flakyTests,
          gotchas,
          rootCause,
        });

        let l1Added = 0;
        let l1Updated = 0;
        let l1Blocked = 0;
        const blockedReasons = [];
        let anyTaintedBlock = Boolean(tainted || (Array.isArray(taintedReasons) && taintedReasons.length > 0));

        for (const cand of derived.l1Candidates) {
          const gate = evaluateStratumL1ProvenanceGate({
            title: cand.title,
            content: cand.content,
            command: cand.command,
            source,
            verifiedBy: 'ship_check',
            tainted: Boolean(tainted),
            taintedReasons,
            racState,
            sessionId: s.sessionId,
            workspaceId,
          });
          if (!gate.allowed) {
            anyTaintedBlock = true;
            l1Blocked += 1;
            blockedReasons.push(gate.reason);
          }
          const res = upsertStratumL1Note(
            store,
            {
              ...cand,
              pinnedCommit: headCommit,
              verifiedBy: 'ship_check',
              source,
            },
            gate
          );
          if (res.action === 'added') l1Added += 1;
          else if (res.action === 'updated') l1Updated += 1;
        }

        // Re-verify stale L1 notes touching changed files ONLY under a clean passing RAC provenance gate
        const reverifyGate = evaluateStratumL1ProvenanceGate({
          title: prTitle || s.title,
          content: 'Passing /ship check re-verification',
          source,
          verifiedBy: 'ship_reverify',
          tainted: Boolean(tainted),
          taintedReasons,
          racState,
          sessionId: s.sessionId,
          workspaceId,
        });
        const reverifyRes = reverifyStaleStratumL1Notes(
          store,
          changedFiles,
          headCommit,
          reverifyGate
        );
        if (reverifyRes.skippedUntrusted && store.l1Notes.some(n => n.stale && n.files.some(f => changedFiles.includes(f)))) {
          anyTaintedBlock = true;
        }

        const l2Entry = appendStratumL2LedgerEntry(store, {
          ...derived.l2Entry,
          tainted: anyTaintedBlock,
        });
        persistStratumStore(store);

        stratumUpdate = {
          updated: l1Added > 0 || l1Updated > 0 || reverifyRes.reverifiedIds.length > 0 || Boolean(l2Entry),
          headCommit,
          l1Added,
          l1Updated,
          l1Reverified: reverifyRes.reverifiedIds.length,
          l1Blocked,
          blockedReasons: blockedReasons.slice(0, 6),
          l2Recorded: true,
          l2EntryId: l2Entry.id,
          taintedBlocked: anyTaintedBlock,
        };
        emitSessionEvent(s.sessionId, {
          type: 'stratum_updated',
          sessionId: s.sessionId,
          ...stratumUpdate,
        });
      } catch (err) {
        console.warn('[coding-ship-review] Stratum memory update failed:', String(err?.message || err));
      }
    }

    let legoTrajectoryId = '';
    try {
      const shipDiffForTraj = await getDiff({ workspaceId, sessionId });
      const builder = createLegoRlTrajectoryBuilder({
        sessionId: s.sessionId,
        workspaceId,
        domainPackId: 'software-engineering',
        source: 'ship_check',
        promptText: prTitle || s.title || '',
      });
      builder.setFinalDiff({
        patch: String(shipDiffForTraj?.patch || ''),
        totalFiles: Number(shipDiffForTraj?.totalFiles || 0),
        additions: Number(shipDiffForTraj?.totalAdditions || 0),
        deletions: Number(shipDiffForTraj?.totalDeletions || 0),
        draFlaggedHunks: Number(dra?.flaggedHunks || 0),
        draChurnRatio: Number(dra?.churnRatio || 0),
      });
      const shipTestOutcome = {
        status: testRun.skipped ? 'skipped' : testRun.ok ? 'passed' : 'failed',
        command: String(testRun.command || ''),
        exitCode: testRun.skipped ? null : Number(testRun.exitCode ?? (testRun.ok ? 0 : 1)),
        diagnosticsPassed: Number(diag?.errorCount || 0) === 0,
        securityPassed: security?.passed !== false,
        draFlaggedHunks: dra ? Number(dra.flaggedHunks || 0) : null,
      };
      builder.recordToolStep({
        round: 0,
        stepSeq: 0,
        toolName: 'code_ship_check',
        accessLevel: 'read',
        args: { prTitle, runTests, testCommand },
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        toolResult: { readyToShip: Boolean(checklist?.readyToShip), testRun, diagErrorCount: Number(diag?.errorCount || 0) },
        testOutcome: shipTestOutcome,
      });
      const finalized = builder.finalize({
        completed: true,
        resolved: Boolean(checklist?.readyToShip),
        testOutcome: shipTestOutcome,
      });
      const rec = recordLegoRlTrajectory(finalized, { workspaceId });
      if (rec?.ok) legoTrajectoryId = rec.trajectoryId;
    } catch (err) {
      console.warn('[coding-ship-review] LEGO-RL trajectory recording failed:', String(err?.message || err));
    }

    return {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      checklist,
      diagnostics: diag,
      security,
      stack,
      testRun,
      repoPolicies,
      assayEvidence,
      ...(dra ? { dra } : {}),
      ...(s.lastVerification ? { lastVerification: s.lastVerification } : {}),
      ...(previewProbe ? { previewProbe } : {}),
      ...(stratumUpdate ? { stratumUpdate } : {}),
      ...(legoTrajectoryId ? { legoTrajectoryId } : {}),
    };
  };

  return {
    collectSessionDiffContext,
    evaluateSessionRepoPolicies,
    createPullRequestFromSession,
    runSecurityAudit,
    getBranchStack,
    listInlineReviewComments,
    addInlineReviewComment,
    clearInlineReviewComments,
    probeDevServerBoundary,
    runShipChecks,
  };
}
