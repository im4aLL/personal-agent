"use client";

import { CoinsIcon } from "lucide-react";
import { Button } from "#components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "#components/ui/popover";
import { formatTokenCount } from "#lib/usage";
import { useChatStore } from "#store/chat";

/** Props of one label/value line inside the usage popover. */
interface UsageRowProps {
  /** Left-hand label, rendered muted. */
  label: string;
  /** Right-hand value, rendered with tabular figures. */
  value: string;
}

/**
 * Renders one usage line as a muted label and a right-aligned value.
 *
 * @param props - Label and already formatted value.
 */
function UsageRow({ label, value }: UsageRowProps) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Props of {@link SessionUsageMeter}. */
interface SessionUsageMeterProps {
  /** Selected conversation, whose latest turn is described in the popover. */
  conversationId: string;
  /**
   * Id of the last assistant message of that conversation, or `null` when the
   * conversation does not end with an assistant turn.
   */
  lastTurnMessageId: string | null;
}

/**
 * Renders the chat header's token-usage entry point and its popover.
 *
 * The trigger shows the app-session total; the popover adds the latest assistant
 * turn of the selected conversation. Both values are transient store state, so
 * they survive conversation switching and reset on reload.
 *
 * The component subscribes only to references that change when a turn is
 * recorded or the session total is reset, so a streaming delta never notifies
 * it through the store; it still re-renders with `ChatArea`. Context usage is
 * deliberately not repeated here: it depends on the composer's unsent draft and
 * stays in the composer indicator.
 *
 * @param props - Selected conversation and its last assistant message id.
 */
export function SessionUsageMeter({ conversationId, lastTurnMessageId }: SessionUsageMeterProps) {
  const sessionUsage = useChatStore((state) => state.sessionTokenUsage);
  const lastTurnUsage = useChatStore((state) => state.lastTurnUsage[conversationId]);
  const resetSessionTokenUsage = useChatStore((state) => state.resetSessionTokenUsage);

  // A record is shown only for the message it belongs to, so a previous turn's
  // numbers disappear as soon as a newer assistant message exists (streaming or
  // regenerate) instead of describing the wrong message.
  const currentTurnUsage = lastTurnUsage?.messageId === lastTurnMessageId ? lastTurnUsage : null;
  const sessionTotal = formatTokenCount(sessionUsage.totalTokens);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-1.5 text-xs tabular-nums text-muted-foreground hover:text-foreground"
          aria-label={`Token usage: ${sessionTotal} tokens this session`}
        >
          <CoinsIcon className="size-3.5" />
          {sessionTotal}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <PopoverHeader>
          <PopoverTitle>Token usage</PopoverTitle>
          <PopoverDescription>Session only. Nothing is saved.</PopoverDescription>
        </PopoverHeader>

        <section className="mt-3 space-y-1">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-medium">Latest turn</h3>
            {currentTurnUsage?.isEstimated ? (
              <span className="rounded border px-1 text-[10px] uppercase text-muted-foreground">
                Estimated
              </span>
            ) : null}
          </div>
          {currentTurnUsage ? (
            <div className="space-y-1">
              <UsageRow label="Input" value={formatTokenCount(currentTurnUsage.inputTokens)} />
              <UsageRow label="Output" value={formatTokenCount(currentTurnUsage.outputTokens)} />
              <UsageRow label="Total" value={formatTokenCount(currentTurnUsage.totalTokens)} />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {lastTurnMessageId === null
                ? "No assistant turn loaded yet."
                : "Usage for this turn appears when it finishes."}
            </p>
          )}
        </section>

        <section className="mt-3 space-y-1 border-t pt-3">
          <h3 className="text-xs font-medium">This session</h3>
          <UsageRow
            label="Turns"
            value={
              sessionUsage.estimatedTurns > 0
                ? `${sessionUsage.turns} (${sessionUsage.estimatedTurns} estimated)`
                : `${sessionUsage.turns}`
            }
          />
          <UsageRow label="Input" value={formatTokenCount(sessionUsage.inputTokens)} />
          <UsageRow label="Output" value={formatTokenCount(sessionUsage.outputTokens)} />
          <UsageRow label="Total" value={sessionTotal} />
        </section>

        <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground">
          Provider-reported usage when available. Interrupted turns use a characters/4 estimate.
          Retried attempts count only the final attempt. Conversation titles, compaction summaries,
          and subagents are not counted. Context usage stays live under the composer.
        </p>

        <div className="mt-2 flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            disabled={sessionUsage.turns === 0}
            onClick={() => resetSessionTokenUsage()}
          >
            Reset session total
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
