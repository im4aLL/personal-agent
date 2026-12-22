import { DEFAULT_COLOR_THEME, isColorThemeId } from "./themes";
import type { ColorThemeId } from "./themes.types";

const DEFAULT_MODEL_STORAGE_KEY = "personal-agent:default-model";
const OLD_MODEL_STORAGE_KEY = "personal-agent:selected-model";
const DISABLED_MODELS_STORAGE_KEY = "personal-agent:disabled-models";
export const TURSO_URL_KEY = "personal-agent:turso-url";
export const TURSO_TOKEN_KEY = "personal-agent:turso-token";
export const WEB_SEARCH_ENABLED_KEY = "personal-agent:web-search-enabled";
export const FETCH_ENABLED_KEY = "personal-agent:fetch-enabled";
export const GOOGLE_SEARCH_ENABLED_KEY = "personal-agent:google-search-enabled";
export const DUCKDUCKGO_SEARCH_ENABLED_KEY = "personal-agent:duckduckgo-search-enabled";
export const CREATE_PDF_ENABLED_KEY = "personal-agent:create-pdf-enabled";
export const CREATE_SVG_ENABLED_KEY = "personal-agent:create-svg-enabled";
export const CREATE_IMAGE_ENABLED_KEY = "personal-agent:create-image-enabled";
export const CREATE_IMAGE_BASE_URL_KEY = "personal-agent:create-image-base-url";
export const CREATE_IMAGE_API_KEY_KEY = "personal-agent:create-image-api-key";
export const CREATE_IMAGE_MODEL_KEY = "personal-agent:create-image-model";
export const CREATE_IMAGE_DEFAULT_SIZE_KEY = "personal-agent:create-image-default-size";
export const DEFAULT_CREATE_IMAGE_SIZE = "1024x1024";
export const MEMORY_ENABLED_KEY = "personal-agent:memory-enabled";
export const SHORT_TERM_MEMORY_ENABLED_KEY = "personal-agent:short-term-memory-enabled";
export const LONG_TERM_MEMORY_ENABLED_KEY = "personal-agent:long-term-memory-enabled";
export const MEMORY_TOKEN_CAP_KEY = "personal-agent:memory-token-cap";
export const ALLOW_FORGETTING_KEY = "personal-agent:allow-forgetting";
export const ALLOW_SUBAGENTS_KEY = "personal-agent:allow-subagents";
export const TAVILY_API_KEY_KEY = "personal-agent:tavily-api-key";
export const CHAT_FIXED_WIDTH_KEY = "personal-agent:chat-fixed-width";
export const COLOR_THEME_KEY = "personal-agent:color-theme";

export type StoredModelSelection = {
  providerId: string;
  modelId: string;
};

export type DisabledModelsRecord = Record<string, string[]>;

function loadFromStorage<T>(key: string, validate: (value: unknown) => value is T): T | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!validate(parsed)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function saveToStorage(key: string, value: unknown): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage errors (e.g. private mode).
  }
}

export function loadSelectedModel(): StoredModelSelection | null {
  const stored = loadFromStorage(DEFAULT_MODEL_STORAGE_KEY, isValidStoredModelSelection);
  if (stored) {
    return stored;
  }

  // Migrate from old key.
  const migrated = loadFromStorage(OLD_MODEL_STORAGE_KEY, isValidStoredModelSelection);
  if (migrated) {
    saveToStorage(DEFAULT_MODEL_STORAGE_KEY, migrated);
    try {
      window.localStorage.removeItem(OLD_MODEL_STORAGE_KEY);
    } catch {
      // Ignore.
    }
    return migrated;
  }

  return null;
}

export function saveSelectedModel(selection: StoredModelSelection): void {
  saveToStorage(DEFAULT_MODEL_STORAGE_KEY, selection);
}

export function loadDisabledModels(): Set<string> {
  const data = loadFromStorage(DISABLED_MODELS_STORAGE_KEY, isValidDisabledModels);
  if (!data) {
    return new Set<string>();
  }

  const result = new Set<string>();
  for (const [providerId, modelIds] of Object.entries(data)) {
    for (const modelId of modelIds) {
      result.add(`${providerId}:${modelId}`);
    }
  }

  return result;
}

