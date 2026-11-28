"use client";

import { type MouseEvent, useEffect, useRef, useState } from "react";
import { Button } from "#components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog";
import type { SubagentApprovalRequest } from "#lib/subagent-approval.types";

/** Props of {@link SubagentApprovalDialog}. */
interface SubagentApprovalDialogProps {
  /** Request to show, or `null` when nothing is waiting for a decision. */
  request: SubagentApprovalRequest | null;
  /** Approves the request with the given id. */
  onApprove: (id: string) => void;
  /** Denies the request with the given id. */
  onDeny: (id: string) => void;
}

/**
 * Modal approval dialog for one model-initiated subagent spawn.
 *
 * It shows the task exactly as the model wrote it, as plain text, with no
 * Markdown, HTML, or clickable links, because the task is untrusted model
 * output. Deny is the initially focused action, so pressing Enter cannot approve
 * by accident; Escape, the close button, and overlay clicks all count as Deny
 * through `onOpenChange`, and the parent turn continues with a denied result.
 *
 * The dialog body stays mounted while queued requests are promoted, so the
 * initial focus is re-established on every shown request: an effect keyed on the
 * request id moves focus back to Deny, which keeps Enter from approving a queued
 * request the user has not read yet.
 *
 * Both actions disable themselves once a decision is dispatched, and the approval
 * registry resolves a request exactly once. A footer click that is the second
 * half of a double click is ignored, so the promoted request cannot be decided by
 * the trailing click of a gesture that already answered the previous one.
 *
 * @param props - Active request plus the approve and deny callbacks.
 * @returns The approval dialog, always mounted and closed while nothing waits.
 */
export function SubagentApprovalDialog({
  request,
  onApprove,
  onDeny,
}: SubagentApprovalDialogProps) {
  // A decision is remembered by request id, so the next queued request starts
  // with enabled actions without a reset effect.
  const [decidedId, setDecidedId] = useState<string | null>(null);
  const isDecided = request !== null && decidedId === request.id;
  const requestId = request?.id ?? null;
  const denyButtonRef = useRef<HTMLButtonElement>(null);

  // Promotion keeps the dialog mounted, so `autoFocus` only covers the first
  // request. Re-focusing Deny whenever the visible request changes restores the
  // initial-focus guarantee for every queued request.
  useEffect(() => {
    if (requestId === null) {
      return;
    }

    denyButtonRef.current?.focus();
  }, [requestId]);

  // A plain string: the description mixes request fields with fixed copy, and
  // the task body below must stay plain text. It makes only a bounded subset
  // claim - the run gets at most the read-only tools enabled in Settings > Tool -
  // and never an equality claim, because the request carries no capability data
  // and a fixed sentence could promise tools the run does not have.
  const description = request
    ? `The model wants to delegate a task in "${request.conversationTitle}". It will run on ${request.providerName} / ${request.modelName} with only the read-only tools enabled in Settings > Tool.`
    : "";

  /**
   * Dispatches one decision, guarded by the request id and the click count.
   *
   * The double-click guard uses `MouseEvent.detail`, the click count the browser
   * keeps for one physical press-and-release gesture. It is the precise signal
   * for this hazard: the second click of a double click carries `detail === 2`
   * even when the dialog promoted a new request in between, while a keyboard
   * activation (`detail === 0`) and any deliberate later click (`detail === 1`)
   * are allowed. Because it is per-gesture it needs no wall-clock window, so a
   * fast but intentional second decision is never dropped and a system clock
   * change cannot widen the guard.
   *
   * @param decide - `onApprove` or `onDeny` for the currently visible request.
   * @param detail - `MouseEvent.detail` of the originating footer click, or
   * `undefined` for the dialog-close path, which needs no guard because it is
   * not part of a repeatable double click.
   */
  function dispatchDecision(decide: (id: string) => void, detail?: number) {
    if (!request || isDecided) {
      return;
    }

    if (detail !== undefined && detail > 1) {
      return;
    }

    setDecidedId(request.id);
    decide(request.id);
  }

  /**
   * Approves the active request once.
   *
   * @param event - Click event of the Approve button.
   */
  function handleApprove(event: MouseEvent<HTMLButtonElement>) {
    dispatchDecision(onApprove, event.detail);
  }

  /**
   * Denies the active request once.
   *
   * @param event - Click event of the Deny button.
   */
  function handleDeny(event: MouseEvent<HTMLButtonElement>) {
    dispatchDecision(onDeny, event.detail);
  }

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) {
          dispatchDecision(onDeny);
        }
      }}
    >
      <DialogContent>
        {request && (
          <>
            <DialogHeader>
              <DialogTitle>Approve subagent?</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs">
                {request.task}
              </pre>
              <p className="text-xs text-muted-foreground">
                This text was written by the model. Review it before approving.
              </p>
            </div>
            <DialogFooter>
              <Button
                ref={denyButtonRef}
                type="button"
                variant="outline"
                autoFocus
                disabled={isDecided}
                onClick={handleDeny}
              >
                Deny
              </Button>
              <Button type="button" variant="default" disabled={isDecided} onClick={handleApprove}>
                Approve
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
