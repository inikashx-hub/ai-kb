#!/usr/bin/env node
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  PRO_CUT_VERSION,
  runProCutOfflineSuite,
  verifyProCutManifestIntegrity,
} from '../web/lib/procut-pruning-core.mjs';
import { BUILTIN_DOMAIN_PACKS } from '../web/lib/domain-packs-core.mjs';
import { listCuratedDirectorySpecs } from '../web/lib/mcp-directory-core.mjs';
import { buildTutorSystemPromptCore } from '../web/lib/agent-runtime-core.mjs';

const DEFAULT_ROLES = ['worker', 'coordinator', 'specialist', 'critic', 'side'];

function parseCliArgs(argv = []) {
  const out = {
    inputPath: '',
    outputPath: '',
    ratio: 0.65,
    checkOnly: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) {
      out.inputPath = argv[++i];
    } else if ((arg === '--output' || arg === '--out') && argv[i + 1]) {
      out.outputPath = argv[++i];
    } else if ((arg === '--ratio' || arg === '--target-reduction') && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 0 && n <= 0.9) out.ratio = n;
    } else if (arg === '--check') {
      out.checkOnly = true;
    }
  }
  return out;
}

function buildDefaultProCutPayload() {
  const defaultPack = BUILTIN_DOMAIN_PACKS[0];
  const securityPolicyParts = [
    'Security & isolation: enforce CaMeL capability handles ($cap_var_*), Fides IFC taint gates via declassify_run_artifact, and require explicit user approval before mutating or external write actions.',
  ];
  const staticPrompts = DEFAULT_ROLES.map((role) => ({
    targetId: `tutor_system_prompt:${role}`,
    promptText: buildTutorSystemPromptCore({
      role,
      domainPack: defaultPack,
      enableTools: role !== 'side',
      securityPolicyParts: role === 'worker' ? securityPolicyParts : [],
    }),
  }));
  const connectors = listCuratedDirectorySpecs().map((spec) => ({
    id: spec.providerId || spec.id,
    name: spec.name || spec.label || spec.providerId,
    description: spec.description || '',
    tools: Array.isArray(spec.defaultTools) ? spec.defaultTools : [],
  }));
  return {
    staticPrompts,
    domainPacks: BUILTIN_DOMAIN_PACKS,
    connectors,
    evalCases: [],
  };
}

export function runProCutCli(argv = []) {
  const args = parseCliArgs(argv);
  let payload = buildDefaultProCutPayload();

  if (args.inputPath && fs.existsSync(args.inputPath)) {
    const raw = JSON.parse(fs.readFileSync(args.inputPath, 'utf8'));
    if (raw && typeof raw === 'object') {
      payload = {
        staticPrompts: Array.isArray(raw.staticPrompts) ? raw.staticPrompts : [],
        domainPacks: Array.isArray(raw.domainPacks) ? raw.domainPacks : [],
        connectors: Array.isArray(raw.connectors) ? raw.connectors : [],
        evalCases: Array.isArray(raw.evalCases) ? raw.evalCases : [],
      };
    }
  }

  const manifest = runProCutOfflineSuite({
    ...payload,
    targetReductionRatio: args.ratio,
  });
  const verification = verifyProCutManifestIntegrity(manifest);

  if (verification.ok && args.outputPath && !args.checkOnly) {
    fs.writeFileSync(args.outputPath, JSON.stringify(manifest, null, 2), 'utf8');
  }

  return { manifest, verification, args };
}

const isDirectMain =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectMain) {
  const { manifest, verification } = runProCutCli(process.argv.slice(2));
  if (!verification.ok) {
    console.error(JSON.stringify({ ok: false, version: PRO_CUT_VERSION, reason: verification.reason }));
    process.exit(1);
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        version: manifest.version,
        summary: manifest.summary,
        manifestDigestSha256: manifest.manifestDigestSha256,
      },
      null,
      2
    )
  );
}
