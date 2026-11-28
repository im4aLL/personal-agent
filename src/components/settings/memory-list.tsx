"use client";

import { Loader2Icon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MemoryListRow, memoryTypeLabel, previewText } from "#components/settings/memory-list-row";
import { Button } from "#components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog";
import {
  clearMemories,
  deleteMemory,
  listMemories,
  MEMORY_LIST_LIMIT,
} from "#lib/memory-repository";
import { getTursoConfig } from "#lib/turso";
import type { MemoryType, StoredMemory } from "#lib/types/memory";

/** Props of {@link MemoryList}: the two settings values the section needs. */
interface MemoryListProps {
  /** Whether a Turso database is configured, which decides if any query may run. */
  tursoConfigured: boolean;
  /** Whether the master memory switch is on, which only changes the muted note. */
  memoryEnabled: boolean;
}

/** Target of one clear confirmation: a single memory type, or every stored memory. */
type ClearScope = MemoryType | "all";

/**
 * Reads a message out of an unknown thrown value.
 *
 * @param error - Thrown value of a failed Turso request.
 * @returns The error message, or the stringified value when it is not an `Error`.
 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Builds the confirmation copy for one clear scope.
 *
 * The short-term description names other conversations on purpose: clearing a
 * type is a global delete of that type, even though short-term memory is
 * otherwise described as conversation-local.
 *
 * @param scope - Scope the confirmation would clear.
 * @returns Title, description, confirm label, and success toast title for it.
 */
function clearScopeCopy(scope: ClearScope) {
  if (scope === "short_term") {
    return {
      title: "Clear short-term memories?",
      description:
        "This removes every stored short-term memory, including short-term memories of " +
        "other conversations. Long-term memories are kept. This action cannot be undone.",
      confirmLabel: "Clear short-term",
      successTitle: "Short-term memories cleared",
    };
  }

  if (scope === "long_term") {
    return {
      title: "Clear long-term memories?",
      description:
        "This removes every long-term memory shared across conversations. Short-term " +
        "memories are kept. This action cannot be undone.",
      confirmLabel: "Clear long-term",
      successTitle: "Long-term memories cleared",
    };
  }

  return {
    title: "Clear all memories?",
    description:
      "This removes every stored short-term and long-term memory. This action cannot be " +
      "undone.",
    confirmLabel: "Clear all",
    successTitle: "All memories cleared",
  };
}

/**
 * Builds the delete confirmation copy for one memory.
 *
 * A truncated preview already ends with `...` and a short memory may already end
 * with its own `.`, `!`, or `?`, so the sentence period is added only when the
 * preview carries no terminal punctuation; appending it unconditionally would
 * print `....` for a truncated memory and `..` for a finished sentence.
 *
 * @param memory - Memory whose removal is being confirmed.
 * @returns One sentence naming the type, the preview, and the permanence.
 */
function deleteDescription(memory: StoredMemory): string {
  const preview = previewText(memory.content, 200);
  const terminator = /[.!?]$/.test(preview) ? "" : ".";

  return `${memoryTypeLabel(memory.memoryType)} memory: ${preview}${terminator} This removes it from storage permanently.`;
}

/**
 * The Stored memories section of Settings > Preferences.
 *
 * It owns its own loading, error, and mutation state instead of a store slice,
 * because the Preferences section unmounts on navigation and there is no second
 * consumer. Every change reloads from storage, so the list never shows a row it
 * did not just read.
 *
 * Deletion is always explicit and named: a row's trash button removes exactly
 * that primary key after confirmation, and a scoped clear removes exactly one
 * memory type or everything. Nothing here matches on content, and the list
 * ignores the memory switches, because disabling memory keeps existing rows and
 * the user must still be able to remove them.
 *
 * @param props - Turso configuration and the master memory switch.
 * @returns The stored-memories section with its two confirmation dialogs.
 */
