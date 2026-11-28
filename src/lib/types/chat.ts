import type { ConnectionMode, ModelInfo } from "#lib/providers";

export type MessageRole = "user" | "assistant" | "system";

export type MessageStatus = "sent" | "streaming" | "error";

export type ThinkingBlock = {
  content: string;
  isCollapsed?: boolean;
};

export type MessageModelInfo = {
  providerId: string;
  providerName: string;
  modelId: string;
  modelName: string;
};

export type Attachment = {
  id: string;
  name: string;
  type: string;
  size: number;
  data?: string;
};

export type Message = {
  id: string;
  role: MessageRole;
  content: string;
  reasoning?: ThinkingBlock;
  status?: MessageStatus;
  error?: string;
  editedAt?: Date;
  createdAt: Date;
  model?: MessageModelInfo;
  thinkingLevel?: string;
  attachments?: Attachment[];
};

export type ConversationSummary = Omit<Conversation, "messages" | "summary" | "summarizedUpToId">;

export type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  pinned: boolean;
  tags: string[];
  /** Persisted compaction summary covering messages up to `summarizedUpToId`. Undefined until loaded from Turso. */
  summary?: string | null;
  /** Id of the last message covered by `summary`; undefined until loaded from Turso. */
  summarizedUpToId?: string | null;
  updatedAt: Date;
  createdAt: Date;
};

/**
 * A stored provider as the UI and the send path see it.
 *
 * It lives in the shared chat contracts so `lib` modules such as `title.ts` can
 * accept a provider without importing the store. The store re-exports it, so
 * existing `#store/chat` imports keep working.
 */
export type ProviderInfo = {
  /** Stable provider id. */
  id: string;
  /** Internal provider name passed to the AI SDK as the provider instance name. */
  name: string;
  /** User-facing provider label. */
  label: string;
  /** OpenAI-compatible base URL. */
  baseUrl: string;
  /** Stored API key. */
  apiKey: string;
  /** Whether this is the default provider. */
  isDefault: boolean;
  /** Whether requests must go through the Rust proxy. */
  connectionMode: ConnectionMode;
  /** Models known for this provider. */
  models: ModelInfo[];
  /** Set while the model list is being refreshed. */
  isLoadingModels?: boolean;
  /** Last model-list refresh error, when one occurred. */
  modelsError?: string | null;
  /** Whether provider sync is enabled for this provider. */
  syncEnabled?: boolean;
};

export type UserInstruction = {
  id: string;
  name: string;
  content: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type Skill = {
  id: string;
  name: string;
  description: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
};

export type CustomAgent = {
  id: string;
  name: string;
  description: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
};
