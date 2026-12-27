import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCodePackBriefSummary,
  getDomainPackChromeCopy,
  getPackFunctionScope,
  getStudyRuntimeFeatureDefaults,
  isCodeDomainPack,
  maskConnectorSecret,
  normalizeSlotConnectorProvider,
  serializePublicConnectorBinding,
  validateApiBaseUrl,
  validateRepoConnectorInput,
} from '../studio/domain-packs';
import { buildToolInstructionsSection } from '../studio/project-helpers';
import { isCodeOnlySlashCommand } from './coding-session';

test('isCodeDomainPack detects software-engineering pack and excludes study/research packs', () => {
  assert.equal(isCodeDomainPack({ id: 'software-engineering', name: 'Code' }), true);
  assert.equal(
    isCodeDomainPack({
      id: 'custom-eng',
      workspaceSlots: [{ id: 'architecture' }, { id: 'code' }, { id: 'ops' }],
    }),
    true
  );
  assert.equal(isCodeDomainPack({ id: 'sbi-po-2027', name: 'SBI PO 2027' }), false);
  assert.equal(isCodeDomainPack({ id: 'general-research', name: 'Research' }), false);
});

test('validateRepoConnectorInput validates GitHub/GitLab/Linear/CI fields and blocks unsafe URLs', () => {
  const gh = validateRepoConnectorInput('code', {
    provider: 'github',
    repoSlug: 'acme/platform-api',
    targetBranch: 'main',
    ciWorkflow: 'ci.yml',
    token: 'ghp_1234567890abcdef',
  });
  assert.equal(gh.ok, true);
  assert.equal(gh.normalized?.provider, 'github');
  assert.equal(gh.normalized?.repoSlug, 'acme/platform-api');
  assert.equal(gh.normalized?.apiBaseUrl, 'https://api.github.com');

  const badUrl = validateRepoConnectorInput('code', {
    provider: 'gitlab',
    repoSlug: 'acme/web',
    apiBaseUrl: 'http://169.254.169.254/latest/meta-data',
  });
  assert.equal(badUrl.ok, false);
  assert.ok(badUrl.errors.some(e => e.toLowerCase().includes('https')));

  const badLocal = validateApiBaseUrl('https://127.0.0.1:8080/api', 'gitlab');
  assert.equal(badLocal.ok, false);

  const badBranch = validateRepoConnectorInput('code', {
    provider: 'github',
    repoSlug: 'acme/web',
    targetBranch: 'main..evil',
  });
  assert.equal(badBranch.ok, false);

  const badSlug = validateRepoConnectorInput('code', {
    provider: 'github',
    repoSlug: 'not-a-slug',
  });
  assert.equal(badSlug.ok, false);

  const lin = validateRepoConnectorInput('ops', {
    provider: 'linear',
    projectKey: 'SRE',
  });
  assert.equal(lin.ok, true);
  assert.equal(lin.normalized?.projectKey, 'SRE');

  const linMissing = validateRepoConnectorInput('ops', { provider: 'linear' });
  assert.equal(linMissing.ok, false);
});

test('serializePublicConnectorBinding strips raw tokens and exposes masked token metadata', () => {
  const pub = serializePublicConnectorBinding({
    slotId: 'code',
    provider: 'github',
    repoSlug: 'acme/app',
    targetBranch: 'release/v2',
    token: 'ghp_secretValue9876',
    enabled: true,
  });
  assert.equal('token' in pub, false);
  assert.equal(pub.hasToken, true);
  assert.equal(pub.maskedToken, 'ghp_••••9876');
  assert.equal(pub.connected, true);
  assert.equal(maskConnectorSecret('short'), '••••••');
});

test('normalizeSlotConnectorProvider maps aliases cleanly', () => {
  assert.equal(normalizeSlotConnectorProvider('gh'), 'github');
  assert.equal(normalizeSlotConnectorProvider('GitLab'), 'gitlab');
  assert.equal(normalizeSlotConnectorProvider('github_actions'), 'ci');
  assert.equal(normalizeSlotConnectorProvider('workspace'), 'google_workspace');
});

