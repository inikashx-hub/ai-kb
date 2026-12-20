import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function resolveDefaultStateDir(repoDir = process.cwd(), overrideDir = '') {
  const explicit = String(overrideDir || process.env.AIKB_CLI_STATE_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(path.resolve(repoDir), '.aikb');
}

function sanitizeSessionId(raw = '') {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function createCliSessionStore({ repoDir = process.cwd(), stateDir = '' } = {}) {
  const rootRepoDir = path.resolve(repoDir);
  const rootStateDir = resolveDefaultStateDir(rootRepoDir, stateDir);
  const sessionsDir = path.join(rootStateDir, 'sessions');
  const worktreesDir = path.join(rootStateDir, 'worktrees');

  const ensureDirs = () => {
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.mkdirSync(worktreesDir, { recursive: true });
  };

  const sessionFilePath = sessionId => {
    const clean = sanitizeSessionId(sessionId);
    if (!clean) return '';
    return path.join(sessionsDir, `${clean}.json`);
  };

  const saveSession = session => {
    if (!session || !session.sessionId) {
      throw new Error('Cannot save session without sessionId.');
    }
    ensureDirs();
    const filePath = sessionFilePath(session.sessionId);
    session.updatedAt = new Date().toISOString();
    writeJsonAtomic(filePath, session);
    return session;
  };

  const createSession = ({
    sessionId = '',
    title = 'CLI Coding Session',
    model = 'gemini-helium',
    provider = 'gemini',
    mode = 'manual',
    worktreeSessionId = '',
    parentSessionId = '',
    forkedAtTurn = 0,
    workspaceId = 'local-cli',
  } = {}) => {
    const id =
      sanitizeSessionId(sessionId) ||
      `cli_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    const session = {
      schemaVersion: 1,
      sessionId: id,
      title: String(title || 'CLI Coding Session').slice(0, 140),
      repoDir: rootRepoDir,
      workspaceId: String(workspaceId || 'local-cli'),
      worktreeSessionId: String(worktreeSessionId || ''),
      parentSessionId: String(parentSessionId || ''),
      forkedAtTurn: Math.max(0, Number(forkedAtTurn) || 0),
      provider: String(provider || 'gemini'),
      model: String(model || 'gemini-helium'),
      mode: ['manual', 'accept_edits', 'auto_bypass'].includes(mode) ? mode : 'manual',
      createdAt: now,
      updatedAt: now,
      turns: [],
      historySteps: [],
      compactionState: null,
      totalTokens: 0,
      filesChanged: [],
      lastPatch: '',
    };
    return saveSession(session);
  };

  const loadSession = sessionId => {
    const filePath = sessionFilePath(sessionId);
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.sessionId) return null;
      if (!Array.isArray(parsed.turns)) parsed.turns = [];
      if (!Array.isArray(parsed.historySteps)) parsed.historySteps = [];
      if (!Array.isArray(parsed.filesChanged)) parsed.filesChanged = [];
      if (!parsed.compactionState || typeof parsed.compactionState !== 'object') {
        parsed.compactionState = null;
      }
      return parsed;
    } catch (err) {
      console.warn('[aikb-cli] failed to load session:', filePath, err?.message || String(err));
      return null;
    }
  };

  const listSessions = () => {
    if (!fs.existsSync(sessionsDir)) return [];
    let names = [];
    try {
      names = fs.readdirSync(sessionsDir).filter(n => n.endsWith('.json'));
    } catch (err) {
      console.warn('[aikb-cli] failed to list sessions:', err?.message || String(err));
      return [];
    }
    const items = [];
    for (const name of names) {
      const sid = name.slice(0, -5);
      const sess = loadSession(sid);
      if (!sess) continue;
      items.push({
        sessionId: sess.sessionId,
        title: sess.title,
        model: sess.model,
        provider: sess.provider,
        mode: sess.mode,
        worktreeSessionId: sess.worktreeSessionId,
        parentSessionId: sess.parentSessionId,
        turns: sess.turns.length,
        filesChanged: sess.filesChanged.length,
        totalTokens: sess.totalTokens || 0,
        createdAt: sess.createdAt,
        updatedAt: sess.updatedAt,
      });
    }
    items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return items;
  };

  const resolveLatestSessionId = () => {
    const all = listSessions();
    return all[0]?.sessionId || '';
  };

  const forkSessionWithHistory = (sourceSessionId, { title = '', atTurn = 0 } = {}) => {
    const source = loadSession(sourceSessionId);
    if (!source) {
      throw new Error(`Session "${sourceSessionId}" not found.`);
    }
    const totalTurns = source.turns.length;
    const cut = atTurn > 0 && atTurn < totalTurns ? Math.floor(atTurn) : totalTurns;
    const nextTurns = source.turns.slice(0, cut).map(t => structuredClone(t));
    const nextHistory =
      cut === totalTurns
        ? source.historySteps.map(step => structuredClone(step))
        : nextTurns.flatMap(t => {
            const items = [
              { type: 'user_input', content: [{ type: 'text', text: String(t.prompt || '') }] },
            ];
            if (t.response) {
              items.push({
                type: 'model_output',
                content: [{ type: 'text', text: String(t.response || '') }],
              });
            }
            return items;
          });
    const forked = createSession({
      title: title || `${source.title} (fork)`,
      model: source.model,
      provider: source.provider,
      mode: source.mode,
      worktreeSessionId: source.worktreeSessionId,
      parentSessionId: source.sessionId,
      forkedAtTurn: cut,
      workspaceId: source.workspaceId,
    });
    forked.turns = nextTurns;
    forked.historySteps = nextHistory;
    forked.compactionState =
      cut === totalTurns && source.compactionState && typeof source.compactionState === 'object'
        ? structuredClone(source.compactionState)
        : null;
    forked.filesChanged = [...source.filesChanged];
    forked.lastPatch = String(source.lastPatch || '');
    forked.totalTokens = cut === totalTurns ? Number(source.totalTokens || 0) : 0;
    return saveSession(forked);
  };

  const appendTurn = (session, turn) => {
    session.turns.push({
      index: session.turns.length + 1,
      prompt: String(turn.prompt || ''),
      response: String(turn.response || ''),
      toolCalls: Array.isArray(turn.toolCalls) ? turn.toolCalls : [],
      filesChanged: Array.isArray(turn.filesChanged) ? turn.filesChanged : [],
      tokens: Number(turn.tokens || 0),
      model: String(turn.model || session.model),
      createdAt: new Date().toISOString(),
    });
    session.totalTokens = Number(session.totalTokens || 0) + Number(turn.tokens || 0);
    return saveSession(session);
  };

  return {
    rootRepoDir,
    rootStateDir,
    sessionsDir,
    worktreesDir,
    createSession,
    saveSession,
    loadSession,
    listSessions,
    resolveLatestSessionId,
    forkSession: forkSessionWithHistory,
    appendTurn,
  };
}
