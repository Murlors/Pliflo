import { Check, CircleAlert, Clock3, LoaderCircle, X } from "lucide-react";
import type { JobState } from "../app/types";

export function StatusIcon({ state, preparing }: { state: JobState; preparing?: boolean }) {
  if (preparing) return <LoaderCircle className="spin shrink-0" size={12} />;
  if (state === "completed") return <Check className="shrink-0" size={12} />;
  if (state === "failed" || state === "blocked" || state === "unconfirmed")
    return <CircleAlert className="shrink-0" size={12} />;
  if (state === "submitting" || state === "printing") {
    return <LoaderCircle className="spin shrink-0" size={12} />;
  }
  if (state === "cancelled") return <X className="shrink-0" size={12} />;
  if (state === "submitted") return <Clock3 className="shrink-0" size={12} />;
  return <span className="status-dot" aria-hidden="true" />;
}
