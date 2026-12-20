#!/usr/bin/env node
/**
 * bin/aikb-cli.mjs
 *
 * Standalone interactive coding-agent CLI for AI KB.
 * Runs directly inside any repository with zero daemon required — featuring
 * streaming diffs, inline approval prompts, session resume/fork, headless CI
 * mode (`aikb exec "<prompt>"`), and optional remote server mode (--origin).
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { createCliSessionStore } from '../lib/aikb-cli-store.mjs';
import {
  createApprovalController,
  formatUnifiedDiff,
  supportsColor,
} from '../lib/aikb-cli-ui.mjs';
import {
  createStandaloneCodingRuntime,
  DEFAULT_CLI_MODEL,
  runStandaloneAgentTurn,
} from '../lib/aikb-cli-agent.mjs';

export function parseCliArgs(argv = []) {
  const flags = {
    origin: String(process.env.AIKB_ORIGIN || 'http://localhost:3000').replace(/\/+$/, ''),
    explicitOrigin: false,
    remote: false,
    workspaceId: String(process.env.AIKB_WORKSPACE_ID || 'default').trim(),
    repoDir: process.cwd(),
    stateDir: '',
    model: String(process.env.AIKB_MODEL || DEFAULT_CLI_MODEL).trim(),
    thinkingLevel: '',
    mode: 'manual',
    target: 'cli',
    out: '',
    sessionId: '',
    maxTurns: 0,
    approved: false,
    yes: false,
    json: false,
    apply: false,
    noColor: false,
    atTurn: 0,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i] ?? '');
    if (a === '--origin' && argv[i + 1]) {
      flags.origin = String(argv[++i]).replace(/\/+$/, '');
      flags.explicitOrigin = true;
      flags.remote = true;
    } else if (a === '--remote') {
      flags.remote = true;
    } else if (a === '--workspace' && argv[i + 1]) {
      flags.workspaceId = String(argv[++i]).trim();
    } else if ((a === '--repo' || a === '--cwd') && argv[i + 1]) {
      flags.repoDir = path.resolve(String(argv[++i]));
    } else if (a === '--state-dir' && argv[i + 1]) {
      flags.stateDir = path.resolve(String(argv[++i]));
    } else if (a === '--model' && argv[i + 1]) {
      flags.model = String(argv[++i]).trim();
    } else if (a === '--thinking-level' && argv[i + 1]) {
      flags.thinkingLevel = String(argv[++i]).trim().toLowerCase();
    } else if (a === '--mode' && argv[i + 1]) {
      flags.mode = String(argv[++i]).trim();
    } else if (a === '--target' && argv[i + 1]) {
      flags.target = String(argv[++i]).trim();
    } else if (a === '--out' && argv[i + 1]) {
      flags.out = String(argv[++i]).trim();
    } else if (a === '--session' && argv[i + 1]) {
      flags.sessionId = String(argv[++i]).trim();
    } else if (a === '--max-turns' && argv[i + 1]) {
      flags.maxTurns = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    } else if (a === '--at-turn' && argv[i + 1]) {
      flags.atTurn = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    } else if (a === '--approved') {
      flags.approved = true;
    } else if (a === '--yes' || a === '-y') {
      flags.yes = true;
      flags.approved = true;
    } else if (a === '--json') {
      flags.json = true;
    } else if (a === '--apply') {
      flags.apply = true;
    } else if (a === '--no-color') {
      flags.noColor = true;
    } else {
      positional.push(a);
    }
  }
  const first = String(positional[0] || '').toLowerCase();
  const cmd = first || 'chat';
  return {
    cmd,
    args: positional.slice(first ? 1 : 0),
    flags,
  };
}

function validateOriginUrl(origin = '') {
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    throw new Error(`Invalid --origin URL: "${origin}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported origin protocol "${parsed.protocol}". Use http: or https:.`);
  }
  return parsed.origin;
}

async function apiRequest(origin, method, apiPath, body = null) {
  const safeOrigin = validateOriginUrl(origin);
  const url = `${safeOrigin}${apiPath}`;
  const headers = { Accept: 'application/json' };
  const token = String(process.env.AIKB_TOKEN || '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const resp = await fetch(url, {
    method,
    headers,
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
  return { status: resp.status, ok: resp.ok, data };
}

function printJson(obj, stream = process.stdout) {
  stream.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function printHelp(stream = process.stdout) {
  stream.write(
    [
      'AI KB Standalone Coding Agent CLI',
      '',
      'Standalone Commands (zero daemon required):',
      '  aikb                           Start interactive coding agent session in current repo',
      '  aikb chat                      Same as above',
      '  aikb exec "<prompt>"           Headless CI run against the repo (non-interactive)',
      '  aikb resume [sessionId]        Resume latest or specified local session',
      '  aikb fork <sessionId> [title]  Fork a local session with full history',
      '  aikb sessions                  List local standalone sessions',
      '  aikb diff [sessionId]          Show unified diff for a local session',
      '  aikb apply [sessionId]         Apply a session diff cleanly to the repo',
      '  aikb status                    Show local repo, state dir, and sandbox status',
      '  aikb diagnostics [sessionId]   Run TypeScript/syntax diagnostics on a session',
      '  aikb policy [mode]             Show or inspect permission mode',
      '',
      'Remote / Server Companion Commands (--remote or --origin <url>):',
      '  aikb teleport [sessionId]      Create a portable /teleport session handoff bundle',
      '  aikb resume <code|bundle.json> Resume a teleported bundle on a server',
      '  aikb ide-config <vscode|jb>    Emit VS Code or JetBrains integration manifest JSON',
      '  aikb exec --session <id> <cmd> Run a single command on a server session',
      '',
      'Interactive REPL Slash Commands:',
      '  /diff, /apply, /sessions, /resume <id>, /fork [title],',
      '  /mode [manual|accept_edits|auto_bypass], /model [id], /status, /help, /exit',
      '',
      'Flags:',
      '  --repo <dir>                   Target repository directory (default: cwd)',
      '  --state-dir <dir>              Local session store directory (default: <repo>/.aikb)',
      '  --model <id>                   Model ID (default: gemini-helium)',
      '  --thinking-level <lvl>         Thinking level (minimal|low|medium|high|xhigh)',
      '  --mode <mode>                  Approval mode: manual | accept_edits | auto_bypass',
      '  --yes, -y                      Auto-approve edits and commands (required for CI writes)',
      '  --apply                        Apply session diff back to repo after exec completes',
      '  --json                         Emit structured JSON output for CI pipelines',
      '  --max-turns <n>                Override agent round limit',
      '  --session <id>                 Target a specific session ID',
      '  --at-turn <n>                  Fork history up to turn N',
      '  --no-color                     Disable ANSI colors',
      '  --remote / --origin <url>      Talk to a remote AI KB HTTP server',
      '  --workspace <id>               Workspace ID (default: default)',
      '  --target <surface>             Teleport target: cli|vscode|jetbrains|desktop|web',
      '  --out <path>                   Write teleport bundle JSON to a local file',
      '',
    ].join('\n')
  );
}

function resolveSessionOrLatest(store, explicitId = '') {
  const targetId = String(explicitId || store.resolveLatestSessionId() || '').trim();
  if (!targetId) return null;
  return store.loadSession(targetId);
}

async function runInteractiveRepl({
  session,
  store,
  runtime,
  flags,
  output = process.stdout,
  stderr = process.stderr,
  input = process.stdin,
  generateTurn = null,
}) {
  const color = supportsColor({ color: !flags.noColor, stream: output });
  const isInteractive = Boolean(input.isTTY);
  const rl = readline.createInterface({ input, output, terminal: isInteractive });
  const approvalController = createApprovalController({
    mode: flags.yes ? 'auto_bypass' : flags.mode || session.mode || 'manual',
    yes: flags.yes,
    isInteractive,
    askLine: q => rl.question(q),
    output: stderr,
    color,
  });

  let current = session;
  output.write(
    `AI KB CLI · repo=${runtime.rootDir} · session=${current.sessionId} · model=${current.model} · mode=${approvalController.getMode()}\n`
  );
  output.write('Type a task, or /help for commands.\n\n');

  try {
    while (true) {
      let line = '';
      try {
        line = await rl.question('aikb> ');
      } catch (err) {
        if (err?.code === 'ERR_USE_AFTER_CLOSE' || err?.code === 'ABORT_ERR') break;
        throw err;
      }
      const trimmed = String(line || '').trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('/')) {
        const [slash, ...rest] = trimmed.slice(1).split(/\s+/);
        const argStr = rest.join(' ').trim();
        const op = String(slash || '').toLowerCase();

        if (op === 'exit' || op === 'quit' || op === 'q') {
          break;
        }
        if (op === 'help') {
          output.write(
            'Commands: /diff, /apply, /sessions, /resume <id>, /fork [title], /mode [manual|accept_edits|auto_bypass], /model [id], /status, /exit\n'
          );
          continue;
        }
        if (op === 'status') {
          output.write(
            `session=${current.sessionId} worktree=${current.worktreeSessionId || '(lazy)'} model=${current.model} mode=${approvalController.getMode()} turns=${current.turns.length} files=${current.filesChanged.length}\n`
          );
          continue;
        }
        if (op === 'mode') {
          if (argStr && ['manual', 'accept_edits', 'auto_bypass'].includes(argStr)) {
            approvalController.setMode(argStr);
            current.mode = argStr;
            store.saveSession(current);
          }
          output.write(`mode=${approvalController.getMode()}\n`);
          continue;
        }
        if (op === 'model') {
          if (argStr) {
            current.model = argStr;
            store.saveSession(current);
          }
          output.write(`model=${current.model}\n`);
          continue;
        }
        if (op === 'sessions') {
          const all = store.listSessions();
          if (all.length === 0) {
            output.write('No local sessions yet.\n');
          } else {
            for (const s of all) {
              const mark = s.sessionId === current.sessionId ? '*' : ' ';
              output.write(`${mark} ${s.sessionId} · ${s.turns}t · ${s.filesChanged}f · ${s.model} · ${s.title}\n`);
            }
          }
          continue;
        }
        if (op === 'resume') {
          const next = resolveSessionOrLatest(store, argStr);
          if (!next) {
            stderr.write(`Session not found: ${argStr || '(none)'}\n`);
          } else {
            current = next;
            output.write(`Resumed ${current.sessionId} (${current.turns.length} turns).\n`);
          }
          continue;
        }
        if (op === 'fork') {
          const forked = store.forkSession(current.sessionId, { title: argStr || '' });
          current = forked;
          output.write(`Forked into ${current.sessionId} (parent=${current.parentSessionId}, turns=${current.turns.length}).\n`);
          continue;
        }
        if (op === 'diff') {
          const wt = await runtime.ensureWorktreeSession(current);
          const diffRes = await runtime.manager.getDiff({
            workspaceId: current.workspaceId || 'local-cli',
            sessionId: wt.sessionId,
          });
          output.write(
            diffRes.patch
              ? formatUnifiedDiff(diffRes.patch, { color })
              : 'Clean worktree (no changes).\n'
          );
          continue;
        }
        if (op === 'apply') {
          const applied = await runtime.applySessionDiffToRepo(current);
          if (!applied.ok) {
            stderr.write(`${applied.error || 'Failed to apply diff'}\n`);
          } else if (!applied.applied) {
            output.write('No changes to apply.\n');
          } else {
            output.write(`Applied diff to ${runtime.rootDir} (${applied.files.length} file(s)).\n`);
          }
          continue;
        }
        output.write(`Unknown command /${op}. Type /help for options.\n`);
        continue;
      }

      try {
        const res = await runStandaloneAgentTurn({
          prompt: trimmed,
          session: current,
          store,
          runtime,
          approvalController,
          generateTurn,
          model: current.model,
          thinkingLevel: flags.thinkingLevel,
          maxTurns: flags.maxTurns,
          output,
          stderr,
          color,
          json: false,
        });
        if (res.filesChanged.length > 0) {
          output.write(
            `\n[diff] ${res.filesChanged.length} file(s) changed in worktree. Run /diff to review or /apply to apply.\n\n`
          );
        }
      } catch (err) {
        stderr.write(`Error: ${err?.message || String(err)}\n`);
      }
    }
  } finally {
    rl.close();
  }
  return 0;
}

async function runRemoteSubcommand(cmd, args, flags, output, stderr) {
  const wsQ = encodeURIComponent(flags.workspaceId);

  if (cmd === 'ide-config') {
    const ide = String(args[0] || 'vscode').toLowerCase() === 'jetbrains' ? 'jetbrains' : 'vscode';
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/ide-config?ide=${ide}&workspaceId=${wsQ}`);
    if (!res.ok) {
      stderr.write(`${res.data?.error || 'Failed to fetch IDE config'}\n`);
      return 1;
    }
    output.write(`${res.data.manifestJson}\n`);
    return 0;
  }

  if (cmd === 'status') {
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/sandbox/status?workspaceId=${wsQ}`);
    printJson(res.data, output);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'sessions') {
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/sessions?workspaceId=${wsQ}`);
    printJson(res.data, output);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'diff') {
    const sid = String(args[0] || flags.sessionId || '').trim();
    if (!sid) {
      stderr.write('Usage: aikb-cli --remote diff <sessionId>\n');
      return 1;
    }
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/sessions/${encodeURIComponent(sid)}/diff?workspaceId=${wsQ}`);
    if (!res.ok) {
      printJson(res.data, output);
      return 1;
    }
    output.write(`${res.data.patch || `Clean worktree (${res.data.totalFiles || 0} files)\n`}`);
    return 0;
  }

  if (cmd === 'diagnostics' || cmd === 'diag') {
    const sid = String(args[0] || flags.sessionId || '').trim();
    if (!sid) {
      stderr.write('Usage: aikb-cli --remote diagnostics <sessionId>\n');
      return 1;
    }
    const res = await apiRequest(flags.origin, 'POST', `/api/coding/sessions/${encodeURIComponent(sid)}/diagnostics`, {
      workspaceId: flags.workspaceId,
    });
    printJson(res.data, output);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'exec') {
    const sid = String(flags.sessionId || args[0] || '').trim();
    const restArgs = flags.sessionId ? args : args.slice(1);
    const execCmd = String(restArgs[0] || '').trim();
    const execArgs = restArgs.slice(1);
    if (!sid || !execCmd) {
      stderr.write('Usage: aikb-cli --remote exec <sessionId> <command> [args...]\n');
      return 1;
    }
    const res = await apiRequest(flags.origin, 'POST', `/api/coding/sessions/${encodeURIComponent(sid)}/exec`, {
      workspaceId: flags.workspaceId,
      command: execCmd,
      args: execArgs,
      approved: flags.approved,
      commandLine: [execCmd, ...execArgs].join(' '),
    });
    if (res.data?.stdout) output.write(res.data.stdout);
    if (res.data?.stderr) stderr.write(res.data.stderr);
    if (!res.ok) {
      stderr.write(`${res.data?.error || 'Command failed'}\n`);
      if (res.data?.requiresApproval) {
        stderr.write('Re-run with --approved to allow this command once.\n');
      }
      return res.data?.exitCode || 1;
    }
    return 0;
  }

  if (cmd === 'policy') {
    const mode = String(args[0] || '').trim();
    if (!mode) {
      const res = await apiRequest(flags.origin, 'GET', `/api/coding/security/policy?workspaceId=${wsQ}`);
      printJson(res.data, output);
      return res.ok ? 0 : 1;
    }
    const res = await apiRequest(flags.origin, 'POST', '/api/coding/security/policy', {
      workspaceId: flags.workspaceId,
      mode,
    });
    printJson(res.data, output);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'teleport') {
    const sid = String(args[0] || '').trim();
    const res = await apiRequest(flags.origin, 'POST', '/api/coding/teleport', {
      workspaceId: flags.workspaceId,
      sessionId: sid,
      sourceSurface: 'cli',
      targetSurface: flags.target,
    });
    if (res.ok && flags.out && res.data?.bundle) {
      const outPath = path.resolve(flags.out);
      fs.writeFileSync(outPath, JSON.stringify(res.data.bundle, null, 2), 'utf8');
      stderr.write(`Saved teleport bundle to ${outPath}\n`);
    }
    printJson(res.data, output);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'resume') {
    const ref = String(args[0] || '').trim();
    if (!ref) {
      stderr.write('Usage: aikb-cli --remote resume <handoffCode-or-bundle.json>\n');
      return 1;
    }
    let payload = { workspaceId: flags.workspaceId, code: ref };
    if (ref.endsWith('.json') && fs.existsSync(path.resolve(ref))) {
      payload = {
        workspaceId: flags.workspaceId,
        bundleJson: fs.readFileSync(path.resolve(ref), 'utf8'),
      };
    }
    const res = await apiRequest(flags.origin, 'POST', '/api/coding/resume', payload);
    printJson(res.data, output);
    return res.ok ? 0 : 1;
  }

  stderr.write(`Unknown remote command "${cmd}".\n`);
  return 1;
}

export async function runCli(
  argv = process.argv.slice(2),
  io = {}
) {
  const output = io.output || process.stdout;
  const stderr = io.stderr || process.stderr;
  const input = io.input || process.stdin;
  const generateTurn = io.generateTurn || null;

  const { cmd, args, flags } = parseCliArgs(argv);

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp(output);
    return 0;
  }

  const isRemoteTeleportOrIde =
    cmd === 'teleport' ||
    cmd === 'ide-config' ||
    (cmd === 'resume' && args[0] && (String(args[0]).startsWith('AIKB-') || String(args[0]).endsWith('.json')));

  if (flags.remote || isRemoteTeleportOrIde || (cmd === 'exec' && flags.sessionId && flags.explicitOrigin)) {
    return runRemoteSubcommand(cmd, args, flags, output, stderr);
  }

  const store = createCliSessionStore({
    repoDir: flags.repoDir,
    stateDir: flags.stateDir,
  });

  if (cmd === 'sessions') {
    const list = store.listSessions();
    if (flags.json) {
      printJson({ ok: true, sessions: list }, output);
    } else if (list.length === 0) {
      output.write('No local sessions found.\n');
    } else {
      for (const s of list) {
        output.write(`${s.sessionId} · ${s.turns}t · ${s.filesChanged}f · ${s.model} · ${s.title}\n`);
      }
    }
    return 0;
  }

  if (cmd === 'fork') {
    const sourceId = String(args[0] || store.resolveLatestSessionId() || '').trim();
    if (!sourceId) {
      stderr.write('Usage: aikb fork <sessionId> [title]\n');
      return 1;
    }
    const forked = store.forkSession(sourceId, {
      title: args.slice(1).join(' ').trim(),
      atTurn: flags.atTurn,
    });
    if (flags.json) {
      printJson({ ok: true, session: forked }, output);
    } else {
      output.write(
        `Forked ${sourceId} -> ${forked.sessionId} (${forked.turns.length} turn(s), parent=${forked.parentSessionId})\n`
      );
    }
    return 0;
  }

  if (cmd === 'policy') {
    const mode = String(args[0] || flags.mode || 'manual').trim();
    if (!['manual', 'accept_edits', 'auto_bypass'].includes(mode)) {
      stderr.write(`Invalid mode "${mode}". Use manual, accept_edits, or auto_bypass.\n`);
      return 1;
    }
    const payload = { ok: true, mode, note: 'Standalone CLI mode (pass --mode <mode> or --yes per run).' };
    if (flags.json) printJson(payload, output);
    else output.write(`mode=${mode}\n`);
    return 0;
  }

  const runtime = createStandaloneCodingRuntime({
    repoDir: flags.repoDir,
    stateDir: flags.stateDir,
    workspaceId: 'local-cli',
  });

  try {
    if (cmd === 'status') {
      const sb = runtime.manager.getSandboxStatus({ workspaceId: 'local-cli' });
      const sessions = store.listSessions();
      const payload = {
        ok: true,
        standalone: true,
        repoDir: runtime.rootDir,
        stateDir: store.rootStateDir,
        model: flags.model,
        sessions: sessions.length,
        latestSessionId: sessions[0]?.sessionId || '',
        sandbox: sb?.sandbox || null,
      };
      if (flags.json) printJson(payload, output);
      else output.write(`repo=${payload.repoDir} state=${payload.stateDir} sessions=${payload.sessions} model=${payload.model} sandbox=${payload.sandbox?.backend || 'none'}\n`);
      return 0;
    }

    if (cmd === 'diff') {
      const sess = resolveSessionOrLatest(store, args[0] || flags.sessionId);
      if (!sess) {
        stderr.write('No local session found.\n');
        return 1;
      }
      const wt = await runtime.ensureWorktreeSession(sess);
      const diffRes = await runtime.manager.getDiff({ workspaceId: 'local-cli', sessionId: wt.sessionId });
      const color = supportsColor({ color: !flags.noColor, stream: output });
      if (flags.json) printJson(diffRes, output);
      else output.write(diffRes.patch ? formatUnifiedDiff(diffRes.patch, { color }) : 'Clean worktree (no changes).\n');
      return diffRes.ok ? 0 : 1;
    }

    if (cmd === 'diagnostics' || cmd === 'diag') {
      const sess = resolveSessionOrLatest(store, args[0] || flags.sessionId);
      if (!sess) {
        stderr.write('No local session found.\n');
        return 1;
      }
      const wt = await runtime.ensureWorktreeSession(sess);
      const diag = await runtime.manager.runDiagnostics({ workspaceId: 'local-cli', sessionId: wt.sessionId });
      printJson(diag, output);
      return diag.ok ? 0 : 1;
    }

    if (cmd === 'apply') {
      const sess = resolveSessionOrLatest(store, args[0] || flags.sessionId);
      if (!sess) {
        stderr.write('No local session found.\n');
        return 1;
      }
      const applied = await runtime.applySessionDiffToRepo(sess);
      if (flags.json) printJson(applied, output);
      else if (!applied.ok) stderr.write(`${applied.error || 'Apply failed'}\n`);
      else if (!applied.applied) output.write('No changes to apply.\n');
      else output.write(`Applied diff from ${sess.sessionId} (${applied.files.length} file(s)).\n`);
      return applied.ok ? 0 : 1;
    }

    if (cmd === 'exec') {
      const prompt = args.join(' ').trim();
      if (!prompt) {
        stderr.write('Usage: aikb exec "<prompt>" [--yes] [--json] [--apply]\n');
        return 1;
      }
      const sess =
        (flags.sessionId && store.loadSession(flags.sessionId)) ||
        store.createSession({
          title: prompt.slice(0, 80),
          model: flags.model,
          mode: flags.yes ? 'auto_bypass' : flags.mode,
        });
      const color = supportsColor({ color: !flags.noColor && !flags.json, stream: output });
      const approvalController = createApprovalController({
        mode: flags.yes ? 'auto_bypass' : flags.mode,
        yes: flags.yes,
        isInteractive: false,
        output: stderr,
        color,
      });
      const res = await runStandaloneAgentTurn({
        prompt,
        session: sess,
        store,
        runtime,
        approvalController,
        generateTurn,
        model: flags.model,
        thinkingLevel: flags.thinkingLevel,
        maxTurns: flags.maxTurns,
        output,
        stderr,
        color,
        json: flags.json,
      });

      if (res.ok && flags.apply && res.filesChanged.length > 0) {
        const applied = await runtime.applySessionDiffToRepo(sess);
        res.applied = applied.ok && applied.applied;
        if (!applied.ok) {
          res.ok = false;
          res.exitCode = 1;
          res.applyError = applied.error;
        }
      }

      if (flags.json) {
        printJson(res, output);
      } else if (res.blockedForApproval) {
        stderr.write('Stopped: write/exec required approval in non-interactive mode. Re-run with --yes.\n');
      }
      return res.exitCode;
    }

    if (cmd === 'chat' || cmd === 'resume') {
      const sess =
        cmd === 'resume'
          ? resolveSessionOrLatest(store, args[0] || flags.sessionId)
          : (flags.sessionId && store.loadSession(flags.sessionId)) ||
            store.createSession({
              title: 'Interactive CLI Session',
              model: flags.model,
              mode: flags.yes ? 'auto_bypass' : flags.mode,
            });
      if (!sess) {
        stderr.write(`Local session not found: ${args[0] || flags.sessionId || '(none)'}\n`);
        return 1;
      }
      return await runInteractiveRepl({
        session: sess,
        store,
        runtime,
        flags,
        output,
        stderr,
        input,
        generateTurn,
      });
    }

    stderr.write(`Unknown command "${cmd}". Run "aikb help" for usage.\n`);
    return 1;
  } finally {
    runtime.dispose();
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  runCli().then(code => process.exit(code)).catch(err => {
    process.stderr.write(`${err?.message || 'CLI error'}\n`);
    process.exit(1);
  });
}
