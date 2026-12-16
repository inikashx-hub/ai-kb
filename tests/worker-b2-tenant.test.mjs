import test from "node:test";
import assert from "node:assert/strict";
import workerB2, { normalizeAndValidateKey } from "../workers/worker-b2/worker.mjs";

test("worker-b2: accepts tenant-prefixed private keys while rejecting path traversal", () => {
  const valid = normalizeAndValidateKey("/tenants/team_alpha/vm-snapshots/ws_snap_1.tar.gz.enc");
  assert.equal(valid.status, "ok");
  assert.equal(valid.scope, "private_workspace");
  assert.equal(valid.workspaceId, "team_alpha");
  assert.equal(valid.writable, true);

  const legacy = normalizeAndValidateKey("/workspace/artifacts/test.html");
  assert.equal(legacy.status, "ok");
  assert.equal(legacy.scope, "private_workspace");
  assert.equal(legacy.workspaceId, "default");

  const traversal = normalizeAndValidateKey("/tenants/../secret/artifacts/a.json");
  assert.equal(traversal.status, "bad");

  const badExt = normalizeAndValidateKey("/tenants/team_alpha/artifacts/shell.sh");
  assert.equal(badExt.status, "forbidden");
});

test("worker-b2: enforces VAULT_SECRET on tenant-prefixed private PUT/GET requests", async () => {
  const stored = new Map();
  const env = {
    VAULT_SECRET: "vault-secret-123",
    B2_ENDPOINT: "s3.us-west-004.backblazeb2.com",
    B2_BUCKET: "aikb-bucket",
    B2_KEY_ID: "kid",
    B2_APP_KEY: "appkey",
    __FETCH_B2: async (url, init) => {
      if (init.method === "PUT") {
        stored.set(url, Buffer.from(init.body));
        return new Response("", { status: 200, headers: { ETag: '"etag1"' } });
      }
      if (init.method === "GET") {
        const val = stored.get(url);
        return val ? new Response(val, { status: 200 }) : new Response("Not Found", { status: 404 });
      }
      return new Response("", { status: 200 });
    },
  };

  const unauthResp = await workerB2.fetch(
    new Request("https://b2.example.com/tenants/team_alpha/snapshots/s1.json", {
      method: "PUT",
      body: JSON.stringify({ hello: "world" }),
    }),
    env
  );
  assert.equal(unauthResp.status, 401);

  const putResp = await workerB2.fetch(
    new Request("https://b2.example.com/tenants/team_alpha/snapshots/s1.json", {
      method: "PUT",
      headers: { "X-Vault-Token": "vault-secret-123", "Content-Type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
    }),
    env
  );
  assert.equal(putResp.status, 200);
  const putBody = await putResp.json();
  assert.equal(putBody.key, "tenants/team_alpha/snapshots/s1.json");
});
