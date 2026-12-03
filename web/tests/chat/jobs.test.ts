import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { isJobTerminal, jobStageLabel, pollJob } from "@/lib/chat/jobs";
import type { JobStatus } from "@/lib/chat/types";

const job = (
  status: JobStatus["status"],
  progress: Partial<JobStatus["progress"]> = {},
): JobStatus =>
  ({
    id: "j1",
    status,
    progress: { stage: "modules", step: 2, total_steps: 5, message: null, ...progress },
  }) as JobStatus;

const noWait = async () => undefined;

describe("course job polling (CHAT-15, TD 6.4)", () => {
  it("polls every 3 seconds and stops on a terminal status", async () => {
    const seq = [job("queued"), job("running"), job("done")];
    const waits: number[] = [];
    const seen: string[] = [];
    let i = 0;
    await pollJob("j1", {
      signal: new AbortController().signal,
      fetchJob: async () => seq[i++] ?? job("done"),
      onStatus: (j) => seen.push(j.status),
      sleep: async (ms) => void waits.push(ms),
      visible: noWait,
    });
    expect(seen).toEqual(["queued", "running", "done"]);
    expect(waits).toEqual([3000, 3000]);
  });

  it("stops on failed and dead jobs too", async () => {
    for (const status of ["failed", "dead"] as const) {
      let calls = 0;
      await pollJob("j", {
        signal: new AbortController().signal,
        fetchJob: async () => (calls++, job(status)),
        onStatus: () => undefined,
        sleep: noWait,
        visible: noWait,
      });
      expect(calls).toBe(1);
      expect(isJobTerminal(status)).toBe(true);
    }
    expect(isJobTerminal("running")).toBe(false);
  });

  it("waits while the tab is hidden before each request", async () => {
    let gate = 0;
    let calls = 0;
    await pollJob("j", {
      signal: new AbortController().signal,
      fetchJob: async () => (calls++, job(calls < 2 ? "running" : "done")),
      onStatus: () => undefined,
      sleep: noWait,
      visible: async () => void gate++,
    });
    expect(gate).toBe(calls);
  });

  it("stops when the card goes away", async () => {
    const controller = new AbortController();
    let calls = 0;
    await pollJob("j", {
      signal: controller.signal,
      fetchJob: async () => {
        calls++;
        controller.abort();
        return job("running");
      },
      onStatus: () => undefined,
      sleep: noWait,
      visible: noWait,
    });
    expect(calls).toBe(1);
  });

  it("gives up after repeated failures and on 404", async () => {
    let errors = 0;
    let calls = 0;
    await pollJob("j", {
      signal: new AbortController().signal,
      fetchJob: async () => {
        calls++;
        throw new ApiError(503, "internal_error", "x");
      },
      onStatus: () => undefined,
      onError: () => void errors++,
      sleep: noWait,
      visible: noWait,
    });
    expect([calls, errors]).toEqual([5, 1]);

    calls = 0;
    await pollJob("j", {
      signal: new AbortController().signal,
      fetchJob: async () => (calls++, Promise.reject(new ApiError(404, "not_found", "x"))),
      onStatus: () => undefined,
      sleep: noWait,
      visible: noWait,
    });
    expect(calls).toBe(1);
  });

  it("shows the stage of the job", () => {
    expect(jobStageLabel(job("running"))).toBe("Writing modules · step 2 of 5");
    expect(jobStageLabel(job("queued"))).toBe("Queued");
    expect(jobStageLabel(job("running", { message: "Almost there" }))).toBe("Almost there");
    expect(jobStageLabel(job("running", { total_steps: 0 }))).toBe("Writing modules");
  });
});
