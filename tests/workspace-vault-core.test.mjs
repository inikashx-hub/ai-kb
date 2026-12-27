import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKSPACE_TOKEN_DEFAULT_TTL_SEC,
  WORKSPACE_TOKEN_EXPIRING_SOON_MS,
  createEmptyWorkspaceVault,
  evaluateVaultSlotLifecycle,
  formatWorkspaceTtlShort,
  isWorkspaceAuthFailure,
  markVaultSlotExpired,
  markVaultSlotExpiringNotified,
  mergeWorkspaceTokenMaps,
  normalizeWorkspaceVaultStore,
  removeVaultSlotRecord,
  resolveActiveVaultTokensForPack,
  summarizeVaultSlotStatuses,
  upsertVaultSlotRecords,
} from "../web/lib/workspace-vault-core.mjs";
import {
  decryptSecretPayloadAsync,
  encryptSecretPayloadAsync,
  isEncryptedSecretEnvelope,
} from "../web/lib/security-core.mjs";

test("workspace-vault-core: validates, stores, resolves, and redacts secrets cleanly", async () => {
  const now = 1_750_000_000_000;
  let vault = createEmptyWorkspaceVault(now);

  // Rejects invalid/too-short tokens or unknown slots
  const badRes = upsertVaultSlotRecords(vault, [
    { slot: "maths", accessToken: "short", email: "m@example.com" },
    { slot: "nonexistent_slot", accessToken: "ya29.valid-long-access-token-value-123" },
  ], { packId: "sbi-po-2027", nowMs: now });
  assert.equal(badRes.updatedSlots.length, 0);

  // Accepts valid slots and sets proper TTL + metadata
  const up = upsertVaultSlotRecords(vault, [
    {
      slot: "maths",
      accessToken: "ya29.maths-super-secret-oauth-token-123456",
      expiresInSec: WORKSPACE_TOKEN_DEFAULT_TTL_SEC,
      email: "maths.sbi@gmail.com",
      displayName: "Quant Account",
    },
    {
      slot: "ga",
      accessToken: "ya29.ga-super-secret-oauth-token-987654",
      expiresInSec: 300, // 5m -> expiringSoon
      email: "ga.sbi@gmail.com",
    },
  ], { packId: "sbi-po-2027", nowMs: now });
  vault = up.vault;
  assert.deepEqual(up.updatedSlots, ["maths", "ga"]);

  // Encrypt & decrypt roundtrip via security-core AES-256-GCM
  const sealed = await encryptSecretPayloadAsync(vault, "test-vault-seal-secret-32chars!!");
  assert.equal(isEncryptedSecretEnvelope(sealed), true);
  assert.equal(sealed.includes("ya29.maths-super-secret"), false);
  const unsealed = await decryptSecretPayloadAsync(sealed, "test-vault-seal-secret-32chars!!");
  const normalizedUnsealed = normalizeWorkspaceVaultStore(unsealed, { nowMs: now });

  // Active token resolution returns both active slots and flags expiringSoon
  const resolved = resolveActiveVaultTokensForPack(normalizedUnsealed, {
    packId: "sbi-po-2027",
    nowMs: now,
  });
  assert.equal(resolved.tokens.maths, "ya29.maths-super-secret-oauth-token-123456");
  assert.equal(resolved.tokens.ga, "ya29.ga-super-secret-oauth-token-987654");
  assert.equal(resolved.expiringSoonSlots.length, 1);
  assert.equal(resolved.expiringSoonSlots[0].slot, "ga");

  // Public summary NEVER leaks access tokens
  const statuses = summarizeVaultSlotStatuses(normalizedUnsealed, {
    packId: "sbi-po-2027",
    nowMs: now,
  });
  const serialized = JSON.stringify(statuses);
  assert.equal(serialized.includes("ya29."), false);
  const mathsStatus = statuses.find(s => s.slot === "maths");
  const gaStatus = statuses.find(s => s.slot === "ga");
  assert.equal(mathsStatus.connected, true);
  assert.equal(mathsStatus.vaultBacked, true);
  assert.equal(mathsStatus.expiringSoon, false);
  assert.equal(mathsStatus.needsReconnect, false);
  assert.equal(mathsStatus.email, "maths.sbi@gmail.com");
  assert.equal(gaStatus.connected, true);
  assert.equal(gaStatus.expiringSoon, true);
  assert.equal(formatWorkspaceTtlShort(WORKSPACE_TOKEN_EXPIRING_SOON_MS), "10m");
});

