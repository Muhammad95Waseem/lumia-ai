// Stores a verified snapshot identifier in the `lumia-api` project and triggers a redeploy (TD 8.6 step 4, 9).
// SANDBOX_SNAPSHOT_ID gets the new identifier and SANDBOX_SNAPSHOT_PREVIOUS the one it replaces (rollback).
//
// UNVERIFIED (gate IG-8): the Vercel REST routes and body fields below are written from memory of the API reference.
// First check: run `snapshot.yml` once. VERCEL_DEPLOY_HOOK_URL is a new, optional secret (a Deploy Hook of the
// lumia-api project): without it the variables are updated but the redeploy must be started by hand.

export interface EnvVar {
  id?: string;
  key: string;
  value?: string;
}

export interface Plan {
  previous: string | null;
  writes: { key: string; value: string }[];
}

const ID_KEY = "SANDBOX_SNAPSHOT_ID";
const PREVIOUS_KEY = "SANDBOX_SNAPSHOT_PREVIOUS";

/** Which variables to write. The old identifier moves to PREVIOUS only when it differs from the new one, so a
 * repeated run cannot overwrite the rollback target with the identifier it is about to publish. */
export function planUpdate(existing: EnvVar[], snapshotId: string): Plan {
  if (!/^[A-Za-z0-9_.:-]{3,200}$/.test(snapshotId)) throw new Error("the snapshot identifier looks wrong");
  const current = existing.find((e) => e.key === ID_KEY)?.value ?? null;
  const previous = current !== null && current !== snapshotId ? current : null;
  const writes = [{ key: ID_KEY, value: snapshotId }];
  if (previous !== null) writes.push({ key: PREVIOUS_KEY, value: previous });
  return { previous, writes };
}

type Fetch = typeof fetch;

async function call(doFetch: Fetch, url: string, token: string, init?: RequestInit): Promise<Response> {
  const response = await doFetch(url, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
  if (!response.ok) throw new Error(`${init?.method ?? "GET"} ${new URL(url).pathname} failed: ${response.status}`);
  return response;
}

export async function publish(
  env: Record<string, string | undefined>,
  snapshotId: string,
  doFetch: Fetch = fetch,
): Promise<Plan> {
  const { VERCEL_TOKEN: token, VERCEL_TEAM_ID: team, VERCEL_PROJECT_ID: project } = env;
  if (!token || !team || !project) throw new Error("VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID must be set");
  const base = `https://api.vercel.com`;
  const query = `teamId=${encodeURIComponent(team)}`;
  const listed = (await (await call(doFetch, `${base}/v9/projects/${encodeURIComponent(project)}/env?${query}`, token)).json()) as {
    envs?: EnvVar[];
  };
  const plan = planUpdate(listed.envs ?? [], snapshotId);
  for (const w of plan.writes) {
    const body = JSON.stringify({ key: w.key, value: w.value, type: "plain", target: ["production", "preview"] });
    await call(doFetch, `${base}/v10/projects/${encodeURIComponent(project)}/env?${query}&upsert=true`, token, { method: "POST", body });
  }
  if (env.VERCEL_DEPLOY_HOOK_URL) {
    const hook = await doFetch(env.VERCEL_DEPLOY_HOOK_URL, { method: "POST" });
    if (!hook.ok) throw new Error(`the deploy hook failed: ${hook.status}`);
    console.log("redeploy triggered");
  } else {
    console.log("VERCEL_DEPLOY_HOOK_URL is not set: start a redeploy of lumia-api by hand so that it uses the new snapshot");
  }
  return plan;
}

const isMain = process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const snapshotId = process.env.SNAPSHOT_ID;
  if (!snapshotId) {
    console.error("SNAPSHOT_ID must be set");
    process.exit(1);
  }
  publish(process.env, snapshotId)
    .then((plan) => console.log(`published ${snapshotId}; previous: ${plan.previous ?? "none"}`))
    .catch((error: unknown) => {
      console.error(String(error));
      process.exit(1);
    });
}