test('buildCodePackBriefSummary surfaces repo status, failing checks, open PRs, and linked slots', () => {
  const empty = buildCodePackBriefSummary({ sessions: [], connectors: [] });
  assert.match(empty.headline, /Local Repo Status ready/i);

  const populated = buildCodePackBriefSummary({
    sessions: [
      { sessionId: 's1', title: 'Auth refactor', branch: 'feat/auth', modifiedCount: 4, errorCount: 2, warningCount: 1 },
    ],
    connectors: [
      serializePublicConnectorBinding({ slotId: 'architecture', provider: 'github', repoSlug: 'acme/rfcs', targetBranch: 'main' }),
      serializePublicConnectorBinding({ slotId: 'code', provider: 'github', repoSlug: 'acme/app', targetBranch: 'main' }),
      serializePublicConnectorBinding({ slotId: 'ops', provider: 'linear', projectKey: 'OPS' }),
    ],
    openPrCount: 3,
  });
  assert.match(populated.headline, /1 worktree/);
  assert.match(populated.headline, /feat\/auth/);
  assert.match(populated.headline, /4 modified/);
  assert.match(populated.headline, /2 failing checks/);
  assert.match(populated.headline, /3 open PRs/);
  assert.match(populated.headline, /3\/3 Repo\/CI slots linked/);
  assert.ok(populated.rows.some(r => r.tag === 'Failing'));
  assert.ok(populated.rows.some(r => r.tag === 'PR Stack'));
});

test('getDomainPackChromeCopy switches between Code-native and Study chrome copy', () => {
  const codeCopy = getDomainPackChromeCopy({ id: 'software-engineering', name: 'Code' });
  assert.equal(codeCopy.isCodePack, true);
  assert.equal(codeCopy.briefKicker, 'Repo & CI Brief');
  assert.equal(codeCopy.quickActionLabel, 'Code Worktree');
  assert.ok(codeCopy.starterButtons.every(b => !/weak topics|mistake radar/i.test(b.label)));
  assert.ok(codeCopy.starterButtons.some(b => /repo status/i.test(b.label)));
  assert.ok(codeCopy.starterButtons.some(b => /failing tests/i.test(b.label)));
  assert.ok(codeCopy.starterButtons.some(b => /open prs/i.test(b.label)));

  const studyCopy = getDomainPackChromeCopy({ id: 'sbi-po-2027', name: 'SBI PO 2027' });
  assert.equal(studyCopy.isCodePack, false);
  assert.equal(studyCopy.briefKicker, "Today's Brief");
  assert.ok(studyCopy.starterButtons.some(b => /weak topics drill/i.test(b.label)));
  assert.ok(studyCopy.starterButtons.every(b => !/coding agent/i.test(b.label)));
});

test('getPackFunctionScope strictly separates Code pack and SBI PO study pack functions', () => {
  const codeScope = getPackFunctionScope({ id: 'software-engineering', name: 'Code' });
  assert.equal(codeScope.profile, 'code');
  assert.equal(codeScope.showStudio, false);
  assert.equal(codeScope.showAudioCoach, false);
  assert.equal(codeScope.showCardsDueStat, false);
  assert.equal(codeScope.showCodeWorkbench, true);
  assert.equal(codeScope.showCodeSlashTools, true);
  assert.equal(codeScope.navPacksLabel, 'Docs');
  assert.equal(codeScope.navJourneyLabel, 'Risk Log');
  assert.equal(codeScope.mobileArtifactsLabel, 'Artifacts / Code');

  const studyScope = getPackFunctionScope({ id: 'sbi-po-2027', name: 'SBI PO 2027' });
  assert.equal(studyScope.profile, 'study');
  assert.equal(studyScope.showStudio, true);
  assert.equal(studyScope.showAudioCoach, true);
  assert.equal(studyScope.showCardsDueStat, true);
  assert.equal(studyScope.showCodeWorkbench, false);
  assert.equal(studyScope.showCodeSlashTools, false);
  assert.equal(studyScope.navPacksLabel, 'Packs');
  assert.equal(studyScope.navJourneyLabel, 'Journey');
  assert.equal(studyScope.mobileArtifactsLabel, 'Artifacts');

  assert.equal(isCodeOnlySlashCommand('/code'), true);
  assert.equal(isCodeOnlySlashCommand('lsp'), true);
  assert.equal(isCodeOnlySlashCommand('sandbox'), true);
  assert.equal(isCodeOnlySlashCommand('dispatch'), false);
  assert.equal(isCodeOnlySlashCommand('btw'), false);
  assert.equal(isCodeOnlySlashCommand('compact'), false);
});

