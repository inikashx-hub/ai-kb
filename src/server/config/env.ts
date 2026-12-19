import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Response } from 'express';
import { formatGeminiError } from '../../../server-keys.mjs';
import { resolveDeployDataPaths, resolveSchedulerConfig } from '../../../web/lib/deploy-core.mjs';
import { getSandboxLanguageForTool, isSandboxTool } from '../../../web/lib/sandbox-core.mjs';
import { isWebRunnerTool } from '../../../web/lib/web-runner-core.mjs';
import { isWorkspaceTool } from '../../../web/lib/workspace-core.mjs';
import type { ServerEnvConfig } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve repository root cleanly from both src/server/config and dist/server/config
const REPO_ROOT_CANDIDATE = path.resolve(__dirname, '..', '..', '..');
export const ROOT_REAL = fs.realpathSync(REPO_ROOT_CANDIDATE);
export const DEPLOY_PATHS = resolveDeployDataPaths({ rootDir: ROOT_REAL, env: process.env });
export const SCHEDULER_CONFIG = resolveSchedulerConfig(process.env);
export const LOCAL_DATA_DB_PATH = DEPLOY_PATHS.sqlitePath;

export const ALLOWED_KB_DIRS = ['_ai_bundles', 'core', 'distilled'].map(d =>
  path.resolve(ROOT_REAL, d)
);
export const MENTOR_PROFILE_PATH = path.resolve(ROOT_REAL, 'mentor-profile.md');

export const SERVER_PORT = Number(process.env.PORT) || 3000;
export const SERVER_HOST = '0.0.0.0';

export const SERVER_ENV_CONFIG: ServerEnvConfig = {
  rootDir: ROOT_REAL,
  port: SERVER_PORT,
  host: SERVER_HOST,
  deployPaths: DEPLOY_PATHS,
  schedulerConfig: SCHEDULER_CONFIG,
  localDataDbPath: LOCAL_DATA_DB_PATH,
  allowedKbDirs: ALLOWED_KB_DIRS,
  mentorProfilePath: MENTOR_PROFILE_PATH,
};

export function handleDecisionApiError(res: Response, err: any): void {
  const rawStatus = Number(err?.status || err?.statusCode || err?.code);
  const status =
    Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : 502;
  const message = formatGeminiError(err, 'Decisions API request failed.');
  console.error(`[decisions-api] HTTP ${status}: ${message}`);
  res.status(status).json({ error: message });
}

export function readAllowedKbFile(relPath: string): string {
  if (typeof relPath !== 'string' || !relPath.trim()) return '';
  const cleaned = relPath.trim().replace(/^\/+/, '');
  const resolved = path.resolve(ROOT_REAL, cleaned);
  if (!fs.existsSync(resolved)) return '';
  let realTarget: string;
  try {
    realTarget = fs.realpathSync(resolved);
  } catch {
    return '';
  }
  const isMentor = realTarget === MENTOR_PROFILE_PATH;
  const isAllowedDir = ALLOWED_KB_DIRS.some(dir =>
    realTarget.startsWith(dir + path.sep)
  );
  if (!isMentor && !isAllowedDir) return '';
  try {
    const stat = fs.statSync(realTarget);
    if (!stat.isFile() || stat.size > 350_000) return '';
    return fs.readFileSync(realTarget, 'utf8');
  } catch {
    return '';
  }
}

export function getKbToolLayerHint(name: string): string {
  if (name === 'search_kb_hybrid') return 'BM25F + RRF';
  if (name === 'grep_kb_corpus') return 'Direct Corpus Grep';
  if (name === 'read_topic_mastery') return 'L1 Precache';
  if (name === 'read_pack_section') return 'Local + B2 Pack';
  if (name === 'get_weak_radar_and_clusters') return 'Semantic + Radar';
  if (name === 'query_episodic_timeline') return 'REMem · Episodic Timeline';
  if (name === 'ptc_exec') return 'I-PTC · Programmatic Batch';
  if (name === 'restore_tool_output') return 'DTOC · Restore Placeholder';
  if (name === 'scs_read') return 'SCS · Shared Context Pointer';
  if (isWorkspaceTool(name)) return 'Google Workspace';
  if (isWebRunnerTool(name)) return 'Web Browser';
  if (isSandboxTool(name)) {
    return getSandboxLanguageForTool(name) === 'javascript' ? 'Worker · JavaScript' : 'WASM · Python';
  }
  return 'KB Tool';
}

export function readPublicFirebaseConfig(): {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  oAuthClientId: string;
} | null {
  try {
    const cfgPath = path.join(ROOT_REAL, 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!raw || !raw.apiKey || !raw.authDomain) return null;
    return {
      apiKey: String(raw.apiKey),
      authDomain: String(raw.authDomain),
      projectId: String(raw.projectId || ''),
      appId: String(raw.appId || ''),
      oAuthClientId: String(raw.oAuthClientId || ''),
    };
  } catch {
    return null;
  }
}
