import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";

import {
  DEFAULT_DOMAIN_PACK_ID,
  MIN_PACK_SLOTS,
  MAX_PACK_SLOTS,
  BUILTIN_DOMAIN_PACKS,
  DEFAULT_CODE_AUTONOMOUS_TOOL_ALLOWLIST,
  isBuiltInDomainPackId,
  getBuiltInDomainPack,
  normalizeAutonomousCodingProfile,
  normalizeDomainPack,
  resolveAutonomousCodingProfile,
  validateDomainPackCandidate,
  mergeDomainPacksRegistry,
  duplicateDomainPack,
  computeMilestoneDays,
  serializeDomainPackToJson,
  parseDomainPackFromJson,
  serializeDomainPackToMarkdown,
  parseDomainPackFromMarkdown,
  parseDomainPackImport,
  validateApiBaseUrl,
  validateRepoConnectorInput,
  buildCodePackBriefSummary,
} from "../web/lib/domain-packs-core.mjs";
import { resolvePackManifestById } from "../web/lib/packs-core.mjs";

import {
  resolveWorkspaceSlots,
  routeWorkspaceSlot,
  buildMorningBriefPayload,
  getWorkspaceToolDeclarations,
} from "../web/lib/workspace-core.mjs";

import {
  getPackRoutineTemplates,
} from "../web/lib/duet-core.mjs";

import {
  getPackProspectiveIntentions,
} from "../web/lib/proactivity-core.mjs";

import {
  getPackStandingRulePresets,
} from "../web/lib/standing-rules-core.mjs";

import {
  getPackSandboxSnippets,
} from "../web/lib/sandbox-core.mjs";

import {
  setInMemorySlotToken,
  getActiveWorkspaceTokens,
  getWorkspaceSlotStatuses,
  buildWorkspaceTokenHeader,
} from "../web/lib/firebase-workspace-auth.mjs";

import { createLocalEdgeRouter } from "../server-edge.mjs";

