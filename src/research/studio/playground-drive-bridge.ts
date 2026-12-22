// Google Drive bidirectional markdown bridge for Playground runs: hashing, conflict detection, 3-way merge, and draft queue.

export interface DriveBridgeConfig {
  enabled: boolean;
  folderName: string;
  autoSync: boolean;
  conflictStrategy: 'manual' | 'prefer_local' | 'prefer_remote';
}

export interface DriveQueueEntry {
  id: string;
  filename: string;
  markdown: string;
  contentHash: string;
  status: 'pending' | 'synced' | 'conflict' | 'failed';
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export const DEFAULT_DRIVE_BRIDGE_CONFIG: DriveBridgeConfig = {
  enabled: false,
  folderName: 'AIKB-Playground',
  autoSync: false,
  conflictStrategy: 'manual',
};

export function normalizeDriveBridgeConfig(raw: unknown): DriveBridgeConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const strat = src.conflictStrategy;
  return {
    enabled: Boolean(src.enabled),
    folderName: String(src.folderName || DEFAULT_DRIVE_BRIDGE_CONFIG.folderName).trim() || DEFAULT_DRIVE_BRIDGE_CONFIG.folderName,
    autoSync: Boolean(src.autoSync),
    conflictStrategy: strat === 'prefer_local' || strat === 'prefer_remote' ? strat : 'manual',
  };
}