export function saveDisabledModels(disabled: Set<string>): void {
  const record: DisabledModelsRecord = {};

  for (const key of disabled) {
    const separatorIndex = key.indexOf(":");
    if (separatorIndex === -1) {
      continue;
    }

    const providerId = key.slice(0, separatorIndex);
    const modelId = key.slice(separatorIndex + 1);

    if (!record[providerId]) {
      record[providerId] = [];
    }

    record[providerId].push(modelId);
  }

  saveToStorage(DISABLED_MODELS_STORAGE_KEY, record);
}

function isValidDisabledModels(value: unknown): value is DisabledModelsRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  for (const [key, val] of Object.entries(candidate)) {
    if (typeof key !== "string" || !Array.isArray(val)) {
      return false;
    }

    if (!val.every((item) => typeof item === "string")) {
      return false;
    }
  }

  return true;
}

function isValidStoredModelSelection(value: unknown): value is StoredModelSelection {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.providerId === "string" &&
    candidate.providerId.length > 0 &&
    typeof candidate.modelId === "string" &&
    candidate.modelId.length > 0
  );
}

export function toStoredModelSelection(providerId: string, modelId: string): StoredModelSelection {
  return { providerId, modelId };
}

export function loadTursoUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TURSO_URL_KEY);
  } catch {
    return null;
  }
}

export function loadTursoToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TURSO_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveTursoConfig(url: string, token: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TURSO_URL_KEY, url);
    window.localStorage.setItem(TURSO_TOKEN_KEY, token);
  } catch {
    // Ignore storage errors.
  }
}

export function clearTursoConfig(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TURSO_URL_KEY);
    window.localStorage.removeItem(TURSO_TOKEN_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function loadBooleanFlag(key: string, defaultValue = false): boolean {
  if (typeof window === "undefined") return defaultValue;
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? defaultValue : raw === "true";
  } catch {
    return defaultValue;
  }
}

function saveBooleanFlag(key: string, value: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // Ignore storage errors.
  }
}

export function loadWebSearchEnabled(): boolean {
  return loadBooleanFlag(WEB_SEARCH_ENABLED_KEY);
}

export function saveWebSearchEnabled(enabled: boolean): void {
  saveBooleanFlag(WEB_SEARCH_ENABLED_KEY, enabled);
}

export function loadFetchEnabled(): boolean {
  return loadBooleanFlag(FETCH_ENABLED_KEY);
}

export function saveFetchEnabled(enabled: boolean): void {
  saveBooleanFlag(FETCH_ENABLED_KEY, enabled);
}

export function loadGoogleSearchEnabled(): boolean {
  return loadBooleanFlag(GOOGLE_SEARCH_ENABLED_KEY);
}

export function saveGoogleSearchEnabled(enabled: boolean): void {
  saveBooleanFlag(GOOGLE_SEARCH_ENABLED_KEY, enabled);
}

export function loadDuckDuckGoSearchEnabled(): boolean {
  return loadBooleanFlag(DUCKDUCKGO_SEARCH_ENABLED_KEY);
}

export function saveDuckDuckGoSearchEnabled(enabled: boolean): void {
  saveBooleanFlag(DUCKDUCKGO_SEARCH_ENABLED_KEY, enabled);
}

export function loadCreatePdfEnabled(): boolean {
  return loadBooleanFlag(CREATE_PDF_ENABLED_KEY);
}

export function saveCreatePdfEnabled(enabled: boolean): void {
  saveBooleanFlag(CREATE_PDF_ENABLED_KEY, enabled);
}

/**
 * Reads whether the `createSvg` tool is enabled in Settings > Tool.
 *
 * @returns `true` when SVG creation is enabled.
 */
export function loadCreateSvgEnabled(): boolean {
  return loadBooleanFlag(CREATE_SVG_ENABLED_KEY);
}

/**
 * Persists whether the `createSvg` tool is enabled.
 *
 * @param enabled - Whether SVG creation is enabled.
 */
export function saveCreateSvgEnabled(enabled: boolean): void {
  saveBooleanFlag(CREATE_SVG_ENABLED_KEY, enabled);
}

/**
 * Reads a raw string value from localStorage.
 *
 * @param key - Storage key to read.
 * @returns Stored string, or `null` when unavailable or absent.
 */
function loadStringValue(key: string): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Persists a raw string value to localStorage.
 *
 * @param key - Storage key to write.
 * @param value - Value to store.
 */
