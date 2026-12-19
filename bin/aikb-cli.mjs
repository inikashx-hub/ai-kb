#!/usr/bin/env node
/**
 * bin/aikb-cli.mjs
 *
 * Local terminal CLI companion for AI KB isolated git worktree sessions,
 * OS sandbox / permission policy control, IDE bridge manifests, and
 * cross-surface /teleport & /resume handoffs.
 *
 * Usage:
 *   node bin/aikb-cli.mjs status
 *   node bin/aikb-cli.mjs sessions
 *   node bin/aikb-cli.mjs diff <sessionId>
 *   node bin/aikb-cli.mjs diagnostics <sessionId>
 *   node bin/aikb-cli.mjs exec <sessionId> <cmd> [args...]
 *   node bin/aikb-cli.mjs policy [manual|accept_edits|auto_bypass]
 *   node bin/aikb-cli.mjs teleport [sessionId] [--target cli|vscode|jetbrains|desktop|web] [--out file.json]
 *   node bin/aikb-cli.mjs resume <handoffCode-or-bundle.json>
 *   node bin/aikb-cli.mjs ide-config <vscode|jetbrains>
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function parseCliArgs(argv = []) {
  const flags = {
    origin: String(process.env.AIKB_ORIGIN || 'http://localhost:3000').replace(/\/+$/, ''),
    workspaceId: String(process.env.AIKB_WORKSPACE_ID || 'default').trim(),
    target: 'cli',
    out: '',
    approved: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i] ?? '');
    if (a === '--origin' && argv[i + 1]) {
      flags.origin = String(argv[++i]).replace(/\/+$/, '');
    } else if (a === '--workspace' && argv[i + 1]) {
      flags.workspaceId = String(argv[++i]).trim();
    } else if (a === '--target' && argv[i + 1]) {
      flags.target = String(argv[++i]).trim();
    } else if (a === '--out' && argv[i + 1]) {
      flags.out = String(argv[++i]).trim();
    } else if (a === '--approved') {
      flags.approved = true;
    } else {
      positional.push(a);
    }
  }
  return {
    cmd: String(positional[0] || 'help').toLowerCase(),
    args: positional.slice(1),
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

function printJson(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function printHelp() {
  process.stdout.write(
    [
      'AI KB Local Worktree CLI',
      '',
      'Commands:',
      '  status                         Show OS sandbox backend & active permission mode',
      '  sessions                       List active git worktree coding sessions',
      '  diff <sessionId>               Inspect unified diff for a worktree session',
      '  diagnostics <sessionId>        Run TypeScript/syntax diagnostics',
      '  exec <sessionId> <cmd...>      Execute command through sandbox & permission rules',
      '  policy [mode]                  Show or set mode (manual | accept_edits | auto_bypass)',
      '  teleport [sessionId]           Create a portable /teleport session handoff bundle',
      '  resume <code-or-file.json>     Resume a teleported session by code or bundle file',
      '  ide-config <vscode|jetbrains>  Emit VS Code or JetBrains integration manifest JSON',
      '',
      'Flags:',
      '  --origin <url>                 Server origin (default: http://localhost:3000)',
      '  --workspace <id>               Workspace ID (default: default)',
      '  --target <surface>             Teleport target: cli | vscode | jetbrains | desktop | web',
      '  --out <path>                   Write teleport bundle JSON to a local file',
      '  --approved                     Explicitly approve a single ask-gated exec command',
      '',
    ].join('\n')
  );
}

export async function runCli(argv = process.argv.slice(2)) {
  const { cmd, args, flags } = parseCliArgs(argv);
  const wsQ = encodeURIComponent(flags.workspaceId);

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return 0;
  }

  if (cmd === 'ide-config') {
    const ide = String(args[0] || 'vscode').toLowerCase() === 'jetbrains' ? 'jetbrains' : 'vscode';
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/ide-config?ide=${ide}&workspaceId=${wsQ}`);
    if (!res.ok) {
      process.stderr.write(`${res.data?.error || 'Failed to fetch IDE config'}\n`);
      return 1;
    }
    process.stdout.write(`${res.data.manifestJson}\n`);
    return 0;
  }

  if (cmd === 'status') {
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/sandbox/status?workspaceId=${wsQ}`);
    printJson(res.data);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'sessions') {
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/sessions?workspaceId=${wsQ}`);
    printJson(res.data);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'diff') {
    const sid = String(args[0] || '').trim();
    if (!sid) {
      process.stderr.write('Usage: aikb-cli diff <sessionId>\n');
      return 1;
    }
    const res = await apiRequest(flags.origin, 'GET', `/api/coding/sessions/${encodeURIComponent(sid)}/diff?workspaceId=${wsQ}`);
    if (!res.ok) {
      printJson(res.data);
      return 1;
    }
    process.stdout.write(`${res.data.patch || `Clean worktree (${res.data.totalFiles || 0} files)\n`}`);
    return 0;
  }

  if (cmd === 'diagnostics' || cmd === 'diag') {
    const sid = String(args[0] || '').trim();
    if (!sid) {
      process.stderr.write('Usage: aikb-cli diagnostics <sessionId>\n');
      return 1;
    }
    const res = await apiRequest(flags.origin, 'POST', `/api/coding/sessions/${encodeURIComponent(sid)}/diagnostics`, {
      workspaceId: flags.workspaceId,
    });
    printJson(res.data);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'exec') {
    const sid = String(args[0] || '').trim();
    const execCmd = String(args[1] || '').trim();
    const execArgs = args.slice(2);
    if (!sid || !execCmd) {
      process.stderr.write('Usage: aikb-cli exec <sessionId> <command> [args...]\n');
      return 1;
    }
    const res = await apiRequest(flags.origin, 'POST', `/api/coding/sessions/${encodeURIComponent(sid)}/exec`, {
      workspaceId: flags.workspaceId,
      command: execCmd,
      args: execArgs,
      approved: flags.approved,
      commandLine: [execCmd, ...execArgs].join(' '),
    });
    if (res.data?.stdout) process.stdout.write(res.data.stdout);
    if (res.data?.stderr) process.stderr.write(res.data.stderr);
    if (!res.ok) {
      process.stderr.write(`${res.data?.error || 'Command failed'}\n`);
      if (res.data?.requiresApproval) {
        process.stderr.write('Re-run with --approved to allow this command once.\n');
      }
      return res.data?.exitCode || 1;
    }
    return 0;
  }

  if (cmd === 'policy') {
    const mode = String(args[0] || '').trim();
    if (!mode) {
      const res = await apiRequest(flags.origin, 'GET', `/api/coding/security/policy?workspaceId=${wsQ}`);
      printJson(res.data);
      return res.ok ? 0 : 1;
    }
    const res = await apiRequest(flags.origin, 'POST', '/api/coding/security/policy', {
      workspaceId: flags.workspaceId,
      mode,
    });
    printJson(res.data);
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
      process.stderr.write(`Saved teleport bundle to ${outPath}\n`);
    }
    printJson(res.data);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'resume') {
    const ref = String(args[0] || '').trim();
    if (!ref) {
      process.stderr.write('Usage: aikb-cli resume <handoffCode-or-bundle.json>\n');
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
    printJson(res.data);
    return res.ok ? 0 : 1;
  }

  process.stderr.write(`Unknown command "${cmd}". Run "node bin/aikb-cli.mjs help" for usage.\n`);
  return 1;
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  runCli().then(code => process.exit(code)).catch(err => {
    process.stderr.write(`${err?.message || 'CLI error'}\n`);
    process.exit(1);
  });
}