test("workspace-vault-core: merges transient browser tokens over vaulted tokens and tracks expiry/removal", () => {
  const now = 1_750_000_000_000;
  let { vault } = upsertVaultSlotRecords(createEmptyWorkspaceVault(now), [
    { slot: "maths", accessToken: "ya29.vaulted-maths-token-000111222", expiresInSec: 3500, email: "m@example.com" },
    { slot: "english", accessToken: "ya29.vaulted-english-token-333444", expiresInSec: 3500, email: "e@example.com" },
  ], { packId: "sbi-po-2027", nowMs: now });

  const resolved = resolveActiveVaultTokensForPack(vault, { packId: "sbi-po-2027", nowMs: now });
  const merged = mergeWorkspaceTokenMaps(
    { maths: "ya29.fresh-tab-maths-override-999" },
    resolved.tokens
  );
  assert.equal(merged.maths, "ya29.fresh-tab-maths-override-999");
  assert.equal(merged.english, "ya29.vaulted-english-token-333444");

  // Mark slot expired clears bearer secret but preserves email for Reconnect UX & enforces cooldown
  const exp1 = markVaultSlotExpired(vault, {
    packId: "sbi-po-2027",
    slot: "english",
    reason: "Invalid Credentials (401)",
    nowMs: now + 1000,
  });
  assert.equal(exp1.changed, true);
  assert.equal(exp1.shouldNotify, true);
  vault = exp1.vault;

  // Second mark within cooldown does not re-notify
  const exp2 = markVaultSlotExpired(vault, {
    packId: "sbi-po-2027",
    slot: "english",
    nowMs: now + 60_000,
  });
  assert.equal(exp2.shouldNotify, false);

  const stAfter = summarizeVaultSlotStatuses(vault, { packId: "sbi-po-2027", nowMs: now + 60_000 });
  const eng = stAfter.find(s => s.slot === "english");
  assert.equal(eng.connected, false);
  assert.equal(eng.needsReconnect, true);
  assert.equal(eng.email, "e@example.com");
  assert.match(eng.expiredReason, /Invalid Credentials/i);

  // Expiring notification deduplication
  const notif1 = markVaultSlotExpiringNotified(vault, { packId: "sbi-po-2027", slot: "maths", nowMs: now + 1000 });
  assert.equal(notif1.shouldNotify, true);
  const notif2 = markVaultSlotExpiringNotified(notif1.vault, { packId: "sbi-po-2027", slot: "maths", nowMs: now + 2000 });
  assert.equal(notif2.shouldNotify, false);

  // Remove slot deletes record completely
  const rem = removeVaultSlotRecord(notif2.vault, { packId: "sbi-po-2027", slot: "maths" });
  assert.equal(rem.removed, true);
  const lifeAfter = evaluateVaultSlotLifecycle(rem.vault.packs["sbi-po-2027"]?.maths, { nowMs: now + 2000 });
  assert.equal(lifeAfter.status, "disconnected");

  // Upstream auth error detector
  assert.equal(isWorkspaceAuthFailure(401, "Unauthorized"), true);
  assert.equal(isWorkspaceAuthFailure(403, "Quota exceeded"), false);
  assert.equal(isWorkspaceAuthFailure(403, "Token has been expired or revoked"), true);
});
