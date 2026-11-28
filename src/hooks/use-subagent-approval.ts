import { useSyncExternalStore } from "react";
import {
  getSubagentApprovalSnapshot,
  resolveSubagentApproval,
  subscribeSubagentApprovals,
} from "#lib/subagent-approval";
import type { SubagentApprovalRequest } from "#lib/subagent-approval.types";

/**
 * Approves a pending request from the dialog.
 *
 * Module-level so the returned callbacks keep a stable identity across renders.
 * Resolving an unknown or already settled id is a no-op in the registry, so a
 * repeated click cannot start a second run.
 *
 * @param id - Request being approved.
 */
function approve(id: string): void {
  resolveSubagentApproval(id, "approved");
}

/**
 * Denies a pending request from the dialog.
 *
 * @param id - Request being denied.
 */
function deny(id: string): void {
  resolveSubagentApproval(id, "denied");
}

/**
 * Exposes the active subagent approval request to React.
 *
 * It is a thin adapter over the module-level queue in `lib/subagent-approval.ts`
 * through `useSyncExternalStore`, so the dialog shows the first pending request
 * without copying approval state into a store. The queue itself lives in plain
 * TypeScript because `tool.execute` owns the request side.
 *
 * @returns The active request (or `null` when nothing waits) plus its approve and deny callbacks.
 */
export function useSubagentApproval(): {
  request: SubagentApprovalRequest | null;
  approve: (id: string) => void;
  deny: (id: string) => void;
} {
  const request = useSyncExternalStore(
    subscribeSubagentApprovals,
    getSubagentApprovalSnapshot,
    getSubagentApprovalSnapshot,
  );

  return { request, approve, deny };
}
