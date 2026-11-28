"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DatabaseRequirement } from "#components/settings/database-requirement";
import { MemoryList } from "#components/settings/memory-list";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { Switch } from "#components/ui/switch";
import {
  DEFAULT_MEMORY_TOKEN_CAP,
  loadAllowForgetting,
  loadLongTermMemoryEnabled,
  loadMemoryEnabled,
  loadMemoryTokenCap,
  loadShortTermMemoryEnabled,
  MAX_MEMORY_TOKEN_CAP,
  MIN_MEMORY_TOKEN_CAP,
  saveAllowForgetting,
  saveLongTermMemoryEnabled,
  saveMemoryEnabled,
  saveMemoryTokenCap,
  saveShortTermMemoryEnabled,
} from "#lib/config";
import { getTursoConfig } from "#lib/turso";

export function PreferencesTab({ onNavigateToData }: { onNavigateToData: () => void }) {
  // Lazy initializers, not `false`: a configured database and an enabled switch
  // must be correct on the very first committed frame instead of flipping after
  // the mount effect, which would flash a false "not connected" message or a
  // false "memory is off" note.
  const [memoryEnabled, setMemoryEnabled] = useState(() => loadMemoryEnabled());
  const [allowForgetting, setAllowForgetting] = useState(() => loadAllowForgetting());
  const [shortTermEnabled, setShortTermEnabled] = useState(true);
  const [longTermEnabled, setLongTermEnabled] = useState(true);
  const [tokenCap, setTokenCap] = useState(String(DEFAULT_MEMORY_TOKEN_CAP));
  const [capTouched, setCapTouched] = useState(false);
  const [tursoConfigured, setTursoConfigured] = useState(() => getTursoConfig() !== null);

  useEffect(() => {
    setMemoryEnabled(loadMemoryEnabled());
    setAllowForgetting(loadAllowForgetting());
    setShortTermEnabled(loadShortTermMemoryEnabled());
    setLongTermEnabled(loadLongTermMemoryEnabled());
    setTokenCap(String(loadMemoryTokenCap()));
    setTursoConfigured(getTursoConfig() !== null);

    // Turso can be connected mid-session (Data section); re-check when the
    // window regains focus so the banner clears without a manual remount.
    const refreshTursoStatus = () => setTursoConfigured(getTursoConfig() !== null);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") refreshTursoStatus();
    };
    window.addEventListener("focus", refreshTursoStatus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", refreshTursoStatus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const capError =
    capTouched && !isValidCapInput(tokenCap)
      ? `Enter a whole number between ${MIN_MEMORY_TOKEN_CAP} and ${MAX_MEMORY_TOKEN_CAP}.`
      : "";

  function handleToggleMemory(enabled: boolean) {
    setMemoryEnabled(enabled);
    saveMemoryEnabled(enabled);
    toast.success(enabled ? "Memory enabled" : "Memory disabled", {
      description: enabled
        ? "The agent can now use remember, recall, and forget tools."
        : "Existing memories are kept and become available again if memory is re-enabled.",
    });
  }

  function handleToggleShortTerm(enabled: boolean) {
    setShortTermEnabled(enabled);
    saveShortTermMemoryEnabled(enabled);
    toast.success(enabled ? "Short-term memory enabled" : "Short-term memory disabled");
  }

  function handleToggleLongTerm(enabled: boolean) {
    setLongTermEnabled(enabled);
    saveLongTermMemoryEnabled(enabled);
    toast.success(enabled ? "Long-term memory enabled" : "Long-term memory disabled");
  }

  function handleToggleAllowForgetting(enabled: boolean) {
    setAllowForgetting(enabled);
    saveAllowForgetting(enabled);
    toast.success(enabled ? "Agent can forget memories" : "Agent forgetting disabled", {
      description: enabled
        ? "The forget tool may delete one memory when you explicitly ask it to."
        : "The forget tool refuses again and points to this switch.",
    });
  }

  function handleCapChange(value: string) {
    setTokenCap(value);
    if (isValidCapInput(value)) {
      saveMemoryTokenCap(Number(value));
    }
  }

  function handleCapBlur() {
    setCapTouched(true);
    if (!isValidCapInput(tokenCap)) {
      setTokenCap(String(loadMemoryTokenCap()));
    }
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-medium">Memory</h3>
            <p className="text-sm text-muted-foreground">
              Let the agent store, recall, and forget facts with the remember, recall, and forget
              tools. Memory is model-controlled and is never injected into every prompt - the agent
              calls recall only when prior context seems relevant. Requires configured Turso
              storage.
            </p>
          </div>
          <Switch checked={memoryEnabled} onCheckedChange={handleToggleMemory} />
        </div>

        {!tursoConfigured && <DatabaseRequirement onNavigateToData={onNavigateToData} />}

        <div className="flex items-center justify-between gap-4 border-t pt-6">
          <div>
            <h3 className="text-base font-medium">Allow agent to forget memories</h3>
            <p className="text-sm text-muted-foreground">
              Let the forget tool delete one memory. The agent still needs an explicit request from
              you to delete anything, and it removes one memory per call.
            </p>
          </div>
          <Switch
            checked={allowForgetting}
            onCheckedChange={handleToggleAllowForgetting}
            disabled={!memoryEnabled}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">Short-term memory</h3>
          <p className="text-sm text-muted-foreground">
            Remember facts scoped to the current conversation. Removed when the conversation is
            deleted.
          </p>
        </div>
        <Switch
          checked={shortTermEnabled}
          onCheckedChange={handleToggleShortTerm}
          disabled={!memoryEnabled}
        />
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">Long-term memory</h3>
          <p className="text-sm text-muted-foreground">
            Remember facts shared across all conversations in this Turso database.
          </p>
        </div>
        <Switch
          checked={longTermEnabled}
          onCheckedChange={handleToggleLongTerm}
          disabled={!memoryEnabled}
        />
      </div>

      <div className="space-y-4 border-t pt-6">
        <div className="grid gap-2">
          <Label htmlFor="memory-token-cap">Maximum recall result size (tokens)</Label>
          <Input
            id="memory-token-cap"
            type="number"
            min={MIN_MEMORY_TOKEN_CAP}
            max={MAX_MEMORY_TOKEN_CAP}
            value={tokenCap}
            disabled={!memoryEnabled}
            onChange={(event) => handleCapChange(event.target.value)}
            onBlur={handleCapBlur}
            aria-invalid={Boolean(capError)}
            aria-describedby={capError ? "memory-token-cap-error" : undefined}
          />
          {capError && (
            <p id="memory-token-cap-error" className="text-sm text-destructive">
              {capError}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Bounds the estimated tokens in a single recall result, including labels and separators.
            Default {DEFAULT_MEMORY_TOKEN_CAP}.
          </p>
        </div>
      </div>

      <div className="space-y-4 border-t pt-6">
        <MemoryList tursoConfigured={tursoConfigured} memoryEnabled={memoryEnabled} />
      </div>
    </div>
  );
}

function isValidCapInput(value: string): boolean {
  if (!value.trim()) return false;
  const parsed = Number(value);
  return (
    Number.isInteger(parsed) && parsed >= MIN_MEMORY_TOKEN_CAP && parsed <= MAX_MEMORY_TOKEN_CAP
  );
}
