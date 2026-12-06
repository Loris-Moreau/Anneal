/**
 * job.ts: following a background job (generating a deck) from the UI.
 *
 * Progress arrives as events pushed by the main process. `applyEvent` folds one event into the job state; `useJob`
 * wires that to the bridge and gives the page start and cancel functions. Pages that start jobs (Generate, Documents)
 * share this, so job handling is written and tested once.
 */
import { useEffect, useState } from "react";
import type { JobEvent, WorkbenchApi } from "@anneal/workbench/shared";
import type { AnnealBridge } from "../shared/bridge";
import { messageOf } from "./hooks";

/** Where a job is in its life. "starting" is the moment between clicking start and the first event. */
export type JobStatus = "idle" | "starting" | "running" | "done" | "cancelled" | "error";

/** State of the job being followed: its status, id, progress log, and result or error. */
export interface Job {
  status: JobStatus;
  jobId: string | null;
  log: string[];
  draftId?: string;
  error?: string;
}

/** The state before any job has started. */
export const IDLE: Job = { status: "idle", jobId: null, log: [] };

/** Display names of the job stages. */
const STAGE: Record<string, string> = { fetch: "Fetching", build: "Building", llm: "Model", save: "Saving" };

/** Folds one job event into the job state. Pure, so the event handling is easy to read and test. */
export function applyEvent(job: Job, e: JobEvent): Job {
  if (job.status !== "starting" && job.status !== "running") return job; // not following a job
  if (job.jobId && e.jobId !== job.jobId) return job; // belongs to some other job
  const base: Job = { ...job, jobId: job.jobId ?? e.jobId, status: "running" };
  switch (e.type) {
    case "stage":
      return { ...base, log: [...base.log, `${STAGE[e.stage] ?? e.stage}: ${e.message}`] };
    case "log":
      return { ...base, log: [...base.log, e.message] };
    case "done":
      return { ...base, status: "done", draftId: e.draftId, log: [...base.log, "Done."] };
    case "cancelled":
      return { ...base, status: "cancelled", log: [...base.log, "Cancelled."] };
    case "error":
      return { ...base, status: "error", error: e.message };
  }
}

/** Follows job events and offers start and cancel. `begin` is the API call that starts the job (it may fail at once, for example if another job runs). */
export function useJob(api: WorkbenchApi, bridge: Pick<AnnealBridge, "onEvent">) {
  const [job, setJob] = useState<Job>(IDLE);
  useEffect(() => bridge.onEvent((e) => setJob((j) => applyEvent(j, e))), [bridge]);
  const running = job.status === "starting" || job.status === "running";

  async function start(begin: () => Promise<{ jobId: string }>) {
    setJob({ status: "starting", jobId: null, log: [] });
    try {
      const { jobId } = await begin();
      setJob((j) => (j.jobId ? j : { ...j, jobId })); // events may already have set it
    } catch (e) {
      setJob({ status: "error", jobId: null, log: [], error: messageOf(e) });
    }
  }
  return { job, running, start, cancel: () => job.jobId && api.cancelJob(job.jobId) };
}