async function startEdgeTestApp() {
  const edge = createLocalEdgeRouter({
    dbPath: ":memory:",
    startScheduler: false,
  });
  const app = express();
  app.use(express.json());
  app.use("/api/edge", edge.router);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/edge`;

  return {
    edge,
    baseUrl,
    origin: `http://127.0.0.1:${port}`,
    close: async () => {
      edge.close();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

test("builtin domain packs preserve SBI PO 2027 default and ship General Research & Software Engineering packs", () => {
  assert.equal(DEFAULT_DOMAIN_PACK_ID, "sbi-po-2027");
  assert.equal(MIN_PACK_SLOTS, 1);
  assert.equal(MAX_PACK_SLOTS, 5);
  assert.equal(BUILTIN_DOMAIN_PACKS.length, 3);

  const sbi = getBuiltInDomainPack("sbi-po-2027");
  assert.equal(sbi.id, "sbi-po-2027");
  assert.equal(sbi.workspaceSlots.length, 5);
  assert.deepEqual(
    sbi.workspaceSlots.map(s => s.id),
    ["reasoning", "maths", "english", "ga", "misc"]
  );
  assert.equal(sbi.capabilities.rapidCalcEnabled, true);
  assert.equal(sbi.milestones.length, 2);
  assert.equal(sbi.autonomousProfile, undefined);
  assert.equal(resolveAutonomousCodingProfile(sbi), null);

  const research = getBuiltInDomainPack("general-research");
  assert.equal(research.id, "general-research");
  assert.equal(research.workspaceSlots.length, 2);
  assert.deepEqual(research.workspaceSlots.map(s => s.id), ["primary", "reading"]);
  assert.equal(research.capabilities.rapidCalcEnabled, false);
  assert.equal(research.milestones.length, 0);
  assert.equal(research.autonomousProfile, undefined);

  const swe = getBuiltInDomainPack("software-engineering");
  assert.equal(swe.id, "software-engineering");
  assert.equal(swe.name, "Code");
  assert.equal(swe.shortLabel, "Code");
  assert.equal(swe.workspaceSlots.length, 3);
  assert.deepEqual(swe.workspaceSlots.map(s => s.id), ["architecture", "code", "ops"]);
  assert.equal(swe.capabilities.rapidCalcEnabled, false);
  assert.equal(swe.milestones.length, 0);
  assert.ok(swe.autonomousProfile);
  assert.equal(swe.autonomousProfile.permissionMode, "auto");
  assert.equal(swe.autonomousProfile.maxRounds, 80);
  assert.equal(swe.autonomousProfile.verificationRequirements.requireTests, true);
  assert.equal(swe.autonomousProfile.verificationRequirements.requireTypecheck, true);
  assert.deepEqual(swe.autonomousProfile.defaultToolAllowlist, DEFAULT_CODE_AUTONOMOUS_TOOL_ALLOWLIST);
  assert.equal(swe.autonomousProfile.defaultToolAllowlist.includes("code_git_pr"), false);
  assert.ok(swe.autonomousProfile.starterWorkflows.length >= 3);

  const customAuto = normalizeAutonomousCodingProfile({
    permissionMode: "invalid_mode",
    maxRounds: 999,
    defaultToolAllowlist: ["code_read_file", "code_read_file", "bad tool name!"],
    verificationRequirements: { minPassingChecks: 99, requireSecurityAudit: true },
  });
  assert.equal(customAuto.permissionMode, "auto");
  assert.equal(customAuto.maxRounds, 120);
  assert.deepEqual(customAuto.defaultToolAllowlist, ["code_read_file"]);
  assert.equal(customAuto.verificationRequirements.minPassingChecks, 6);
  assert.equal(customAuto.verificationRequirements.requireSecurityAudit, true);

  const resolvedSwe = resolveAutonomousCodingProfile(swe, { maxRounds: 16 });
  assert.equal(resolvedSwe.maxRounds, 16);
  assert.equal(resolvedSwe.permissionMode, "auto");

  assert.equal(isBuiltInDomainPackId("software-engineering"), true);
  assert.equal(isBuiltInDomainPackId("custom-pack"), false);
});

test("validateDomainPackCandidate enforces 1..5 slot bounds, labels, unique slot IDs, and ISO dates", () => {
  const emptyName = validateDomainPackCandidate({
    name: " ",
    workspaceSlots: [{ id: "main", label: "Main" }],
  });
  assert.equal(emptyName.ok, false);
  assert.ok(emptyName.errors.some(e => /name/i.test(e)));

  const zeroSlots = validateDomainPackCandidate({
    name: "Zero Slots",
    workspaceSlots: [],
  });
  assert.equal(zeroSlots.ok, false);
  assert.ok(zeroSlots.errors.some(e => /between 1 and 5/i.test(e)));

  const sixSlots = validateDomainPackCandidate({
    name: "Six Slots",
    workspaceSlots: [
      { id: "s1", label: "S1" },
      { id: "s2", label: "S2" },
      { id: "s3", label: "S3" },
      { id: "s4", label: "S4" },
      { id: "s5", label: "S5" },
      { id: "s6", label: "S6" },
    ],
  });
  assert.equal(sixSlots.ok, false);
  assert.ok(sixSlots.errors.some(e => /between 1 and 5/i.test(e)));

  const dupSlotIds = validateDomainPackCandidate({
    name: "Dup Slots",
    workspaceSlots: [
      { id: "work", label: "Work" },
      { id: "work", label: "Work Two" },
    ],
  });
  assert.equal(dupSlotIds.ok, false);
  assert.ok(dupSlotIds.errors.some(e => /Duplicate/i.test(e)));

  const badMilestone = validateDomainPackCandidate({
    name: "Bad Date Pack",
    workspaceSlots: [{ id: "main", label: "Main" }],
    milestones: [{ label: "Launch", targetDateIso: "not-a-date" }],
  });
  assert.equal(badMilestone.ok, false);
  assert.ok(badMilestone.errors.some(e => /YYYY-MM-DD/i.test(e)));

  const validOneSlot = validateDomainPackCandidate({
    id: "medical-study",
    name: "Medical Board Prep",
    workspaceSlots: [{ id: "anatomy", label: "Anatomy & Clinics", keywords: ["anatomy", "cardiology"] }],
    milestones: [{ id: "step1", label: "Board Step 1", targetDateIso: "2027-06-15" }],
  });
  assert.equal(validOneSlot.ok, true);
  assert.equal(validOneSlot.pack.workspaceSlots.length, 1);
  assert.equal(validOneSlot.pack.milestones.length, 1);
});

test("JSON and Markdown domain pack export/import round-trips cleanly and rejects invalid syntax", () => {
  const swe = getBuiltInDomainPack("software-engineering");
  const jsonText = serializeDomainPackToJson(swe);
  const parsedJson = parseDomainPackFromJson(jsonText);
  assert.equal(parsedJson.ok, true);
  assert.equal(parsedJson.format, "json");
  assert.equal(parsedJson.pack.id, "software-engineering");
  assert.equal(parsedJson.pack.workspaceSlots.length, 3);
  assert.equal(parsedJson.pack.workflows.routineTemplates.length, swe.workflows.routineTemplates.length);
  assert.equal(parsedJson.pack.autonomousProfile.permissionMode, "auto");
  assert.equal(parsedJson.pack.autonomousProfile.starterWorkflows.length, swe.autonomousProfile.starterWorkflows.length);

  const mdText = serializeDomainPackToMarkdown(swe);
  assert.match(mdText, /^---\nschema: aikb-domain-pack\/v1/);
  const parsedMd = parseDomainPackFromMarkdown(mdText);
  assert.equal(parsedMd.ok, true);
  assert.equal(parsedMd.format, "markdown");
  assert.equal(parsedMd.pack.id, "software-engineering");
  assert.deepEqual(
    parsedMd.pack.workspaceSlots.map(s => s.id),
    ["architecture", "code", "ops"]
  );
  assert.equal(parsedMd.pack.capabilities.rapidCalcEnabled, false);
  assert.ok(parsedMd.pack.persona.coordinatorPrompt.includes("Principal Software Engineer"));
  assert.equal(parsedMd.pack.autonomousProfile.permissionMode, "auto");
  assert.equal(parsedMd.pack.autonomousProfile.maxRounds, swe.autonomousProfile.maxRounds);

  const autoImportMd = parseDomainPackImport(mdText);
  assert.equal(autoImportMd.ok, true);
  assert.equal(autoImportMd.format, "markdown");

  const badJson = parseDomainPackImport("{ broken json");
  assert.equal(badJson.ok, false);
  assert.match(badJson.errors[0], /Invalid JSON/i);

  const badMd = parseDomainPackImport("# No frontmatter heading");
  assert.equal(badMd.ok, false);
  assert.match(badMd.errors[0], /frontmatter/i);
});

test("dynamic 1-to-5 workspace routing, declarations, and morning brief support custom pack slots", () => {
  const swe = getBuiltInDomainPack("software-engineering");
  const sweSlots = resolveWorkspaceSlots(swe);
  assert.equal(sweSlots.length, 3);

  const decls = getWorkspaceToolDeclarations({ includeWrites: true, slotDefs: sweSlots });
  const calList = decls.find(d => d.name === "ws_calendar_list_events");
  assert.ok(calList);
  assert.deepEqual(calList.parameters.properties.slot.enum, ["auto", "architecture", "code", "ops"]);

  const routeOps = routeWorkspaceSlot({
    query: "Check Kubernetes deploy rollback postmortem schedule",
    slotDefs: sweSlots,
  });
  assert.equal(routeOps.slot, "ops");

  const routeArch = routeWorkspaceSlot({
    topicScope: "rfc design latency",
    slotDefs: sweSlots,
  });
  assert.equal(routeArch.slot, "architecture");

  const brief = buildMorningBriefPayload({
    slotDefs: sweSlots,
    pack: swe,
    connectedSlotProfiles: {
      architecture: { email: "arch@example.com", connected: true },
      ops: { email: "ops@example.com", connected: true },
    },
    slotResults: {
      architecture: { connected: true, events: [{ summary: "RFC Review" }], messages: [], tasks: [] },
      code: { connected: false, error: "401" },
      ops: { connected: true, events: [], messages: [{ subject: "Prod Alert: Latency spike", unread: true }], tasks: [{ title: "Deploy v2", status: "needsAction" }] },
    },
  });
  assert.equal(brief.packId, "software-engineering");
  assert.deepEqual(Object.keys(brief.slotSummaries), ["architecture", "code", "ops"]);
  assert.equal(brief.slotSummaries.architecture.connected, true);
  assert.equal(brief.slotSummaries.ops.connected, true);
  assert.equal(brief.calendarEvents.length, 1);
  assert.equal(brief.alerts.length, 1);
  assert.equal(brief.tasksDue.length, 1);
});

test("pack-scoped workflow helpers return tailored routines, intentions, standing rules, and sandbox snippets", () => {
  const sbi = getBuiltInDomainPack("sbi-po-2027");
  const swe = getBuiltInDomainPack("software-engineering");
  const res = getBuiltInDomainPack("general-research");

  assert.notEqual(
    getPackRoutineTemplates(sbi)[0].title,
    getPackRoutineTemplates(swe)[0].title
  );
  assert.ok(getPackProspectiveIntentions(swe).length >= 2);
  assert.ok(getPackProspectiveIntentions(res).length >= 2);
  assert.ok(getPackStandingRulePresets(swe).some(p => /RFCs|Ops|WASM/i.test(p.label)));
  assert.ok(getPackSandboxSnippets(swe).length >= 2);
  assert.ok(computeMilestoneDays("2099-01-01", Date.parse("2098-12-22T00:00:00Z")) >= 10);
});

test("firebase-workspace-auth isolates in-memory tokens and headers by packId and slotId", () => {
  const sbi = getBuiltInDomainPack("sbi-po-2027");
  const swe = getBuiltInDomainPack("software-engineering");

  setInMemorySlotToken("reasoning", {
    accessToken: "tok-sbi-reasoning",
    email: "sbi.reason@example.com",
    pack: sbi,
  });
  setInMemorySlotToken("ops", {
    accessToken: "tok-swe-ops",
    email: "swe.ops@example.com",
    pack: swe,
  });

  assert.equal(getActiveWorkspaceTokens({ pack: sbi }).reasoning, "tok-sbi-reasoning");
  assert.equal(getActiveWorkspaceTokens({ pack: swe }).ops, "tok-swe-ops");
  assert.equal(getActiveWorkspaceTokens({ pack: swe }).reasoning, undefined);

  const sweStatuses = getWorkspaceSlotStatuses({ pack: swe });
  assert.equal(sweStatuses.length, 3);
  assert.equal(sweStatuses.find(s => s.slot === "ops")?.connected, true);
  assert.equal(sweStatuses.find(s => s.slot === "code")?.connected, false);

  const headerObj = buildWorkspaceTokenHeader({ pack: swe });
  assert.equal(headerObj["X-Domain-Pack-Id"], "software-engineering");
  const parsedHeader = JSON.parse(headerObj["X-Google-Workspace-Tokens"]);
  assert.equal(parsedHeader.ops, "tok-swe-ops");
  assert.equal(parsedHeader.reasoning, undefined);
});

test("mergeDomainPacksRegistry and duplicateDomainPack manage built-in overrides and custom clones", () => {
  const swe = getBuiltInDomainPack("software-engineering");
  const clone = duplicateDomainPack(swe, BUILTIN_DOMAIN_PACKS, "Frontend Platform");
  assert.equal(clone.id, "frontend-platform");
  assert.equal(clone.isBuiltIn, false);

  const merged = mergeDomainPacksRegistry([...BUILTIN_DOMAIN_PACKS, clone], "frontend-platform");
  assert.equal(merged.packs.length, 4);
  assert.equal(merged.activePackId, "frontend-platform");
  assert.equal(merged.activePack.name, "Frontend Platform");
  assert.equal(merged.packs.find(p => p.id === "sbi-po-2027")?.hasOverride, false);
  assert.equal(merged.packs.find(p => p.id === "software-engineering")?.hasOverride, false);
});

test("server-edge persists domain packs, active selection, imports, and rejects invalid pack payloads", async () => {
  const ctx = await startEdgeTestApp();
  try {
    const boot = await fetch(`${ctx.baseUrl}/auth/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ctx.origin },
      body: JSON.stringify({ passcode: "domain-pack-secret-123" }),
    });
    assert.equal(boot.status, 201);
    const cookie = String(boot.headers.get("set-cookie") || "").split(";")[0];

    const listRes = await fetch(`${ctx.baseUrl}/domain-packs`, {
      headers: { Cookie: cookie },
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.activePackId, "sbi-po-2027");
    assert.equal(listJson.packs.length, 3);

    const activateRes = await fetch(`${ctx.baseUrl}/domain-packs/active`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: ctx.origin },
      body: JSON.stringify({ packId: "software-engineering" }),
    });
    assert.equal(activateRes.status, 200);
    const actJson = await activateRes.json();
    assert.equal(actJson.activePackId, "software-engineering");

    const invalidSave = await fetch(`${ctx.baseUrl}/domain-packs/bad-pack`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: ctx.origin },
      body: JSON.stringify({ name: "No Slots", workspaceSlots: [] }),
    });
    assert.equal(invalidSave.status, 400);

    const customRes = await fetch(`${ctx.baseUrl}/domain-packs/ml-research`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: ctx.origin },
      body: JSON.stringify({
        name: "ML Research Lab",
        shortLabel: "ML Lab",
        workspaceSlots: [
          { id: "papers", label: "Papers & Preprints", keywords: ["arxiv", "transformer"] },
          { id: "evals", label: "Benchmarks & Evals", keywords: ["benchmark", "eval"] },
        ],
      }),
    });
    assert.equal(customRes.status, 200);
    const customJson = await customRes.json();
    assert.equal(customJson.pack.id, "ml-research");
    assert.equal(customJson.packs.length, 4);

    const mdSample = serializeDomainPackToMarkdown(normalizeDomainPack({
      id: "product-ops",
      name: "Product Strategy",
      workspaceSlots: [{ id: "roadmap", label: "Roadmap & Specs" }],
    }));
    const impRes = await fetch(`${ctx.baseUrl}/domain-packs/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: ctx.origin },
      body: JSON.stringify({ rawText: mdSample, activate: true }),
    });
    assert.equal(impRes.status, 200);
    const impJson = await impRes.json();
    assert.equal(impJson.pack.id, "product-ops");
    assert.equal(impJson.activePackId, "product-ops");

    const delCustom = await fetch(`${ctx.baseUrl}/domain-packs/product-ops`, {
      method: "DELETE",
      headers: { Cookie: cookie, Origin: ctx.origin },
    });
    assert.equal(delCustom.status, 200);
    const delJson = await delCustom.json();
    assert.ok(!delJson.packs.some(p => p.id === "product-ops"));
    assert.equal(delJson.activePackId, "sbi-po-2027");
  } finally {
    await ctx.close();
  }
});

