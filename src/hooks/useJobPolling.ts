import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { PrintStatus, QueueItem } from "../app/types";
import { isActiveJob } from "../lib/print";

function sameStringArray(a?: string[], b?: string[]) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

/** 仅在有活跃系统作业时维持稳定轮询，避免每次状态返回都重建定时器与触发无效重渲染。 */
export function useJobPolling(
  items: QueueItem[],
  hasActive: boolean,
  statusRequestsRef: MutableRefObject<Set<string>>,
  setItems: Dispatch<SetStateAction<QueueItem[]>>,
) {
  const itemsRef = useRef(items);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    if (!hasActive) return;

    const timer = window.setInterval(() => {
      const activeWithJob = itemsRef.current.filter(
        (entry) => entry.systemJobId && isActiveJob(entry),
      );
      for (const item of activeWithJob) {
        const jobId = item.systemJobId;
        if (!jobId || statusRequestsRef.current.has(jobId)) continue;
        statusRequestsRef.current.add(jobId);

        void invoke<PrintStatus>("get_print_job_status", { jobId })
          .then((status) => {
            setItems((current) => {
              let changed = false;
              const next = current.map((candidate) => {
                if (candidate.id !== item.id) return candidate;
                if (candidate.systemJobId !== jobId || !isActiveJob(candidate)) return candidate;
                const nextState = status.state === "unknown" ? candidate.state : status.state;
                const nextUnavailable = status.state === "unknown";
                const isTerminal = ["completed", "cancelled", "failed", "unconfirmed"].includes(
                  status.state,
                );
                if (
                  candidate.state === nextState &&
                  candidate.statusUnavailable === nextUnavailable &&
                  candidate.systemMessage === status.message &&
                  sameStringArray(candidate.systemReasons, status.reasons) &&
                  !isTerminal
                ) {
                  return candidate;
                }
                changed = true;
                return {
                  ...candidate,
                  state: nextState,
                  systemReasons: status.reasons,
                  systemMessage: status.message,
                  statusUnavailable: nextUnavailable,
                  finishedAt: isTerminal ? Date.now() : undefined,
                };
              });
              return changed ? next : current;
            });
          })
          .catch(() => {
            setItems((current) => {
              let changed = false;
              const next = current.map((candidate) => {
                if (
                  candidate.id === item.id &&
                  isActiveJob(candidate) &&
                  !candidate.statusUnavailable
                ) {
                  changed = true;
                  return { ...candidate, statusUnavailable: true };
                }
                return candidate;
              });
              return changed ? next : current;
            });
          })
          .finally(() => statusRequestsRef.current.delete(jobId));
      }
    }, 2500);

    return () => window.clearInterval(timer);
  }, [hasActive, setItems, statusRequestsRef]);
}