test('getStudyRuntimeFeatureDefaults disables Bucket-1 & Bucket-3 overhead for study packs and keeps Code packs enabled', () => {
  const sbi = getStudyRuntimeFeatureDefaults({ id: 'sbi-po-2027', name: 'SBI PO 2027' });
  assert.equal(sbi.isCodePack, false);
  assert.equal(sbi.enableFocusTools, false);
  assert.equal(sbi.enablePlanCache, false);
  assert.equal(sbi.enableSleepTimeCompute, false);
  assert.equal(sbi.enableSpeculativeToolCache, false);
  assert.equal(sbi.enableIptc, false);
  assert.equal(sbi.enableSharedContextStore, false);
  assert.equal(sbi.enableCheckpointElision, false);

  const research = getStudyRuntimeFeatureDefaults({ id: 'general-research', name: 'Research' });
  assert.equal(research.isCodePack, false);
  assert.equal(research.enableFocusTools, false);
  assert.equal(research.enablePlanCache, false);
  assert.equal(research.enableSleepTimeCompute, false);
  assert.equal(research.enableSpeculativeToolCache, false);
  assert.equal(research.enableIptc, false);
  assert.equal(research.enableSharedContextStore, false);
  assert.equal(research.enableCheckpointElision, false);

  const code = getStudyRuntimeFeatureDefaults({ id: 'software-engineering', name: 'Code' });
  assert.equal(code.isCodePack, true);
  assert.equal(code.enableFocusTools, 'auto');
  assert.equal(code.enablePlanCache, true);
  assert.equal(code.enableSleepTimeCompute, true);
  assert.equal(code.enableSpeculativeToolCache, true);
  assert.equal(code.enableIptc, true);
  assert.equal(code.enableSharedContextStore, true);
  assert.equal(code.enableCheckpointElision, true);

  // Prompt boundary: SBI PO omits Focus, SCS, and I-PTC guidance unless opted in
  const sbiPrompt = buildToolInstructionsSection('worker', {
    activePack: { id: 'sbi-po-2027', name: 'SBI PO 2027' },
  });
  assert.doesNotMatch(sbiPrompt, /start_focus|scs_read|ptc_exec/);
  assert.match(sbiPrompt, /search_kb_hybrid/);

  const optInPrompt = buildToolInstructionsSection('worker', {
    activePack: { id: 'sbi-po-2027', name: 'SBI PO 2027' },
    enableFocusTools: true,
    enableSharedContextStore: true,
    enableIptc: true,
  });
  assert.match(optInPrompt, /start_focus/);
  assert.match(optInPrompt, /scs_read/);
  assert.match(optInPrompt, /ptc_exec/);

  const codePrompt = buildToolInstructionsSection('worker', {
    activePack: { id: 'software-engineering', name: 'Code' },
  });
  assert.match(codePrompt, /start_focus/);
  assert.match(codePrompt, /scs_read/);
  assert.match(codePrompt, /ptc_exec/);
});