function saveStringValue(key: string, value: string): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Removes a key from localStorage.
 *
 * @param key - Storage key to remove.
 */
function removeStorageKey(key: string): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Reads whether the `createImage` tool is enabled in Settings > Tool.
 *
 * @returns `true` when image creation is enabled.
 */
export function loadCreateImageEnabled(): boolean {
  return loadBooleanFlag(CREATE_IMAGE_ENABLED_KEY);
}

/**
 * Persists whether the `createImage` tool is enabled.
 *
 * @param enabled - Whether image creation is enabled.
 */
export function saveCreateImageEnabled(enabled: boolean): void {
  saveBooleanFlag(CREATE_IMAGE_ENABLED_KEY, enabled);
}

/**
 * Reads the configured base URL for the `createImage` endpoint.
 *
 * @returns Stored base URL, or `null` when unset.
 */
export function loadCreateImageBaseUrl(): string | null {
  return loadStringValue(CREATE_IMAGE_BASE_URL_KEY);
}

/**
 * Persists the base URL for the `createImage` endpoint.
 *
 * @param baseUrl - OpenAI-compatible API base URL.
 */
export function saveCreateImageBaseUrl(baseUrl: string): void {
  saveStringValue(CREATE_IMAGE_BASE_URL_KEY, baseUrl);
}

/**
 * Reads the configured API key for the `createImage` endpoint.
 *
 * @returns Stored API key, or `null` when unset.
 */
export function loadCreateImageApiKey(): string | null {
  return loadStringValue(CREATE_IMAGE_API_KEY_KEY);
}

/**
 * Persists the API key for the `createImage` endpoint.
 *
 * @param apiKey - Bearer API key for the image generation endpoint.
 */
export function saveCreateImageApiKey(apiKey: string): void {
  saveStringValue(CREATE_IMAGE_API_KEY_KEY, apiKey);
}

/**
 * Reads the configured model identifier for the `createImage` tool.
 *
 * @returns Stored model id, or `null` when unset.
 */
export function loadCreateImageModel(): string | null {
  return loadStringValue(CREATE_IMAGE_MODEL_KEY);
}

/**
 * Persists the model identifier for the `createImage` tool.
 *
 * @param model - Model id supporting `/images/generations`.
 */
export function saveCreateImageModel(model: string): void {
  saveStringValue(CREATE_IMAGE_MODEL_KEY, model);
}

/**
 * Reads the optional default size for the `createImage` tool.
 *
 * @returns Stored size string, or `DEFAULT_CREATE_IMAGE_SIZE` when unset.
 */
export function loadCreateImageDefaultSize(): string {
  const stored = loadStringValue(CREATE_IMAGE_DEFAULT_SIZE_KEY);
  return stored?.trim() ? stored.trim() : DEFAULT_CREATE_IMAGE_SIZE;
}

/**
 * Persists the optional default size for the `createImage` tool.
 *
 * @param size - Image dimensions string (for example `1024x1024`).
 */
export function saveCreateImageDefaultSize(size: string): void {
  saveStringValue(CREATE_IMAGE_DEFAULT_SIZE_KEY, size);
}

/**
 * Clears all stored `createImage` endpoint credentials and settings.
 */
export function clearCreateImageConfig(): void {
  removeStorageKey(CREATE_IMAGE_BASE_URL_KEY);
  removeStorageKey(CREATE_IMAGE_API_KEY_KEY);
  removeStorageKey(CREATE_IMAGE_MODEL_KEY);
  removeStorageKey(CREATE_IMAGE_DEFAULT_SIZE_KEY);
}

export function loadMemoryEnabled(): boolean {
  return loadBooleanFlag(MEMORY_ENABLED_KEY);
}

export function saveMemoryEnabled(enabled: boolean): void {
  saveBooleanFlag(MEMORY_ENABLED_KEY, enabled);
}

export function loadShortTermMemoryEnabled(): boolean {
  return loadBooleanFlag(SHORT_TERM_MEMORY_ENABLED_KEY, true);
}

export function saveShortTermMemoryEnabled(enabled: boolean): void {
  saveBooleanFlag(SHORT_TERM_MEMORY_ENABLED_KEY, enabled);
}

export function loadLongTermMemoryEnabled(): boolean {
  return loadBooleanFlag(LONG_TERM_MEMORY_ENABLED_KEY, true);
}

