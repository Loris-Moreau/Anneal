/** JobPanel.tsx: the progress of a generation job: status, log, error, and the way on to the finished draft. */
import { Badge, ErrorBanner } from "../ui";
import type { Job } from "../job";

/** Props of the job panel: the job being followed and navigation. */
interface Props {
  job: Job;
  onOpenDraft: (id: string) => void;
  onOpenSettings: () => void;
}

/** Shows nothing until a job has started. An error that points at the model settings gets an "Open settings" button. */
export function JobPanel({ job, onOpenDraft, onOpenSettings }: Props) {
  if (job.status === "idle") return null;
  return (
    <section aria-label="Progress">
      <h3>
        Progress <Badge tone={job.status === "done" ? "good" : job.status === "error" ? "bad" : "info"}>{job.status}</Badge>
      </h3>
      <ul className="log">
        {job.log.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
      {job.error && <ErrorBanner message={job.error} action={/ANNEAL_LLM|API key|Settings/i.test(job.error) ? { label: "Open settings", onClick: onOpenSettings } : undefined} />}
      {job.status === "done" && job.draftId && <button onClick={() => onOpenDraft(job.draftId!)}>Review the draft</button>}
    </section>
  );
}
