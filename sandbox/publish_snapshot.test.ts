import assert from "node:assert/strict";
import { test } from "node:test";

import { planUpdate, publish } from "./publish_snapshot.ts";

test("a first publication writes only the new identifier", () => {
  assert.deepEqual(planUpdate([], "snap_new"), { previous: null, writes: [{ key: "SANDBOX_SNAPSHOT_ID", value: "snap_new" }] });
});

test("the identifier being replaced becomes the rollback target", () => {
  const plan = planUpdate([{ key: "SANDBOX_SNAPSHOT_ID", value: "snap_old" }, { key: "OTHER", value: "x" }], "snap_new");
  assert.equal(plan.previous, "snap_old");
  assert.deepEqual(plan.writes, [
    { key: "SANDBOX_SNAPSHOT_ID", value: "snap_new" },
    { key: "SANDBOX_SNAPSHOT_PREVIOUS", value: "snap_old" },
  ]);
});

test("publishing the same identifier twice does not overwrite the rollback target", () => {
  const plan = planUpdate([{ key: "SANDBOX_SNAPSHOT_ID", value: "snap_same" }, { key: "SANDBOX_SNAPSHOT_PREVIOUS", value: "snap_prev" }], "snap_same");
  assert.equal(plan.previous, null);
  assert.deepEqual(plan.writes, [{ key: "SANDBOX_SNAPSHOT_ID", value: "snap_same" }]);
});

test("an identifier that looks wrong is refused", () => {
  for (const bad of ["", "ab", "has space", "semi;colon", "x".repeat(201), "../etc"]) {
    assert.throws(() => planUpdate([], bad), /looks wrong/);
  }
});

const ENV = { VERCEL_TOKEN: "tok", VERCEL_TEAM_ID: "team_1", VERCEL_PROJECT_ID: "prj_1" };

function fakeFetch(envs: unknown[], failOn?: string) {
  const calls: { url: string; method: string; body: string | undefined; auth: string | undefined }[] = [];
  const doFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = init?.headers as Record<string, string> | undefined;
    calls.push({ url, method, body: init?.body as string | undefined, auth: headers?.authorization });
    if (failOn !== undefined && url.includes(failOn)) return new Response("no", { status: 500 });
    return new Response(JSON.stringify({ envs }), { status: 200 });
  };
  return { calls, doFetch };
}

test("publish lists the variables, upserts them with the token and starts the redeploy hook", async () => {
  const { calls, doFetch } = fakeFetch([{ key: "SANDBOX_SNAPSHOT_ID", value: "snap_old" }]);
  const plan = await publish({ ...ENV, VERCEL_DEPLOY_HOOK_URL: "https://hooks.example/deploy" }, "snap_new", doFetch);
  assert.equal(plan.previous, "snap_old");
  assert.equal(calls[0]?.method, "GET");
  assert.match(calls[0]?.url ?? "", /\/v9\/projects\/prj_1\/env\?teamId=team_1$/);
  const posts = calls.filter((c) => c.method === "POST" && c.url.includes("/v10/projects/"));
  assert.equal(posts.length, 2);
  assert.ok(posts.every((p) => p.auth === "Bearer tok" && p.url.endsWith("&upsert=true")));
  assert.deepEqual(posts.map((p) => JSON.parse(p.body ?? "{}").key), ["SANDBOX_SNAPSHOT_ID", "SANDBOX_SNAPSHOT_PREVIOUS"]);
  assert.equal(JSON.parse(posts[0]?.body ?? "{}").type, "plain"); // a snapshot identifier is not a secret
  assert.equal(calls.at(-1)?.url, "https://hooks.example/deploy");
});

test("without a deploy hook the variables are still written and nothing else is called", async () => {
  const { calls, doFetch } = fakeFetch([]);
  await publish(ENV, "snap_new", doFetch);
  assert.equal(calls.length, 2);
});

test("a failing API call stops the publication", async () => {
  await assert.rejects(publish(ENV, "snap_new", fakeFetch([], "/v10/").doFetch), /failed: 500/);
  await assert.rejects(publish(ENV, "snap_new", fakeFetch([], "/v9/").doFetch), /failed: 500/);
});

test("missing credentials are refused before any request", async () => {
  const { calls, doFetch } = fakeFetch([]);
  await assert.rejects(publish({ VERCEL_TOKEN: "tok" }, "snap_new", doFetch), /must be set/);
  assert.equal(calls.length, 0);
});