export function computeNormalizedContentHash(text: string): string {
  const norm = String(text || '').replace(/\r\n/g, '\n').trim();
  let h = 2166136261;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv1a-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildBridgeFilename(run: { id?: string; title?: string; createdAt?: string } = {}): string {
  const slug = String(run.title || run.id || 'playground-run')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'playground-run';
  const datePart = String(run.createdAt || new Date().toISOString()).slice(0, 10);
  return `${datePart}-${slug}.md`;
}

export function classifyDriveItem(item: { name?: string; mimeType?: string } = {}): 'markdown' | 'json' | 'folder' | 'other' {
  const mime = String(item.mimeType || '').toLowerCase();
  const name = String(item.name || '').toLowerCase();
  if (mime.includes('folder')) return 'folder';
  if (mime.includes('markdown') || name.endsWith('.md')) return 'markdown';
  if (mime.includes('json') || name.endsWith('.json')) return 'json';
  return 'other';
}

export function serializePlaygroundRunToMarkdown(run: Record<string, unknown> = {}): string {
  const title = String(run.title || 'Playground Run');
  const id = String(run.id || '');
  const model = String(run.model || '');
  const prompt = String(run.prompt || '');
  const response = String(run.response || run.output || '');
  const updatedAt = String(run.updatedAt || new Date().toISOString());
  return [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    `model: ${model}`,
    `updatedAt: ${updatedAt}`,
    '---',
    '',
    `# ${title}`,
    '',
    '## Prompt',
    prompt,
    '',
    '## Output',
    response,
    '',
  ].join('\n');
}

export function parseDriveMarkdownToPlayground(markdown: string): Record<string, unknown> {
  const text = String(markdown || '').replace(/\r\n/g, '\n');
  const meta: Record<string, string> = {};
  let body = text;
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    body = text.slice(fm[0].length);
    for (const line of fm[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx > 0) meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  const promptMatch = body.match(/##\s+Prompt\n([\s\S]*?)(?:\n##\s+Output\n|$)/i);
  const outputMatch = body.match(/##\s+Output\n([\s\S]*)$/i);
  return {
    id: meta.id || '',
    title: meta.title || 'Imported Run',
    model: meta.model || '',
    updatedAt: meta.updatedAt || new Date().toISOString(),
    prompt: promptMatch ? promptMatch[1].trim() : body.trim(),
    response: outputMatch ? outputMatch[1].trim() : '',
    rawMarkdown: text,
  };
}

export function checkDuplicateDraft(queue: DriveQueueEntry[] = [], markdown: string): DriveQueueEntry | null {
  const hash = computeNormalizedContentHash(markdown);
  return queue.find(e => e.contentHash === hash) || null;
}

export function enqueueDraftEntry(queue: DriveQueueEntry[] = [], entry: Partial<DriveQueueEntry> = {}): DriveQueueEntry[] {
  const markdown = String(entry.markdown || '');
  const now = new Date().toISOString();
  const next: DriveQueueEntry = {
    id: String(entry.id || `drv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    filename: String(entry.filename || buildBridgeFilename()),
    markdown,
    contentHash: entry.contentHash || computeNormalizedContentHash(markdown),
    status: entry.status || 'pending',
    createdAt: entry.createdAt || now,
    updatedAt: now,
    ...(entry.error ? { error: entry.error } : {}),
  };
  return [...queue, next];
}

export function updateQueueEntry(
  queue: DriveQueueEntry[] = [],
  id: string,
  patch: Partial<DriveQueueEntry> = {}
): DriveQueueEntry[] {
  const now = new Date().toISOString();
  return queue.map(item =>
    item.id === id
      ? {
          ...item,
          ...patch,
          updatedAt: now,
        }
      : item
  );
}

export function removeQueueEntry(queue: DriveQueueEntry[] = [], id: string): DriveQueueEntry[] {
  return queue.filter(item => item.id !== id);
}

export function detectDriveConflict(localHash: string, remoteHash: string, baseHash = ''): {
  conflict: boolean;
  kind: 'none' | 'local_ahead' | 'remote_ahead' | 'diverged';
} {
  if (!localHash || !remoteHash || localHash === remoteHash) return { conflict: false, kind: 'none' };
  if (baseHash && localHash === baseHash) return { conflict: false, kind: 'remote_ahead' };
  if (baseHash && remoteHash === baseHash) return { conflict: false, kind: 'local_ahead' };
  return { conflict: true, kind: 'diverged' };
}

export function diffMarkdownLines(a: string, b: string): Array<{ type: 'same' | 'add' | 'del'; line: string }> {
  const la = String(a || '').replace(/\r\n/g, '\n').split('\n');
  const lb = String(b || '').replace(/\r\n/g, '\n').split('\n');
  const out: Array<{ type: 'same' | 'add' | 'del'; line: string }> = [];
  const maxLen = Math.max(la.length, lb.length);
  for (let i = 0; i < maxLen; i++) {
    if (la[i] === lb[i]) out.push({ type: 'same', line: la[i] ?? '' });
    else {
      if (i < la.length) out.push({ type: 'del', line: la[i] });
      if (i < lb.length) out.push({ type: 'add', line: lb[i] });
    }
  }
  return out;
}

export function mergeDriveMarkdownThreeWay(base: string, local: string, remote: string): {
  merged: string;
  hasConflicts: boolean;
} {
  const bLines = String(base || '').replace(/\r\n/g, '\n').split('\n');
  const lLines = String(local || '').replace(/\r\n/g, '\n').split('\n');
  const rLines = String(remote || '').replace(/\r\n/g, '\n').split('\n');
  const maxLen = Math.max(bLines.length, lLines.length, rLines.length);
  const out: string[] = [];
  let hasConflicts = false;
  for (let i = 0; i < maxLen; i++) {
    const b = bLines[i];
    const l = lLines[i];
    const r = rLines[i];
    if (l === r) {
      if (l !== undefined) out.push(l);
    } else if (l === b) {
      if (r !== undefined) out.push(r);
    } else if (r === b) {
      if (l !== undefined) out.push(l);
    } else {
      hasConflicts = true;
      out.push('<<<<<<< LOCAL');
      if (l !== undefined) out.push(l);
      out.push('=======');
      if (r !== undefined) out.push(r);
      out.push('>>>>>>> REMOTE');
    }
  }
  return { merged: out.join('\n'), hasConflicts };
}

export function buildDriveBridgeSnapshotOps(parsed: Record<string, unknown> = {}): Array<{
  op: string;
  path: string;
  value: unknown;
}> {
  const ops: Array<{ op: string; path: string; value: unknown }> = [];
  for (const key of ['title', 'model', 'prompt', 'response']) {
    if (parsed[key] !== undefined) {
      ops.push({ op: 'replace', path: `/${key}`, value: parsed[key] });
    }
  }
  return ops;
}
