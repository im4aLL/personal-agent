"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { Switch } from "#components/ui/switch";
import {
  clearTavilyApiKey,
  loadAllowSubagents,
  loadCreatePdfEnabled,
  loadCreateSvgEnabled,
  loadDuckDuckGoSearchEnabled,
  loadFetchEnabled,
  loadGoogleSearchEnabled,
  loadTavilyApiKey,
  loadWebSearchEnabled,
  saveAllowSubagents,
  saveCreatePdfEnabled,
  saveCreateSvgEnabled,
  saveDuckDuckGoSearchEnabled,
  saveFetchEnabled,
  saveGoogleSearchEnabled,
  saveTavilyApiKey,
  saveWebSearchEnabled,
} from "#lib/config";
import { ImageCreationSection } from "./image-creation-section";

const TAVILY_API_KEY_URL = "https://app.tavily.com/home";

export function WebSearchTab() {
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [fetchEnabled, setFetchEnabled] = useState(false);
  const [googleSearchEnabled, setGoogleSearchEnabled] = useState(false);
  const [duckDuckGoSearchEnabled, setDuckDuckGoSearchEnabled] = useState(false);
  const [createPdfEnabled, setCreatePdfEnabled] = useState(false);
  const [createSvgEnabled, setCreateSvgEnabled] = useState(false);
  const [allowSubagents, setAllowSubagents] = useState(() => loadAllowSubagents());
  const [apiKey, setApiKey] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    setWebSearchEnabled(loadWebSearchEnabled());
    setFetchEnabled(loadFetchEnabled());
    setGoogleSearchEnabled(loadGoogleSearchEnabled());
    setDuckDuckGoSearchEnabled(loadDuckDuckGoSearchEnabled());
    setCreatePdfEnabled(loadCreatePdfEnabled());
    setCreateSvgEnabled(loadCreateSvgEnabled());
    setAllowSubagents(loadAllowSubagents());
    setApiKey(loadTavilyApiKey() ?? "");
  }, []);

  const apiKeyError = touched && !apiKey.trim() ? "API key is required to enable web search." : "";

  function handleToggleWebSearch(enabled: boolean) {
    if (enabled && !loadTavilyApiKey()) {
      setTouched(true);
      toast.error("API key required", {
        description: "Enter and save a Tavily API key before enabling web search.",
      });
      return;
    }
    setWebSearchEnabled(enabled);
    saveWebSearchEnabled(enabled);
    toast.success(enabled ? "Web search enabled" : "Web search disabled");
  }

  function handleToggleFetch(enabled: boolean) {
    setFetchEnabled(enabled);
    saveFetchEnabled(enabled);
    toast.success(enabled ? "URL fetching enabled" : "URL fetching disabled");
  }

  function handleToggleGoogleSearch(enabled: boolean) {
    setGoogleSearchEnabled(enabled);
    saveGoogleSearchEnabled(enabled);
    toast.success(enabled ? "Google search window enabled" : "Google search window disabled");
  }

  function handleToggleDuckDuckGoSearch(enabled: boolean) {
    setDuckDuckGoSearchEnabled(enabled);
    saveDuckDuckGoSearchEnabled(enabled);
    toast.success(
      enabled ? "DuckDuckGo search window enabled" : "DuckDuckGo search window disabled",
    );
  }

  function handleToggleCreatePdf(enabled: boolean) {
    setCreatePdfEnabled(enabled);
    saveCreatePdfEnabled(enabled);
    toast.success(enabled ? "PDF creation enabled" : "PDF creation disabled");
  }

  function handleToggleCreateSvg(enabled: boolean) {
    setCreateSvgEnabled(enabled);
    saveCreateSvgEnabled(enabled);
    toast.success(enabled ? "SVG creation enabled" : "SVG creation disabled");
  }

  function handleToggleAllowSubagents(enabled: boolean) {
    setAllowSubagents(enabled);
    saveAllowSubagents(enabled);
    toast.success(enabled ? "Subagents auto-approved" : "Subagent approval restored", {
      description: enabled
        ? "Model-initiated subagent runs start without the approval dialog."
        : "Model-initiated subagent runs ask for approval again.",
    });
  }

  function handleSaveKey(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!apiKey.trim()) return;
    saveTavilyApiKey(apiKey.trim());
    toast.success("Tavily key saved");
  }

  function handleClearKey() {
    clearTavilyApiKey();
    setApiKey("");
    setTouched(false);
    if (webSearchEnabled) {
      setWebSearchEnabled(false);
      saveWebSearchEnabled(false);
    }
    toast.success("Tavily key cleared");
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-medium">Web search</h3>
            <p className="text-sm text-muted-foreground">
              Let the agent search the web using your own Tavily API key.
            </p>
          </div>
          <Switch checked={webSearchEnabled} onCheckedChange={handleToggleWebSearch} />
        </div>

        <form onSubmit={handleSaveKey} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="web-search-api-key">Tavily API key</Label>
            <Input
              id="web-search-api-key"
              type="password"
              placeholder="Enter API key"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              onBlur={() => setTouched(true)}
              aria-invalid={Boolean(apiKeyError)}
              aria-describedby={apiKeyError ? "web-search-api-key-error" : undefined}
            />
            {apiKeyError && (
              <p id="web-search-api-key-error" className="text-sm text-destructive">
                {apiKeyError}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Don't have a key?{" "}
              <a
                href={TAVILY_API_KEY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                Get a Tavily API key
              </a>
              .
            </p>
          </div>

          <div className="flex gap-2">
            <Button type="submit">Save</Button>
            <Button type="button" variant="ghost" onClick={handleClearKey}>
              Clear
            </Button>
          </div>
        </form>
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">URL fetching</h3>
          <p className="text-sm text-muted-foreground">
            Let the agent fetch and read the content of URLs you paste or reference.
          </p>
        </div>
        <Switch checked={fetchEnabled} onCheckedChange={handleToggleFetch} />
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">Google search window</h3>
          <p className="text-sm text-muted-foreground">
            Let the agent open a Google search in a dedicated window. You perform the search
            yourself (handling logins or captchas) and click "Done - send results".
          </p>
        </div>
        <Switch checked={googleSearchEnabled} onCheckedChange={handleToggleGoogleSearch} />
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">DuckDuckGo search window</h3>
          <p className="text-sm text-muted-foreground">
            Let the agent open a DuckDuckGo search in a dedicated window. You perform the search
            yourself and click "Done - send results".
          </p>
        </div>
        <Switch checked={duckDuckGoSearchEnabled} onCheckedChange={handleToggleDuckDuckGoSearch} />
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">PDF creation</h3>
          <p className="text-sm text-muted-foreground">
            Let the agent create PDF documents from a title and text. You choose where to save each
            file.
          </p>
        </div>
        <Switch checked={createPdfEnabled} onCheckedChange={handleToggleCreatePdf} />
      </div>

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">Create SVG</h3>
          <p className="text-sm text-muted-foreground">
            Let the agent generate local vector graphics (diagrams, charts, icons, and badges) with
            sanitized inline previews and SVG or PNG download. Works with any tool-capable
            non-Gemini model without an image API key.
          </p>
        </div>
        <Switch checked={createSvgEnabled} onCheckedChange={handleToggleCreateSvg} />
      </div>

      <ImageCreationSection />

      <div className="flex items-center justify-between gap-4 border-t pt-6">
        <div>
          <h3 className="text-base font-medium">Auto-approve subagents</h3>
          <p className="text-sm text-muted-foreground">
            Skip the approval dialog for model-initiated subagent runs. Each run still counts
            against the per-turn subagent limit.
          </p>
        </div>
        <Switch checked={allowSubagents} onCheckedChange={handleToggleAllowSubagents} />
      </div>
    </div>
  );
}
