"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { Switch } from "#components/ui/switch";
import {
  clearCreateImageConfig,
  DEFAULT_CREATE_IMAGE_SIZE,
  loadCreateImageApiKey,
  loadCreateImageBaseUrl,
  loadCreateImageDefaultSize,
  loadCreateImageEnabled,
  loadCreateImageModel,
  saveCreateImageApiKey,
  saveCreateImageBaseUrl,
  saveCreateImageDefaultSize,
  saveCreateImageEnabled,
  saveCreateImageModel,
} from "#lib/config";
import { isCommandCode } from "#lib/providers";
import { useChatStore } from "#store/chat";

/**
 * Validates the configured image creation endpoint, key, and model.
 *
 * @param baseUrl - OpenAI-compatible base URL.
 * @param apiKey - Bearer API key.
 * @param model - Image model identifier.
 * @returns Validation error message, or `null` when valid.
 */
function validateImageConfig(baseUrl: string, apiKey: string, model: string): string | null {
  const trimmedUrl = baseUrl.trim();

  if (!trimmedUrl) {
    return "Endpoint base URL is required.";
  }

  let parsedUrl: URL;

  try {
    parsedUrl = new URL(trimmedUrl);
  } catch {
    return "Endpoint base URL must be a valid http:// or https:// URL.";
  }

  if ((parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") || !parsedUrl.hostname) {
    return "Endpoint base URL must start with http:// or https:// and include a host.";
  }

  if (isCommandCode(trimmedUrl)) {
    return "Command Code endpoints do not support image generation (/images/generations).";
  }

  if (!apiKey.trim()) {
    return "API key is required.";
  }

  if (!model.trim()) {
    return "Image model id is required.";
  }

  return null;
}

/**
 * Settings > Tool section for configuring the opt-in `createImage` tool.
 *
 * @returns Image creation settings form and enable toggle.
 */
export function ImageCreationSection() {
  const providers = useChatStore((state) => state.providers);
  const [enabled, setEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [defaultSize, setDefaultSize] = useState(DEFAULT_CREATE_IMAGE_SIZE);
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    setEnabled(loadCreateImageEnabled());
    setBaseUrl(loadCreateImageBaseUrl() ?? "");
    setApiKey(loadCreateImageApiKey() ?? "");
    setModel(loadCreateImageModel() ?? "");
    setDefaultSize(loadCreateImageDefaultSize());
  }, []);

  const isUnsupportedUrl = baseUrl.trim().length > 0 && isCommandCode(baseUrl.trim());
  const validationError =
    touched || isUnsupportedUrl ? validateImageConfig(baseUrl, apiKey, model) : null;

  /**
   * Prefills endpoint URL and API key from a saved provider.
   *
   * @param providerId - Saved provider id chosen by the user.
   */
  function handleSelectProvider(providerId: string) {
    setSelectedProviderId(providerId);

    if (!providerId) {
      return;
    }

    const provider = providers.find((item) => item.id === providerId);

    if (!provider) {
      return;
    }

    if (isCommandCode(provider.baseUrl)) {
      toast.error("Unsupported provider", {
        description: "Command Code models do not support image generation (/images/generations).",
      });
      return;
    }

    setBaseUrl(provider.baseUrl);
    setApiKey(provider.apiKey);
    setTouched(false);
  }

  /**
   * Toggles the `createImage` tool after verifying saved configuration is valid.
   *
   * @param nextEnabled - Desired enabled state.
   */
  function handleToggleEnabled(nextEnabled: boolean) {
    if (nextEnabled) {
      const savedUrl = (loadCreateImageBaseUrl() ?? "").trim();
      const savedKey = (loadCreateImageApiKey() ?? "").trim();
      const savedModel = (loadCreateImageModel() ?? "").trim();
      const savedSize = loadCreateImageDefaultSize();
      const formError = validateImageConfig(baseUrl, apiKey, model);
      const savedError = validateImageConfig(savedUrl, savedKey, savedModel);
      const hasUnsavedChanges =
        baseUrl.trim() !== savedUrl ||
        apiKey.trim() !== savedKey ||
        model.trim() !== savedModel ||
        (defaultSize.trim() || DEFAULT_CREATE_IMAGE_SIZE) !== savedSize;

      if (!formError && (savedError || hasUnsavedChanges)) {
        toast.error("Unsaved settings", {
          description: "Save your image creation settings before enabling.",
        });
        return;
      }

      if (savedError) {
        setTouched(true);
        toast.error("Configuration required", {
          description: `Save valid image creation settings first. ${savedError}`,
        });
        return;
      }
    }

    setEnabled(nextEnabled);
    saveCreateImageEnabled(nextEnabled);
    toast.success(nextEnabled ? "Image creation enabled" : "Image creation disabled");
  }

  /**
   * Validates and saves the image creation endpoint settings.
   *
   * @param event - Form submit event.
   */
  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);

    const error = validateImageConfig(baseUrl, apiKey, model);

    if (error) {
      toast.error("Invalid image creation config", { description: error });
      return;
    }

    saveCreateImageBaseUrl(baseUrl.trim());
    saveCreateImageApiKey(apiKey.trim());
    saveCreateImageModel(model.trim());
    saveCreateImageDefaultSize(defaultSize.trim() || DEFAULT_CREATE_IMAGE_SIZE);
    toast.success("Image creation settings saved");
  }

  /**
   * Clears stored image creation credentials and disables the tool if active.
   */
  function handleClear() {
    clearCreateImageConfig();
    setBaseUrl("");
    setApiKey("");
    setModel("");
    setDefaultSize(DEFAULT_CREATE_IMAGE_SIZE);
    setSelectedProviderId("");
    setTouched(false);

    if (enabled) {
      setEnabled(false);
      saveCreateImageEnabled(false);
    }

    toast.success("Image creation settings cleared");
  }

  return (
    <div className="space-y-4 border-t pt-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-medium">Image creation</h3>
          <p className="text-sm text-muted-foreground">
            Generate images via an OpenAI-compatible <code>/images/generations</code> endpoint and
            render them inline on assistant messages.
          </p>
        </div>
        <Switch checked={enabled} onCheckedChange={handleToggleEnabled} />
      </div>

      <p className="text-xs text-muted-foreground">
        Requires a tool-capable non-Gemini chat model. Some providers and models (such as Command
        Code) do not support image generation endpoints, so configure a dedicated image-capable
        endpoint and model below.
      </p>

      <form onSubmit={handleSave} className="grid gap-4">
        {providers.length > 0 && (
          <div className="grid gap-2">
            <Label htmlFor="create-image-provider">Copy from saved provider (optional)</Label>
            <select
              id="create-image-provider"
              value={selectedProviderId}
              onChange={(event) => handleSelectProvider(event.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <option value="">Custom endpoint</option>
              {providers.map((provider) => {
                const unsupported = isCommandCode(provider.baseUrl);
                return (
                  <option key={provider.id} value={provider.id} disabled={unsupported}>
                    {provider.label}
                    {unsupported ? " (does not support image generation)" : ""}
                  </option>
                );
              })}
            </select>
          </div>
        )}

        <div className="grid gap-2">
          <Label htmlFor="create-image-base-url">Endpoint base URL</Label>
          <Input
            id="create-image-base-url"
            type="url"
            placeholder="https://api.openai.com/v1"
            value={baseUrl}
            onChange={(event) => {
              setSelectedProviderId("");
              setBaseUrl(event.target.value);
            }}
            onBlur={() => setTouched(true)}
            aria-invalid={isUnsupportedUrl}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="create-image-api-key">API key</Label>
          <Input
            id="create-image-api-key"
            type="password"
            placeholder="Enter API key"
            value={apiKey}
            onChange={(event) => {
              setSelectedProviderId("");
              setApiKey(event.target.value);
            }}
            onBlur={() => setTouched(true)}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="create-image-model">Image model</Label>
            <Input
              id="create-image-model"
              type="text"
              placeholder="gpt-image-1"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              onBlur={() => setTouched(true)}
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="create-image-default-size">Default size (optional)</Label>
            <Input
              id="create-image-default-size"
              type="text"
              placeholder={DEFAULT_CREATE_IMAGE_SIZE}
              value={defaultSize}
              onChange={(event) => setDefaultSize(event.target.value)}
            />
          </div>
        </div>

        {validationError && <p className="text-sm text-destructive">{validationError}</p>}

        <div className="flex gap-2">
          <Button type="submit">Save</Button>
          <Button type="button" variant="ghost" onClick={handleClear}>
            Clear
          </Button>
        </div>
      </form>
    </div>
  );
}