test("autonomous coding tool allowlist includes code_spawn_subagent and code_task_board", () => {
  assert.ok(DEFAULT_CODE_AUTONOMOUS_TOOL_ALLOWLIST.includes("code_spawn_subagent"));
  assert.ok(DEFAULT_CODE_AUTONOMOUS_TOOL_ALLOWLIST.includes("code_task_board"));
  const swe = getBuiltInDomainPack("software-engineering");
  assert.ok(swe.autonomousProfile.defaultToolAllowlist.includes("code_spawn_subagent"));
  assert.ok(swe.autonomousProfile.defaultToolAllowlist.includes("code_task_board"));
});

test("validateApiBaseUrl blocks RFC 8215 local NAT64, Teredo, discard, documentation, and IPv4-translated IPv6", () => {
  const blocked = [
    "https://[64:ff9b:1::127.0.0.1]/api",
    "https://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/api",
    "https://[100::1]/api",
    "https://[2001:db8::1]/api",
    "https://[::ffff:0:127.0.0.1]/api",
  ];
  for (const url of blocked) {
    assert.equal(validateApiBaseUrl(url).ok, false, `Expected blocked SSRF URL: ${url}`);
  }
  assert.equal(validateApiBaseUrl("https://[2001:4860:4860::8888]/api").ok, true);
  assert.equal(validateApiBaseUrl("https://api.github.com").ok, true);
});

