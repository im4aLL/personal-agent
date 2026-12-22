import { invoke } from "@tauri-apps/api/core";

export type ConnectionMode = "direct" | "proxy";

export type ModelInfo = {
  id: string;
  name: string;
  contextWindow?: number;
};

export type ProviderEndpoint = {
  id: string;
  baseUrl: string;
  apiKey: string;
  connectionMode: ConnectionMode;
};

export type ProviderInput = {
  label: string;
  baseUrl: string;
  apiKey: string;
  connectionMode: ConnectionMode;
  models?: string;
};

export type FetchModelsResult = {
  models: ModelInfo[];
  usedProxy: boolean;
};

export type TestConnectionResult = {
  ok: boolean;
  usedProxy: boolean;
  error?: string;
};

export const OPENCODE_SESSION_HEADER = "x-opencode-session";
export const COMMANDCODE_SESSION_HEADER = "CommandCode-Session-Id";

const GEMINI_BASE_URL_MARKER = "generativelanguage.googleapis.com";
const COMMANDCODE_BASE_URL_MARKER = "commandcode.ai";

const APP_VERSION =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "dev";

export const PERSONAL_AGENT_USER_AGENT = `personal-agent/${APP_VERSION}`;

// Go handling is URL-sniffed (opencode.ai/zen/go), not provider-typed, so custom-domain mirrors won't match.
export function isOpencodeGo(baseUrl: string): boolean {
  return baseUrl.toLowerCase().includes("opencode.ai/zen/go");
}

/**
 * Reports whether a provider is Gemini-family.
 *
 * The AI SDK's generic OpenAI-compatible layer drops Gemini's required
 * `thought_signature` on function-call turns, so multi-turn tool calls always
 * fail with a 400 on Gemini models. Tools are disabled for these providers
 * until that is fixed upstream: https://github.com/vercel/ai/issues/11590
 *
 * The check is URL-sniffed, like the Opencode Go check, so a custom-domain
 * mirror is not detected.
 *
 * @param baseUrl - Provider base URL.
 * @returns `true` when the provider is Gemini-family.
 */
export function isGeminiProvider(baseUrl: string): boolean {
  return baseUrl.includes(GEMINI_BASE_URL_MARKER);
}

/**
 * Reports whether a provider URL targets Command Code.
 *
 * @param baseUrl - Provider base URL.
 * @returns `true` when the URL matches `commandcode.ai`.
 */
export function isCommandCode(baseUrl: string): boolean {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return (
      hostname === COMMANDCODE_BASE_URL_MARKER ||
      hostname.endsWith(`.${COMMANDCODE_BASE_URL_MARKER}`)
    );
  } catch {
    return false;
  }
}

/**
 * Reports whether requests for a provider should go through the Rust proxy.
 *
 * @param provider - Provider connection mode and base URL.
 * @returns `true` for proxy mode, Opencode Go, or Command Code endpoints.
 */
export function shouldUseProxy(provider: {
  baseUrl: string;
  connectionMode: ConnectionMode;
}): boolean {
  return (
    provider.connectionMode === "proxy" ||
    isOpencodeGo(provider.baseUrl) ||
    isCommandCode(provider.baseUrl)
  );
}

/**
 * Builds request headers for an LLM call, adding provider session headers when applicable.
 *
 * @param baseUrl - Provider base URL.
 * @param conversationId - Optional conversation id used to scope session headers.
 * @returns Headers to attach to the outgoing LLM request.
 */
export function buildRequestHeaders(
  baseUrl: string,
  conversationId?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": PERSONAL_AGENT_USER_AGENT,
  };

  if (conversationId && isOpencodeGo(baseUrl)) {
    headers[OPENCODE_SESSION_HEADER] = conversationId;
  }

  if (conversationId && isCommandCode(baseUrl)) {
    headers[COMMANDCODE_SESSION_HEADER] = conversationId;
  }

  return headers;
}

type ProxyRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
};

type ProxyResponse = {
  status: number;
  body: string;
};

export async function fetchProviderModels(endpoint: ProviderEndpoint): Promise<FetchModelsResult> {
  const url = buildModelsUrl(endpoint.baseUrl);
  const headers = buildAuthHeaders(endpoint.baseUrl, endpoint.apiKey);

  if (shouldUseProxy(endpoint)) {
    const models = await fetchModelsViaProxy(url, headers);
    return { models, usedProxy: true };
  }

  try {
    const models = await fetchModelsDirectly(url, headers);
    return { models, usedProxy: false };
  } catch {
    const models = await fetchModelsViaProxy(url, headers);
    return { models, usedProxy: true };
  }
}

