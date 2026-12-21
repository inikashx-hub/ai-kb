/**
 * lib/coding-hooks-plugins.mjs
 *
 * Extracted cohesive lifecycle hooks (.hooks.json) and modular skills/plugins
 * subsystem (SKILL.md, plugin.json, skill-doctor, evalPlugin, safe git plugin
 * install, server:skill resolution) from server-coding.mjs (Step 8).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  HOOK_BLOCKING_EXIT_CODE,
  HOOK_EVENT_DESCRIPTIONS,
  diagnoseSkillsHealth,
  evaluateHookRunOutcome,
  evaluatePluginBundle,
  getHooksForEvent,
  isAutoFormatOrLintHook,
  isBlockingHookExitCode,
  normalizeHookEventName,
  parseGitPluginSpec,
  parseHooksConfigJson,
  parsePluginManifestJson,
  parseServerSkillCommand,
  parseSkillMarkdown,
  resolveServerSkillMatch,
  runBuiltinPreToolHook,
  summarizeBlockingHookFeedback,
} from '../web/lib/coding-session-core.mjs';

const PLUGIN_INSTALL_MAX_FILES = 250;
const PLUGIN_INSTALL_MAX_BYTES = 5 * 1024 * 1024;

export function createCodingHooksAndPluginsManager({
  resolveIntelRoot,
  resolveInsideDir,
  sanitizeRelPath,
  SKIP_DIRS,
  captureWorktreeSnapshot,
  listSnapshotChangedPaths,
  bumpWorktreeEpoch,
  persistCodingState,
  emitSessionEvent,
  runDiagnostics,
  runSecurityAudit,
}) {
  const loadHooksConfig = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, session, mode } = rootRes;
    let configExists = false;
    let parsed = parseHooksConfigJson('', '.hooks.json');
    try {
      const cfg = resolveInsideDir(rootDir, '.hooks.json');
      if (fs.existsSync(cfg.absPath) && !fs.lstatSync(cfg.absPath).isSymbolicLink() && fs.statSync(cfg.absPath).isFile()) {
        const st = fs.statSync(cfg.absPath);
        if (st.size <= 64 * 1024) {
          configExists = true;
          parsed = parseHooksConfigJson(fs.readFileSync(cfg.absPath, 'utf8'), '.hooks.json');
        }
      }
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Invalid .hooks.json path') };
    }
    const builtinDefaults = [
      { id: 'builtin-block-secrets', event: 'PreToolUse', matcher: 'code_write_file|code_edit_file|code_apply_patch', type: 'builtin', builtinId: 'block-secrets', timeoutMs: 1000, blocking: true, enabled: true, description: 'Block hardcoded secrets or private keys in file edits' },
      { id: 'builtin-block-traversal', event: 'PreToolUse', matcher: 'code_*', type: 'builtin', builtinId: 'block-traversal', timeoutMs: 1000, blocking: true, enabled: true, description: 'Enforce relative path confinement on tool arguments' },
    ];
    return {
      ok: parsed.ok,
      mode,
      sessionId: session?.sessionId || '',
      configExists,
      sourcePath: '.hooks.json',
      hooks: [...builtinDefaults, ...(parsed.hooks || [])],
      customHooks: parsed.hooks || [],
      builtinHooks: builtinDefaults,
      supportedEvents: Object.keys(HOOK_EVENT_DESCRIPTIONS),
      eventDescriptions: HOOK_EVENT_DESCRIPTIONS,
      blockingExitCode: HOOK_BLOCKING_EXIT_CODE,
      rejected: parsed.rejected || [],
      recentRuns: session && Array.isArray(session.hookRuns) ? session.hookRuns.slice(-20) : [],
      ...(parsed.error ? { error: parsed.error } : {}),
    };
  };

  const runHookCommandSafe = (realRoot, command, args = [], timeoutMs = 12_000, envExtra = {}) =>
    new Promise(resolve => {
      const started = Date.now();
      let stdout = '';
      let stderr = '';
      let finished = false;
      const done = payload => {
        if (finished) return;
        finished = true;
        resolve({ ...payload, durationMs: Date.now() - started });
      };
      try {
        const child = spawn(command, args, {
          cwd: realRoot,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            PATH: process.env.PATH || '',
            NODE_ENV: process.env.NODE_ENV || 'development',
            ...envExtra,
          },
        });
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch (err) {
            if (err?.code !== 'ESRCH') {
              console.warn('[coding-hooks-plugins] Failed to SIGKILL timed-out hook process:', String(err?.message || err));
            }
          }
          done({ ok: false, exitCode: 124, stdout, stderr: `${stderr}\nHook timed out after ${timeoutMs}ms`.trim() });
        }, Math.max(1000, Math.min(30_000, Number(timeoutMs) || 12_000)));
        child.stdout.on('data', d => { if (stdout.length < 4000) stdout += d.toString(); });
        child.stderr.on('data', d => { if (stderr.length < 4000) stderr += d.toString(); });
        child.on('error', err => {
          clearTimeout(timer);
          done({ ok: false, exitCode: 127, stdout, stderr: String(err?.message || 'spawn error') });
        });
        child.on('close', code => {
          clearTimeout(timer);
          const exitCode = Number(code ?? 1);
          done({ ok: exitCode === 0, exitCode, stdout, stderr });
        });
      } catch (err) {
        done({ ok: false, exitCode: 127, stdout: '', stderr: String(err?.message || 'hook error') });
      }
    });

  const runLifecycleHooks = async ({
    workspaceId = 'default',
    sessionId = '',
    event = 'PreToolUse',
    toolName = '',
    args = {},
    context = {},
  } = {}) => {
    const normEvent = normalizeHookEventName(event);
    if (!normEvent) return { ok: false, status: 400, error: `Unknown lifecycle hook event "${event}".` };
    const cfgRes = loadHooksConfig({ workspaceId, sessionId });
    if (!cfgRes.ok) return cfgRes;
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const realRoot = fs.realpathSync(rootRes.rootDir);
    const ctxObj = context && typeof context === 'object' ? context : {};

    const matching = getHooksForEvent({ ok: true, sourcePath: '.hooks.json', hooks: cfgRes.hooks, rejected: [] }, normEvent, toolName);
    const results = [];
    let anyFormattedFiles = false;
    for (const hook of matching) {
      const t0 = Date.now();
      if (hook.type === 'builtin') {
        if (hook.builtinId === 'diagnostics' && rootRes.session) {
          const d = await runDiagnostics({ workspaceId, sessionId: rootRes.session.sessionId });
          const errCount = Number(d?.errorCount || 0);
          results.push({
            hookId: hook.id,
            event: normEvent,
            type: 'builtin',
            ok: errCount === 0,
            blocked: Boolean(hook.blocking && errCount > 0),
            blockingExitCode: false,
            exitCode: errCount === 0 ? 0 : 1,
            durationMs: Date.now() - t0,
            summary: `Diagnostics: ${errCount} error(s), ${Number(d?.warningCount || 0)} warning(s).`,
          });
        } else if (hook.builtinId === 'security-audit') {
          const sec = await runSecurityAudit({ workspaceId, sessionId: rootRes.session?.sessionId || '', scope: rootRes.session ? 'diff' : 'repo' });
          results.push({
            hookId: hook.id,
            event: normEvent,
            type: 'builtin',
            ok: Boolean(sec?.passed),
            blocked: Boolean(hook.blocking && !sec?.passed),
            blockingExitCode: false,
            exitCode: sec?.passed ? 0 : 1,
            durationMs: Date.now() - t0,
            summary: sec?.summary || 'Security audit completed.',
          });
        } else {
          const bRes = runBuiltinPreToolHook(hook.builtinId || 'block-secrets', { toolName, args });
          results.push({
            hookId: hook.id,
            event: normEvent,
            type: 'builtin',
            ok: bRes.ok,
            blocked: Boolean(hook.blocking && bRes.blocked),
            blockingExitCode: false,
            exitCode: bRes.ok ? 0 : 1,
            durationMs: Date.now() - t0,
            summary: bRes.summary,
          });
        }
      } else if (hook.type === 'command' && hook.command) {
        const trackFormatDelta = Boolean(
          rootRes.session &&
          normEvent === 'PostToolUse' &&
          isAutoFormatOrLintHook(hook)
        );
        const preSnap = trackFormatDelta ? captureWorktreeSnapshot(rootRes.session.worktreeDir) : null;
        const execRes = await runHookCommandSafe(realRoot, hook.command, hook.args || [], hook.timeoutMs, {
          HOOK_EVENT: normEvent,
          HOOK_TOOL_NAME: String(toolName || ''),
          HOOK_SESSION_ID: String(rootRes.session?.sessionId || ''),
          HOOK_BLOCKING_EXIT_CODE: String(HOOK_BLOCKING_EXIT_CODE),
          ...(ctxObj.subagentName ? { HOOK_SUBAGENT_NAME: String(ctxObj.subagentName).slice(0, 80) } : {}),
          ...(ctxObj.taskId ? { HOOK_TASK_ID: String(ctxObj.taskId).slice(0, 80) } : {}),
          ...(ctxObj.targetPath ? { HOOK_TARGET_PATH: String(ctxObj.targetPath).slice(0, 240) } : {}),
          ...(ctxObj.stage ? { HOOK_STAGE: String(ctxObj.stage).slice(0, 64) } : {}),
        });
        let formattedPaths = [];
        if (trackFormatDelta && preSnap?.ok) {
          const delta = listSnapshotChangedPaths(rootRes.session.worktreeDir, preSnap);
          if (delta.ok && delta.changed && Array.isArray(delta.paths) && delta.paths.length > 0) {
            formattedPaths = delta.paths.slice(0, 40);
            anyFormattedFiles = true;
            if (!rootRes.session.modifiedFiles) rootRes.session.modifiedFiles = new Set();
            for (const fp of formattedPaths) rootRes.session.modifiedFiles.add(fp);
          }
        }
        const exitCodeBlocked = isBlockingHookExitCode(execRes.exitCode);
        const blocked = Boolean(exitCodeBlocked || (hook.blocking && !execRes.ok));
        const snippet = String(execRes.stderr || execRes.stdout || '').trim().slice(0, 400);
        const summary = execRes.ok
          ? formattedPaths.length
            ? `Auto-formatted ${formattedPaths.length} file(s) (${execRes.durationMs}ms)`
            : `Exited 0 (${execRes.durationMs}ms)`
          : exitCodeBlocked
            ? `Blocked (exit ${HOOK_BLOCKING_EXIT_CODE}, ${execRes.durationMs}ms)${snippet ? `: ${snippet.slice(0, 140)}` : ''}`
            : `Exited ${execRes.exitCode} (${execRes.durationMs}ms)`;
        results.push({
          hookId: hook.id,
          event: normEvent,
          type: 'command',
          category: hook.category || (trackFormatDelta ? 'format' : 'lifecycle'),
          ok: execRes.ok,
          blocked,
          blockingExitCode: exitCodeBlocked,
          exitCode: execRes.exitCode,
          durationMs: execRes.durationMs,
          summary,
          ...(formattedPaths.length ? { formattedPaths } : {}),
          ...(snippet ? { output: snippet } : {}),
        });
      }
    }

    const outcome = evaluateHookRunOutcome(normEvent, results);
    const blockingFeedback = summarizeBlockingHookFeedback(outcome);
    let worktreeEpoch = rootRes.session ? Math.max(0, Number(rootRes.session.worktreeEpoch) || 0) : 0;
    if (rootRes.session) {
      if (anyFormattedFiles) {
        worktreeEpoch = bumpWorktreeEpoch(rootRes.session, 'post_tool_format_hook');
        for (const fp of outcome.formattedPaths) {
          emitSessionEvent(rootRes.session.sessionId, {
            type: 'file_changed',
            sessionId: rootRes.session.sessionId,
            path: fp,
            op: 'format',
            worktreeEpoch,
          });
        }
      }
      if (!Array.isArray(rootRes.session.hookRuns)) rootRes.session.hookRuns = [];
      rootRes.session.hookRuns.push({
        event: normEvent,
        toolName: String(toolName || ''),
        blocked: outcome.blocked,
        blockingExitCodeCount: outcome.blockingExitCodeCount,
        passedCount: outcome.passedCount,
        totalCount: outcome.totalCount,
        ...(outcome.formattedPaths.length ? { formattedPaths: outcome.formattedPaths } : {}),
        at: new Date().toISOString(),
        results,
      });
      if (rootRes.session.hookRuns.length > 40) {
        rootRes.session.hookRuns = rootRes.session.hookRuns.slice(-40);
      }
      persistCodingState();
      if (outcome.blocked || outcome.formattedPaths.length) {
        emitSessionEvent(rootRes.session.sessionId, {
          type: 'lifecycle_hook',
          sessionId: rootRes.session.sessionId,
          event: normEvent,
          toolName: String(toolName || ''),
          blocked: outcome.blocked,
          blockingExitCodeCount: outcome.blockingExitCodeCount,
          formattedPaths: outcome.formattedPaths,
          worktreeEpoch,
        });
      }
    }
    return {
      ok: true,
      event: normEvent,
      toolName: String(toolName || ''),
      ...outcome,
      blockingFeedback,
      worktreeEpoch,
      results,
    };
  };

  const discoverSkillsAndPlugins = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, mode } = rootRes;
    const realRoot = fs.realpathSync(rootDir);
    const skills = [];
    const plugins = [];
    const seenPaths = new Set();

    const scanDir = (dir, depth = 0, scope = 'repo') => {
      if (depth > 4 || skills.length >= 80) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') {
          console.warn(`[coding-hooks-plugins] Failed listing directory ${dir}:`, String(err?.message || err));
        }
        return;
      }
      for (const ent of entries) {
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          scanDir(abs, depth + 1, scope);
        } else if (ent.isFile()) {
          const rel = path.relative(realRoot, abs).replace(/\\/g, '/');
          if (!rel || rel.startsWith('..') || seenPaths.has(rel)) continue;
          try {
            const st = fs.statSync(abs);
            if (st.size > 64 * 1024) continue;
            if (ent.name === 'SKILL.md') {
              seenPaths.add(rel);
              skills.push(parseSkillMarkdown(fs.readFileSync(abs, 'utf8'), rel, scope));
            } else if (ent.name === 'plugin.json') {
              seenPaths.add(rel);
              plugins.push(parsePluginManifestJson(fs.readFileSync(abs, 'utf8'), rel));
            }
          } catch (err) {
            console.warn(`[coding-hooks-plugins] Failed scanning plugin entry ${rel}:`, String(err?.message || err));
          }
        }
      }
    };

    const candidateDirs = [
      { dir: '.claude/skills', scope: 'repo' },
      { dir: '.skills', scope: 'repo' },
      { dir: 'skills', scope: 'repo' },
      { dir: '.claude/plugins', scope: 'plugin' },
      { dir: '.plugins', scope: 'plugin' },
      { dir: 'plugins', scope: 'plugin' },
    ];
    for (const c of candidateDirs) {
      try {
        const safe = resolveInsideDir(realRoot, c.dir);
        if (fs.existsSync(safe.absPath) && !fs.lstatSync(safe.absPath).isSymbolicLink() && fs.statSync(safe.absPath).isDirectory()) {
          scanDir(safe.absPath, 0, c.scope);
        }
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-hooks-plugins] Failed resolving plugin directory ${c.dir}:`, String(err?.message || err));
        }
      }
    }

    return { ok: true, mode, skills, plugins };
  };

  const loadSkillContent = ({ workspaceId = 'default', sessionId = '', path: relPath = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const clean = sanitizeRelPath(relPath);
    if (!clean || !clean.endsWith('SKILL.md')) {
      return { ok: false, status: 400, error: 'Only valid relative SKILL.md paths can be loaded.' };
    }
    try {
      const realRoot = fs.realpathSync(rootRes.rootDir);
      const safe = resolveInsideDir(realRoot, clean);
      if (!fs.existsSync(safe.absPath) || fs.lstatSync(safe.absPath).isSymbolicLink() || !fs.statSync(safe.absPath).isFile()) {
        return { ok: false, status: 404, error: `Skill file not found: ${clean}` };
      }
      const st = fs.statSync(safe.absPath);
      if (st.size > 64 * 1024) {
        return { ok: false, status: 400, error: 'Skill file exceeds 64 KB safety cap.' };
      }
      const content = fs.readFileSync(safe.absPath, 'utf8');
      const parsed = parseSkillMarkdown(content, safe.relPath, 'repo');
      return { ok: true, skill: parsed, content };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to read SKILL.md') };
    }
  };

  const runSkillDoctor = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const disc = discoverSkillsAndPlugins({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const report = diagnoseSkillsHealth(disc.skills || []);
    return { ...report, mode: disc.mode, pluginsCount: (disc.plugins || []).length };
  };

  const evalPlugin = ({ workspaceId = 'default', sessionId = '', pluginPath = '' } = {}) => {
    const disc = discoverSkillsAndPlugins({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const plugins = disc.plugins || [];
    const target = pluginPath
      ? plugins.find(p => p.sourcePath === sanitizeRelPath(pluginPath))
      : plugins[0];
    if (!target) {
      return {
        ok: false,
        status: 404,
        error: plugins.length === 0
          ? 'No plugin.json manifests discovered in .claude/plugins/, .plugins/, or plugins/.'
          : `Plugin manifest not found: ${pluginPath}`,
      };
    }
    let hooksValid = true;
    if (target.hooksPath) {
      const rootRes = resolveIntelRoot(workspaceId, sessionId);
      if (rootRes.ok) {
        try {
          const safe = resolveInsideDir(rootRes.rootDir, target.hooksPath);
          if (!fs.existsSync(safe.absPath)) hooksValid = false;
          else hooksValid = parseHooksConfigJson(fs.readFileSync(safe.absPath, 'utf8'), target.hooksPath).ok;
        } catch (err) {
          console.warn(`[coding-hooks-plugins] Failed validating plugin hooks ${target.hooksPath}:`, String(err?.message || err));
          hooksValid = false;
        }
      }
    }
    const report = evaluatePluginBundle(target, disc.skills || [], hooksValid);
    return { ...report, pluginPath: target.sourcePath };
  };

  const installGitPlugin = async ({
    workspaceId = 'default',
    sessionId = '',
    spec = '',
    ref = '',
    allowNetwork = true,
    cloneFn = null,
  } = {}) => {
    const parsed = parseGitPluginSpec(spec, ref);
    if (!parsed.ok) {
      return { ok: false, status: 400, error: parsed.error };
    }
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const realRoot = fs.realpathSync(rootRes.rootDir);

    let pluginsParent;
    let targetDir;
    try {
      const safePlugins = resolveInsideDir(realRoot, '.claude/plugins');
      pluginsParent = safePlugins.absPath;
      const safeTarget = resolveInsideDir(realRoot, `.claude/plugins/${parsed.pluginDirName}`);
      targetDir = safeTarget.absPath;
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Invalid plugin install destination.') };
    }

    const claudeDir = path.join(realRoot, '.claude');
    if (fs.existsSync(claudeDir) && fs.lstatSync(claudeDir).isSymbolicLink()) {
      return { ok: false, status: 400, error: 'Refusing to install plugin through symlinked .claude directory.' };
    }
    if (fs.existsSync(pluginsParent) && fs.lstatSync(pluginsParent).isSymbolicLink()) {
      return { ok: false, status: 400, error: 'Refusing to install plugin through symlinked .claude/plugins directory.' };
    }
    fs.mkdirSync(pluginsParent, { recursive: true });
    const realPluginsParent = fs.realpathSync(pluginsParent);
    if (!realPluginsParent.startsWith(realRoot + path.sep)) {
      return { ok: false, status: 400, error: 'Plugin directory escapes workspace root.' };
    }

    const stagingDir = path.join(realPluginsParent, `.staging-${crypto.randomBytes(6).toString('hex')}`);
    try {
      if (typeof cloneFn === 'function') {
        fs.mkdirSync(stagingDir, { recursive: true });
        await cloneFn({
          cloneUrl: parsed.cloneUrl,
          ref: parsed.ref,
          targetDir: stagingDir,
          spec: parsed,
        });
      } else {
        if (!allowNetwork) {
          return { ok: false, status: 403, error: 'Network access is disabled for git plugin install.' };
        }
        const args = ['clone', '--depth', '1'];
        if (parsed.ref) args.push('--branch', parsed.ref);
        args.push('--', parsed.cloneUrl, stagingDir);
        const res = spawnSync('git', args, {
          shell: false,
          timeout: 45_000,
          maxBuffer: 2 * 1024 * 1024,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH || '/usr/bin:/bin',
            HOME: os.tmpdir(),
            GIT_TERMINAL_PROMPT: '0',
            GIT_ASKPASS: 'echo',
            LANG: 'C.UTF-8',
          },
        });
        if (res.error) {
          return { ok: false, status: 500, error: `Git clone failed: ${String(res.error.message || res.error)}` };
        }
        if (res.status !== 0) {
          const detail = String(res.stderr || res.stdout || '').trim().slice(0, 240);
          return { ok: false, status: 400, error: detail ? `Git clone failed: ${detail}` : `Git clone exited with status ${res.status}.` };
        }
      }

      fs.rmSync(path.join(stagingDir, '.git'), { recursive: true, force: true });
      const realStaging = fs.realpathSync(stagingDir);
      if (!realStaging.startsWith(realPluginsParent + path.sep)) {
        return { ok: false, status: 400, error: 'Staged plugin directory escapes plugin root.' };
      }

      let fileCount = 0;
      let totalBytes = 0;
      let manifestRaw = null;
      let manifestRel = 'plugin.json';
      const skillEntries = [];

      const validateTree = dir => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of entries) {
          const abs = path.join(dir, ent.name);
          const lst = fs.lstatSync(abs);
          if (lst.isSymbolicLink()) {
            throw new Error(`Rejected symlink inside plugin package: ${ent.name}`);
          }
          const resolved = fs.realpathSync(abs);
          if (!resolved.startsWith(realStaging + path.sep)) {
            throw new Error(`Rejected path escaping plugin directory: ${ent.name}`);
          }
          if (lst.isDirectory()) {
            validateTree(abs);
          } else if (lst.isFile()) {
            fileCount += 1;
            totalBytes += lst.size;
            if (fileCount > PLUGIN_INSTALL_MAX_FILES) {
              throw new Error(`Plugin exceeds maximum file count (${PLUGIN_INSTALL_MAX_FILES}).`);
            }
            if (totalBytes > PLUGIN_INSTALL_MAX_BYTES) {
              throw new Error(`Plugin exceeds maximum size cap (${PLUGIN_INSTALL_MAX_BYTES} bytes).`);
            }
            const relInside = path.relative(realStaging, abs).replace(/\\/g, '/');
            if (ent.name === 'plugin.json' && manifestRaw === null && relInside === 'plugin.json') {
              if (lst.size > 64 * 1024) throw new Error('plugin.json exceeds 64 KB cap.');
              manifestRaw = fs.readFileSync(abs, 'utf8');
              manifestRel = `.claude/plugins/${parsed.pluginDirName}/${relInside}`;
            } else if (ent.name === 'SKILL.md') {
              if (lst.size > 64 * 1024) throw new Error(`SKILL.md exceeds 64 KB cap: ${relInside}`);
              const raw = fs.readFileSync(abs, 'utf8');
              const relSkill = `.claude/plugins/${parsed.pluginDirName}/${relInside}`;
              skillEntries.push(parseSkillMarkdown(raw, relSkill, 'plugin'));
            }
          }
        }
      };

      try {
        validateTree(realStaging);
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Plugin safety validation failed.') };
      }

      if (manifestRaw === null && skillEntries.length === 0) {
        return { ok: false, status: 400, error: 'Repository does not contain a plugin.json manifest or any SKILL.md file.' };
      }

      let manifest = null;
      if (manifestRaw !== null) {
        manifest = parsePluginManifestJson(manifestRaw, manifestRel);
        if (!manifest.ok) {
          return { ok: false, status: 400, error: `Invalid plugin.json: ${manifest.error}` };
        }
        if (Array.isArray(manifest.rejected) && manifest.rejected.length > 0) {
          return { ok: false, status: 400, error: `plugin.json contains disallowed skill path: ${manifest.rejected[0].path}` };
        }
      }

      if (fs.existsSync(targetDir) && fs.lstatSync(targetDir).isSymbolicLink()) {
        return { ok: false, status: 400, error: 'Existing plugin path is a symlink; refusing to overwrite.' };
      }
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, targetDir);

      let worktreeEpoch;
      if (rootRes.session) {
        worktreeEpoch = bumpWorktreeEpoch(rootRes.session, 'plugin_install');
      }

      return {
        ok: true,
        mode: rootRes.mode,
        spec: parsed.spec,
        owner: parsed.owner,
        repo: parsed.repo,
        ref: parsed.ref,
        cloneUrl: parsed.cloneUrl,
        pluginDir: `.claude/plugins/${parsed.pluginDirName}`,
        manifest,
        skills: skillEntries,
        fileCount,
        totalBytes,
        ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}),
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Plugin install failed.') };
    } finally {
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-hooks-plugins] Failed cleaning plugin staging dir ${stagingDir}:`, String(err?.message || err));
        }
      }
    }
  };

  const resolveServerSkill = ({ workspaceId = 'default', sessionId = '', command = '', mcpServers = [] } = {}) => {
    const parsedCmd = parseServerSkillCommand(command);
    if (!parsedCmd.ok) {
      return { ok: false, status: 400, error: parsedCmd.error };
    }
    const disc = discoverSkillsAndPlugins({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const match = resolveServerSkillMatch(parsedCmd, disc.skills || [], disc.plugins || [], mcpServers);
    if (!match.ok) return match;
    const loaded = loadSkillContent({ workspaceId, sessionId, path: match.skill.path });
    if (!loaded.ok) return loaded;
    return {
      ok: true,
      mode: disc.mode,
      command: match.command,
      server: match.server,
      skillName: match.skillName,
      args: match.args,
      skill: loaded.skill,
      content: loaded.content,
      plugin: match.plugin,
      mcpServer: match.mcpServer,
    };
  };

  return {
    loadHooksConfig,
    runLifecycleHooks,
    discoverSkillsAndPlugins,
    loadSkillContent,
    runSkillDoctor,
    evalPlugin,
    installGitPlugin,
    resolveServerSkill,
  };
}