export function saveLongTermMemoryEnabled(enabled: boolean): void {
  saveBooleanFlag(LONG_TERM_MEMORY_ENABLED_KEY, enabled);
}

export const DEFAULT_MEMORY_TOKEN_CAP = 500;
export const MIN_MEMORY_TOKEN_CAP = 1;
export const MAX_MEMORY_TOKEN_CAP = 2000;

export function loadMemoryTokenCap(): number {
  if (typeof window === "undefined") return DEFAULT_MEMORY_TOKEN_CAP;
  try {
    const raw = window.localStorage.getItem(MEMORY_TOKEN_CAP_KEY);
    if (raw === null) return DEFAULT_MEMORY_TOKEN_CAP;
    const parsed = Number(raw);
    if (
      !Number.isInteger(parsed) ||
      parsed < MIN_MEMORY_TOKEN_CAP ||
      parsed > MAX_MEMORY_TOKEN_CAP
    ) {
      return DEFAULT_MEMORY_TOKEN_CAP;
    }
    return parsed;
  } catch {
    return DEFAULT_MEMORY_TOKEN_CAP;
  }
}

export function saveMemoryTokenCap(cap: number): void {
  if (typeof window === "undefined") return;
  if (!Number.isInteger(cap) || cap < MIN_MEMORY_TOKEN_CAP || cap > MAX_MEMORY_TOKEN_CAP) {
    return;
  }
  try {
    window.localStorage.setItem(MEMORY_TOKEN_CAP_KEY, String(cap));
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Reads the Settings > Preferences switch that lets the `forget` tool delete one
 * memory for any turn.
 *
 * It defaults to `false`, so the tool refuses until the user opts in.
 *
 * @returns `true` when the user has opted into agent-initiated forgetting.
 */
export function loadAllowForgetting(): boolean {
  return loadBooleanFlag(ALLOW_FORGETTING_KEY);
}

/**
 * Persists the Settings > Preferences switch that lets the `forget` tool delete
 * one memory for any turn.
 *
 * @param enabled - `true` when the agent may forget a memory without a per-message prompt.
 */
export function saveAllowForgetting(enabled: boolean): void {
  saveBooleanFlag(ALLOW_FORGETTING_KEY, enabled);
}

/**
 * Reads the Settings > Tool switch that lets model-initiated subagent runs skip
 * the approval dialog.
 *
 * It defaults to `false`, so a fresh install still asks before every spawn.
 *
 * @returns `true` when the user has opted into automatic subagent approval.
 */
export function loadAllowSubagents(): boolean {
  return loadBooleanFlag(ALLOW_SUBAGENTS_KEY);
}

/**
 * Persists the Settings > Tool switch that skips the subagent approval dialog.
 *
 * @param enabled - `true` when model-initiated subagent runs need no approval.
 */
export function saveAllowSubagents(enabled: boolean): void {
  saveBooleanFlag(ALLOW_SUBAGENTS_KEY, enabled);
}

export function loadTavilyApiKey(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TAVILY_API_KEY_KEY);
  } catch {
    return null;
  }
}

export function saveTavilyApiKey(apiKey: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TAVILY_API_KEY_KEY, apiKey);
  } catch {
    // Ignore storage errors.
  }
}

export function clearTavilyApiKey(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TAVILY_API_KEY_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function loadChatFixedWidth(): boolean {
  return loadBooleanFlag(CHAT_FIXED_WIDTH_KEY, true);
}

export function saveChatFixedWidth(enabled: boolean): void {
  saveBooleanFlag(CHAT_FIXED_WIDTH_KEY, enabled);
}

/**
 * Reads the selected color theme from localStorage.
 *
 * @returns Stored valid color theme id, or `DEFAULT_COLOR_THEME` when unset or invalid.
 */
export function loadColorTheme(): ColorThemeId {
  const raw = loadStringValue(COLOR_THEME_KEY);
  return isColorThemeId(raw) ? raw : DEFAULT_COLOR_THEME;
}

/**
 * Persists the selected color theme to localStorage.
 *
 * @param colorTheme - Color theme id to store.
 */
export function saveColorTheme(colorTheme: ColorThemeId): void {
  saveStringValue(COLOR_THEME_KEY, colorTheme);
}
