import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  getCodingToolDeclarations,
  getPackFunctionScope,
  isCodeDomainPack,
  isCodeOnlySlashCommand,
} from '../web/lib/coding-session-core.mjs';
import { getBuiltInDomainPack } from '../web/lib/domain-packs-core.mjs';
import { buildToolInstructionsSection } from '../web/lib/project-core.mjs';
import { buildTutorSystemPromptLayoutCore } from '../web/lib/agent-runtime-core.mjs';
import { filterToolDeclarationsByScope } from '../web/lib/duet-core.mjs';

const sbiPoPack = getBuiltInDomainPack('sbi-po-2027');
const codePack = getBuiltInDomainPack('software-engineering');

test('isCodeDomainPack and getPackFunctionScope strictly separate SBI PO from Code pack', () => {
  assert.ok(sbiPoPack, 'sbi-po-2027 built-in pack must exist');
  assert.ok(codePack, 'software-engineering built-in pack must exist');

  assert.equal(isCodeDomainPack(sbiPoPack), false);
  assert.equal(isCodeDomainPack(codePack), true);

  const studyScope = getPackFunctionScope(sbiPoPack);
  assert.equal(studyScope.isCodePack, false);
  assert.equal(studyScope.showCodeSlashTools, false);
  assert.equal(studyScope.showCodeWorkbench, false);
  assert.equal(studyScope.showStudio, true);
  assert.equal(studyScope.showAudioCoach, true);

  const codeScope = getPackFunctionScope(codePack);
  assert.equal(codeScope.isCodePack, true);
  assert.equal(codeScope.showCodeSlashTools, true);
  assert.equal(codeScope.showCodeWorkbench, true);
  assert.equal(codeScope.showStudio, false);
});

test('buildToolInstructionsSection omits all code_* tool guidance in SBI PO and includes it in Code pack', () => {
  const studyTxt = buildToolInstructionsSection('worker', { activePack: sbiPoPack });
  assert.doesNotMatch(studyTxt, /Isolated Git Worktree/i);
  assert.doesNotMatch(studyTxt, /code_session_start/);
  assert.doesNotMatch(studyTxt, /code_edit_file/);
  assert.doesNotMatch(studyTxt, /code_apply_patch/);
  assert.doesNotMatch(studyTxt, /code_lsp_/);
  assert.doesNotMatch(studyTxt, /coding or research subtasks/i);
  assert.match(studyTxt, /5-Layer Knowledge Base/i);

  const codeTxt = buildToolInstructionsSection('worker', { activePack: codePack });
  assert.match(codeTxt, /Isolated Git Worktree/i);
  assert.match(codeTxt, /code_session_start/);
  assert.match(codeTxt, /code_edit_file/);
  assert.match(codeTxt, /code_lsp_|lsp_symbols/);
});

test('buildTutorSystemPromptLayoutCore strips codingSessionContext, repoRulesContext, and planMode in SBI PO', () => {
  const studyLayout = buildTutorSystemPromptLayoutCore({
    activePack: sbiPoPack,
    toolsEnabled: true,
    codingSessionContext: 'SECRET_CODING_SESSION_BRANCH_XYZ',
    repoRulesContext: 'SECRET_CLAUDE_MD_REPO_RULE_XYZ',
    planMode: true,
  });
  const studyFull = String(studyLayout?.systemInstruction || '');
  assert.doesNotMatch(studyFull, /SECRET_CODING_SESSION_BRANCH_XYZ/);
  assert.doesNotMatch(studyFull, /SECRET_CLAUDE_MD_REPO_RULE_XYZ/);
  assert.doesNotMatch(studyFull, /Plan Mode \(Read-Only Gate\)/i);
  assert.doesNotMatch(studyFull, /code_session_start/);

  const codeLayout = buildTutorSystemPromptLayoutCore({
    activePack: codePack,
    toolsEnabled: true,
    codingSessionContext: 'ACTIVE_CODING_SESSION_BRANCH_ABC',
    repoRulesContext: 'ACTIVE_CLAUDE_MD_REPO_RULE_ABC',
    planMode: true,
  });
  const codeFull = String(codeLayout?.systemInstruction || '');
  assert.match(codeFull, /ACTIVE_CODING_SESSION_BRANCH_ABC/);
  assert.match(codeFull, /ACTIVE_CLAUDE_MD_REPO_RULE_ABC/);
  assert.match(codeFull, /Plan Mode/i);
  assert.match(codeFull, /code_session_start/);
});

