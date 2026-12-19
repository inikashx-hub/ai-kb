#!/usr/bin/env node
import fs from 'node:fs';
import {
  PRO_CUT_VERSION,
  runProCutOfflineSuite,
  verifyProCutManifestIntegrity,
} from '../web/lib/procut-pruning-core.mjs';

function parseCliArgs(argv) {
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
    } else if (arg === '--output' && argv[i + 1]) {
      out.outputPath = argv[++i];
    } else if (arg === '--ratio' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 0 && n <= 0.9) out.ratio = n;
    } else if (arg === '--check') {
      out.checkOnly = true;
    }
  }
  return out;
}

const args = parseCliArgs(process.argv.slice(2));
let payload = {
  staticPrompts: [],
  domainPacks: [],
  connectors: [],
  evalCases: [],
};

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

const suite = runProCutOfflineSuite({
  ...payload,
  targetReductionRatio: args.ratio,
});
const integrity = verifyProCutManifestIntegrity(suite);

if (!integrity.ok) {
  console.error(JSON.stringify({ ok: false, version: PRO_CUT_VERSION, reason: integrity.reason }));
  process.exit(1);
}

if (args.outputPath && !args.checkOnly) {
  fs.writeFileSync(args.outputPath, JSON.stringify(suite, null, 2), 'utf8');
}

console.log(
  JSON.stringify(
    {
      ok: true,
      version: suite.version,
      summary: suite.summary,
      manifestDigestSha256: suite.manifestDigestSha256,
    },
    null,
    2
  )
);