export async function testProviderConnection(
  endpoint: ProviderEndpoint,
): Promise<TestConnectionResult> {
  const url = buildModelsUrl(endpoint.baseUrl);
  const headers = buildAuthHeaders(endpoint.baseUrl, endpoint.apiKey);

  if (shouldUseProxy(endpoint)) {
    const result = await testConnectionViaProxy(url, headers);
    return { ...result, usedProxy: true };
  }

  try {
    const result = await testConnectionDirectly(url, headers);
    return { ...result, usedProxy: false };
  } catch {
    const result = await testConnectionViaProxy(url, headers);
    return { ...result, usedProxy: true };
  }
}

function buildModelsUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/$/, "");
  return `${normalized}/models`;
}

/**
 * Builds headers for un-scoped `/models` requests without any session header.
 *
 * @param baseUrl - Provider base URL.
 * @param apiKey - Optional bearer API key.
 * @returns Headers for `/models` discovery and connection checks.
 */
function buildAuthHeaders(baseUrl: string, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": PERSONAL_AGENT_USER_AGENT,
  };

  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  // /models is a plain GET with no conversation scope, so only the
  // User-Agent (never x-opencode-session or CommandCode-Session-Id) goes
  // along. baseUrl is unused beyond keeping the call sites explicit about
  // which provider is queried.
  void baseUrl;

  return headers;
}

async function fetchModelsDirectly(
  url: string,
  headers: Record<string, string>,
): Promise<ModelInfo[]> {
  const response = await fetch(url, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  const data = (await response.json()) as unknown;
  return normalizeModels(data);
}

async function fetchModelsViaProxy(
  url: string,
  headers: Record<string, string>,
): Promise<ModelInfo[]> {
  const response = await proxyRequest({
    method: "GET",
    url,
    headers,
  });

  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = parseJson(response.body);
  return normalizeModels(data);
}

async function testConnectionDirectly(
  url: string,
  headers: Record<string, string>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}: ${response.statusText}` };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Network error",
    };
  }
}

async function testConnectionViaProxy(
  url: string,
  headers: Record<string, string>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await proxyRequest({
      method: "GET",
      url,
      headers,
    });

    if (response.status < 200 || response.status >= 300) {
      return { ok: false, error: `HTTP ${response.status}` };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Proxy request failed",
    };
  }
}

async function proxyRequest(request: ProxyRequest): Promise<ProxyResponse> {
  return invoke<ProxyResponse>("proxy", { request });
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch (error) {
    throw new Error(
      `Invalid JSON response: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }
}

function normalizeModels(data: unknown): ModelInfo[] {
  if (!data || typeof data !== "object") {
    return [];
  }

  const candidate = data as Record<string, unknown>;

  const error = detectApiError(candidate);
  if (error) {
    throw new Error(error);
  }

  if (Array.isArray(candidate.data)) {
    const models = candidate.data
      .map(normalizeModelItem)
      .filter((item): item is ModelInfo => item !== null);
    if (models.length > 0) {
      return models;
    }
  }

  if (Array.isArray(candidate.models)) {
    const models = candidate.models
      .map(normalizeModelItem)
      .filter((item): item is ModelInfo => item !== null);
    if (models.length > 0) {
      return models;
    }
  }

  if (Array.isArray(data)) {
    return data.map(normalizeModelItem).filter((item): item is ModelInfo => item !== null);
  }

  return [];
}

function detectApiError(data: Record<string, unknown>): string | null {
  if (typeof data.error === "string") {
    return data.error;
  }

  if (data.error && typeof data.error === "object") {
    const errorObject = data.error as Record<string, unknown>;
    if (typeof errorObject.message === "string") {
      return errorObject.message;
    }
  }

  return null;
}

function normalizeModelItem(item: unknown): ModelInfo | null {
  if (typeof item === "string" && item) {
    return { id: item, name: item };
  }

  if (!item || typeof item !== "object") {
    return null;
  }

  const model = item as { id?: unknown; name?: unknown; model?: unknown; context_length?: unknown };
  const rawId = model.id ?? model.model ?? "";
  const id = typeof rawId === "string" ? rawId : String(rawId);
  if (!id) {
    return null;
  }

  const rawName = model.name ?? id;
  const name = typeof rawName === "string" ? rawName : String(rawName);

  // OpenRouter's OpenAI-compatible /models response extends the standard
  // shape with this field; other providers simply omit it.
  const contextWindow =
    typeof model.context_length === "number" &&
    Number.isFinite(model.context_length) &&
    model.context_length > 0
      ? model.context_length
      : undefined;

  return { id, name, contextWindow };
}