test("Phase 10 TRL-3 P2: validates overlong branch refs before truncation, sanitizes brief counters, and routes non-code pack hints to study", () => {
  const longLockBranch = `feature/${"a".repeat(95)}.lock`;
  assert.ok(longLockBranch.length > 100);
  const branchCheck = validateRepoConnectorInput("code", {
    provider: "github",
    repoSlug: "owner/repo",
    targetBranch: longLockBranch,
  });
  assert.equal(branchCheck.ok, false);
  assert.ok(branchCheck.errors.some(e => /100 characters|\.lock|invalid git ref/i.test(e)));

  const brief = buildCodePackBriefSummary({
    sessions: [
      { modifiedCount: -5, errorCount: Number.NaN, warningCount: Number.POSITIVE_INFINITY, branch: "main" },
      { modifiedCount: 3.9, errorCount: 2, warningCount: 1, branch: "main" },
    ],
    openPrCount: -3,
  });
  assert.equal(brief.modifiedFilesCount, 3);
  assert.equal(brief.errorCount, 2);
  assert.equal(brief.warningCount, 1);
  assert.equal(brief.openPrCount, 0);

  for (const id of ["coding-pack-history", "software-engineering-upsc", "code-pack-reading"]) {
    const manifest = resolvePackManifestById(id);
    assert.equal(manifest.profile, "study", `Expected study profile for ${id}`);
  }
  assert.equal(resolvePackManifestById("software-engineering").profile, "code");
});



