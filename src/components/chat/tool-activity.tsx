"use client";

import { ChevronDownIcon, ChevronRightIcon, Loader2Icon, WrenchIcon } from "lucide-react";
import { useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "#components/ui/collapsible";
import { cn } from "#lib/utils";
import type { ToolCallActivity, ToolCallStatus } from "#store/chat-transient.types";

/**
 * Display names for the built-in tools. Raw tool names stay the source of truth
 * in state; this map only decides how a name is shown.
 */
const TOOL_LABELS: Record<string, string> = {
  fetchUrl: "Fetch URL",
  webSearch: "Web search",
  googleSearch: "Google search",
  duckduckgoSearch: "DuckDuckGo search",
  createPdf: "Create PDF",
  createSvg: "Create SVG",
  createImage: "Create image",
  remember: "Remember",
  recall: "Recall",
  forget: "Forget",
  spawnSubagent: "Subagent",
};

/**
 * Status wording shown per call, kept factual about what the SDK reported: a
 * tool that returns an error object settles as `succeeded`.
 */
const STATUS_LABELS: Record<ToolCallStatus, string> = {
  running: "Running",
  succeeded: "Done",
  failed: "Failed",
  // The turn ended before the stream reported a settlement, so the call cannot
  // claim an outcome; only that it was cut off.
  interrupted: "Interrupted",
};

/**
 * Resolves the display name of a tool.
 *
 * Unknown tools fall back to their raw name so a newly added tool never
 * renders a blank row.
 *
 * @param toolName - Raw tool name as reported by the stream.
 * @returns Human-readable label, or the raw name when no label exists.
 */
function toolLabel(toolName: string): string {
  return TOOL_LABELS[toolName] ?? toolName;
}

/** Props of {@link ToolActivity}: the calls of one assistant turn. */
interface ToolActivityProps {
  calls: ToolCallActivity[];
}

/**
 * Compact per-turn tool summary shown inside an assistant bubble.
 *
 * Collapsed by default it renders the wrench icon, the call count, and a
 * spinner while any call is still running; expanding it lists each tool with
 * its status. It renders nothing for a turn without tool calls.
 *
 * The count is intentionally not an `aria-live` region: a streaming turn would
 * otherwise announce every increment, and the text alone already carries the
 * meaning when focused.
 *
 * @param props - Calls of one assistant turn, in arrival order.
 * @returns The collapsible tool row, or `null` when the turn called no tools.
 */
export function ToolActivity({ calls }: ToolActivityProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (calls.length === 0) {
    return null;
  }

  const isRunning = calls.some((call) => call.status === "running");
  const countLabel = calls.length === 1 ? "1 tool call" : `${calls.length} tool calls`;

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} className="my-2 min-w-0">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex items-center gap-1.5 text-xs font-medium text-muted-foreground",
            "select-none cursor-default hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm",
          )}
          aria-expanded={isOpen}
          onMouseUp={(event) => {
            // Selecting the count must not reach the bubble's select-to-copy
            // handler, which would show a "Copied" toast for a click on the row.
            event.stopPropagation();
          }}
        >
          {isOpen ? (
            <ChevronDownIcon className="size-3.5" aria-hidden="true" />
          ) : (
            <ChevronRightIcon className="size-3.5" aria-hidden="true" />
          )}
          <WrenchIcon className="size-3.5" aria-hidden="true" />
          <span>{countLabel}</span>
          {isRunning && <Loader2Icon className="size-3 animate-spin" aria-hidden="true" />}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-1.5 min-w-0 rounded-md border-l-2 border-muted-foreground/30 bg-muted/30 p-2">
          {calls.map((call) => (
            <li key={call.toolCallId} className="flex items-center justify-between gap-2 text-xs">
              <span className="max-w-48 truncate" title={call.toolName}>
                {toolLabel(call.toolName)}
              </span>
              <span
                className={cn(
                  "shrink-0",
                  call.status === "failed" ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {STATUS_LABELS[call.status]}
              </span>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