test('filterToolDeclarationsByScope removes all coding tools when isCodePack is false even if unrestricted', () => {
  const codingDecls = getCodingToolDeclarations();
  assert.ok(codingDecls.length >= 10, `expected >= 10 coding tools (consolidated via code_inspect), got ${codingDecls.length}`);
  assert.ok(codingDecls.some(d => d.name === 'code_inspect'), 'expected consolidated code_inspect dispatcher');
  const kbDecls = [{ name: 'search_kb_hybrid', description: 'KB search' }];

  const studyScoped = filterToolDeclarationsByScope({
    allowedConnectors: [],
    isCodePack: false,
    kbDeclarations: kbDecls,
    codingDeclarations: codingDecls,
  });
  assert.equal(studyScoped.codingDeclarations.length, 0);
  assert.equal(studyScoped.kbDeclarations.length, 1);

  const studyWildcard = filterToolDeclarationsByScope({
    allowedConnectors: ['*'],
    isCodePack: false,
    kbDeclarations: kbDecls,
    codingDeclarations: codingDecls,
  });
  assert.equal(studyWildcard.codingDeclarations.length, 0);
  assert.equal(studyWildcard.kbDeclarations.length, 1);

  const codeScoped = filterToolDeclarationsByScope({
    allowedConnectors: [],
    isCodePack: true,
    kbDeclarations: kbDecls,
    codingDeclarations: codingDecls,
  });
  assert.equal(codeScoped.codingDeclarations.length, codingDecls.length);
  assert.equal(codeScoped.kbDeclarations.length, 1);
});

test('isCodeOnlySlashCommand covers coding-only slash commands', () => {
  const codeCmds = [
    '/code',
    '/diff',
    '/rewind',
    '/lsp',
    '/goal',
    '/security',
    '/ship',
    '/hooks',
    '/skills',
    '/team',
    '/plan',
    '/test',
  ];
  for (const cmd of codeCmds) {
    assert.equal(isCodeOnlySlashCommand(cmd), true, `expected ${cmd} to be code-only`);
  }
  for (const shared of ['/btw', '/compact', '/context', '/dispatch', '/synthesize', '/web', '/clear']) {
    assert.equal(isCodeOnlySlashCommand(shared), false, `expected ${shared} to be allowed in study packs`);
  }
});

test('SBI PO Reasoning legitimately retains coding decoding topic keyword', () => {
  const serialized = JSON.stringify(sbiPoPack).toLowerCase();
  assert.match(serialized, /coding decoding/);
});

test('frontend & server source guards prevent regressions of pack-isolation leaks', () => {
  const read = rel => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

  const domainPacksTs = read('src/web/features/domain-packs.ts');
  assert.doesNotMatch(domainPacksTs, /appState\.planModeActive/);
  assert.match(domainPacksTs, /appState\.tutorPlanMode\s*=\s*false/);
  assert.match(domainPacksTs, /tutor-ctx-rules-wrap/);
  assert.match(domainPacksTs, /data-role="coder"/);

  const tutorChatTs = read('src/web/features/tutor-chat.ts');
  assert.match(tutorChatTs, /domainPackId:\s*pack\?\.id/);
  assert.match(tutorChatTs, /if\s*\(!isCodePack\)\s*return;\s*[\s\S]{0,280}api\/coding\/rules/);
  assert.match(tutorChatTs, /export function setPlanMode[\s\S]{0,160}isCodePack\s*&&\s*Boolean\(enabled\)/);

  const tutorCodingTs = read('src/web/features/tutor-coding.ts');
  assert.match(tutorCodingTs, /if\s*\(!isCodePack\s*&&\s*appState\.tutorArtifactMode\s*===\s*"code"\)/);

  const tasksTs = read('src/web/features/tasks.ts');
  assert.match(tasksTs, /function getActiveCodingSessionSnapshot[\s\S]{0,120}isCodePack\)\s*return null/);

  const appTs = read('src/web/app.ts');
  assert.doesNotMatch(appTs, /"Code Worktree"/);

  const chatLoopManagedTs = read('src/server/services/chat-loop-managed-loop.ts');
  const chatLoopToolCallTs = read('src/server/services/chat-loop-tool-call.ts');
  assert.match(chatLoopToolCallTs, /blockedByPackIsolation:\s*true/);
  assert.match(chatLoopManagedTs, /isCodePack:\s*isCodePackForRun/);

  const indexHtml = read('index.html');
  assert.doesNotMatch(indexHtml, /Context Budget &amp; Repo Rules/);
  assert.doesNotMatch(indexHtml, /Auto-discovered CLAUDE\.md/);
  assert.match(indexHtml, /<button[^>]*\bhidden\b[^>]*id="tutorPlanModeBtn"/);
  assert.match(indexHtml, /<button[^>]*\bhidden\b[^>]*id="tutorSlashCodeBtn"/);
  assert.match(indexHtml, /<button[^>]*\bhidden\b[^>]*id="artModeCodeBtn"/);
  assert.match(indexHtml, /class="tutor-routing-row hidden" data-role="coder"/);
  assert.match(indexHtml, /class="tutor-ctx-rules-wrap hidden"/);
});