export function MemoryList({ tursoConfigured, memoryEnabled }: MemoryListProps) {
  const [memories, setMemories] = useState<StoredMemory[]>([]);
  // Starts true so the first render already covers the first query instead of
  // claiming an empty list before a query ran.
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<StoredMemory | null>(null);
  const [clearScope, setClearScope] = useState<ClearScope | null>(null);
  // One flag for every mutation, so a row delete and a clear can never overlap.
  const [isMutating, setIsMutating] = useState(false);
  // Set in the effect body, not only in its cleanup: React StrictMode runs body
  // -> cleanup -> body again, so a cleanup-only reset would leave the ref false
  // for the surviving mount and silently drop every post-await write.
  const mountedRef = useRef(true);
  // Only the newest request may write, so a slow earlier response can never
  // overwrite a newer one.
  const requestTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  /**
   * Loads the stored memories and records loading, error, and empty state.
   *
   * The request token is captured before the configuration check, so a
   * `tursoConfigured` flip also invalidates any request already in flight. Every
   * write after the await runs only for a mounted component and the newest
   * request, so an unmounted section or a stale response writes nothing.
   */
  const load = useCallback(async () => {
    const token = ++requestTokenRef.current;

    if (!tursoConfigured) {
      // Recorded state, not a render-order accident: without this the loading
      // line would stay forever and Retry and the mutation handlers would
      // silently do nothing.
      setIsLoading(false);
      setLoadError(null);
      setHasLoaded(false);
      setMemories([]);
      return;
    }

    setIsLoading(true);
    setLoadError(null);

    try {
      const rows = await listMemories();

      if (!mountedRef.current || requestTokenRef.current !== token) {
        return;
      }

      setMemories(rows);
      setHasLoaded(true);
      setLoadError(null);
    } catch (error) {
      if (!mountedRef.current || requestTokenRef.current !== token) {
        return;
      }

      setLoadError(errorMessage(error));
    } finally {
      if (mountedRef.current && requestTokenRef.current === token) {
        setIsLoading(false);
      }
    }
  }, [tursoConfigured]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Forgets the memory whose confirmation is open and reloads the list.
   *
   * A missing configuration is reported as a storage problem rather than "not
   * found", because `deleteMemory` returns `null` for both. The pending row is
   * cleared before that early return, and the busy flag is raised only after it,
   * so the early return cannot leave the flag stuck.
   */
  async function handleConfirmDelete() {
    const target = pendingDelete;
    if (!target) {
      return;
    }

    if (!getTursoConfig()) {
      toast.error("Memory storage is not configured", {
        description: "Connect Turso in Settings > Data and try again.",
      });
      setPendingDelete(null);
      return;
    }

    setIsMutating(true);

    try {
      const deleted = await deleteMemory(target.id);

      if (deleted) {
        toast.success("Memory forgotten", {
          description: previewText(deleted.content, 80),
        });
      } else {
        toast.error("Memory not found", {
          description: "It may have already been removed.",
        });
      }

      await load();
    } catch (error) {
      toast.error("Failed to forget memory", { description: errorMessage(error) });
    } finally {
      setPendingDelete(null);
      setIsMutating(false);
    }
  }

  /**
   * Clears the scope whose confirmation is open and reloads the list.
   *
   * The list is reloaded on both the success and the failure path, because a
   * failed request may still have changed rows and the list must not keep
   * claiming what it showed before. The dialog stays open on failure so the user
   * can retry the scope they chose; on success it closes.
   */
  async function handleConfirmClear() {
    const scope = clearScope;
    if (!scope) {
      return;
    }

    setIsMutating(true);

    try {
      await clearMemories(scope === "all" ? undefined : scope);
      toast.success(clearScopeCopy(scope).successTitle);
      await load();
      setClearScope(null);
    } catch (error) {
      toast.error("Failed to clear memories", { description: errorMessage(error) });
      await load();
    } finally {
      setIsMutating(false);
    }
  }

  const clearCopy = clearScope ? clearScopeCopy(clearScope) : null;

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-base font-medium">Stored memories</h3>
        <p className="text-sm text-muted-foreground">
          The newest stored memories, newest first. Forgetting a memory removes it from storage
          permanently, and it can be stored again later if the fact comes up again.
        </p>
      </div>

      {!memoryEnabled && (
        <p className="text-xs text-muted-foreground">
          Memory is turned off. Stored memories are kept and can still be removed here.
        </p>
      )}

      {!tursoConfigured ? (
        <p className="text-sm text-muted-foreground">
          Memory storage is not connected. Connect Turso in Settings &gt; Data to see stored
          memories.
        </p>
      ) : isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
          Loading stored memories...
        </p>
      ) : loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-destructive">{loadError}</p>
          <Button type="button" variant="outline" size="xs" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      ) : hasLoaded && memories.length === 0 ? (
        <p className="text-sm text-muted-foreground">No stored memories yet.</p>
      ) : (
        <div className="space-y-2">
          <ul className="divide-y rounded-md border">
            {memories.map((memory) => (
              <MemoryListRow
                key={memory.id}
                memory={memory}
                disabled={isMutating}
                onForget={setPendingDelete}
              />
            ))}
          </ul>
          {memories.length === MEMORY_LIST_LIMIT && (
            <p className="text-xs text-muted-foreground">
              Showing the newest {MEMORY_LIST_LIMIT} memories.
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={isMutating || !tursoConfigured}
          onClick={() => setClearScope("short_term")}
        >
          Clear short-term
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isMutating || !tursoConfigured}
          onClick={() => setClearScope("long_term")}
        >
          Clear long-term
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isMutating || !tursoConfigured}
          onClick={() => setClearScope("all")}
        >
          Clear all
        </Button>
      </div>

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Forget this memory?</DialogTitle>
            <DialogDescription>
              {pendingDelete ? deleteDescription(pendingDelete) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleConfirmDelete()}
              disabled={isMutating}
            >
              Forget
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={clearScope !== null}
        onOpenChange={(open) => {
          if (!open) setClearScope(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{clearCopy?.title}</DialogTitle>
            <DialogDescription>{clearCopy?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleConfirmClear()}
              disabled={isMutating}
            >
              {clearCopy?.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
