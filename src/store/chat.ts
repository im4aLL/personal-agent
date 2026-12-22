"use client";

import { create } from "zustand";
import {
  loadDisabledModels,
  loadSelectedModel,
  saveDisabledModels,
  saveSelectedModel,
  toStoredModelSelection,
} from "#lib/config";
import { createConversationId } from "#lib/ids";
import * as providerEncryption from "#lib/providerEncryption";
import type { ProviderRecord } from "#lib/providerStorage";
import * as providerStorage from "#lib/providerStorage";
import type { MergeSummary, SyncStatus } from "#lib/providerSync";
import * as providerSync from "#lib/providerSync";
import type { ConnectionMode, ModelInfo, ProviderInput } from "#lib/providers";
import { fetchProviderModels } from "#lib/providers";
import { cancelConversationApprovals } from "#lib/subagent-approval";
import { getTursoConfig } from "#lib/turso";
import {
  deleteConversation as deleteConversationRemote,
  deleteMessage as deleteMessageRemote,
  loadConversationMetadata,
  loadConversationSummaries,
  loadConversationsForMonth,
  loadMessages as loadMessagesRemote,
  runMigrations,
  saveConversation,
  saveMessage,
  truncateMessages,
} from "#lib/turso-repository";
import type {
  Attachment,
  Conversation,
  ConversationSummary,
  Message,
  MessageModelInfo,
  ProviderInfo,
} from "#lib/types/chat";
import { buildForkedConversation } from "./chat-fork";
import { applyMessageEdit, isSummaryInvalidatedBy, regenerateMessages } from "./chat-helpers";
import { createChatTransientSlice, withoutConversationQueues } from "./chat-transient";
import type { ChatTransientSlice } from "./chat-transient.types";

// Re-exported here so existing imports (#store/chat) keep working after the id
// generators moved to lib/ids.ts, which chat-fork.ts can import without a cycle.
export { createConversationId, createMessageId } from "#lib/ids";
export type { ConnectionMode, ProviderInfo, ProviderInput };

const PROVIDER_SYNC_KEY_STORAGE_KEY = "personal-agent:provider-sync-key";

export const DEFAULT_CONVERSATION_TITLE = "New chat";

export type MonthGroup = { month: string; label: string; count: number };

export type ChatState = {
  conversations: Conversation[];
  selectedConversationId: string | null;
  selectedModel: { providerId: string; modelId: string };
  providers: ProviderInfo[];
  thinkingLevel: string;
  isHistoryLoaded: boolean;
  isHistoryLoading: boolean;
  historyError: string | null;
  messagesLoading: Set<string>;
  loadedConversationIds: Set<string>;
  today: ConversationSummary[];
  yesterday: ConversationSummary[];
  previous7Days: ConversationSummary[];
  monthGroups: MonthGroup[];
  monthConversations: Record<string, ConversationSummary[]>;
  monthConversationLimits: Record<string, { limit: number; hasMore: boolean }>;
  monthsLoading: Set<string>;
  providerSyncEnabled: boolean;
  providerSyncKey: CryptoKey | null;
  providerSyncKeyLoaded: boolean;
  providerSyncStatus: SyncStatus;
  providerSyncError: string | null;
  providerSyncSummary: MergeSummary | null;
  providerSyncPending: boolean;
  disabledModels: Set<string>;
  /**
   * Selects a conversation and lazily loads its messages.
   *
   * Sets `selectedConversationId` unconditionally, including to `null`, and
   * starts `loadMessagesForConversation` only when the id has no loaded marker
   * yet. A load already in flight is left alone, because that action has its
   * own guard.
   *
   * @param id - Conversation to select, or `null` to clear the selection.
   */
  selectConversation: (id: string | null) => void;
  /**
   * Selects a conversation from sidebar metadata, seeding its row first.
   *
   * Search results render straight from `ConversationSummary` rows, so a hit can
   * name a conversation that no date group has seeded into `conversations` yet
   * (an older month that was never expanded). The lazy message load only updates
   * an existing row, so without seeding the chat area would show the empty state.
   * The row is inserted from the real summary - title, pin, tags, timestamps -
   * instead of a placeholder title, and only when no row with that id is in the
   * store, so an existing conversation is never replaced by a messages-less copy.
   *
   * @param summary - Sidebar metadata of the conversation to select.
   */
  selectConversationFromSummary: (summary: ConversationSummary) => void;
  setSelectedModel: (providerId: string, modelId: string) => void;
  setConversations: (conversations: Conversation[]) => void;
  setThinkingLevel: (level: string) => void;
  createConversation: (selectAfterCreate?: boolean) => string;
  /**
   * Creates a fork of one conversation and selects it.
   *
   * Inserts a new conversation at the head of `conversations` and `today`,
   * marks it loaded, and persists it with `saveConversation` when Turso is
   * configured. The source conversation is never mutated.
   *
   * @param sourceId - Conversation to copy. Its messages must already be loaded.
   * @param upToMessageId - Last message to copy, or `null`/omitted for a whole fork.
   * @returns Id of the new conversation, or `null` when the source is unknown,
   *   its messages are not loaded, or there is nothing to copy.
   */
  forkConversation: (sourceId: string, upToMessageId?: string | null) => string | null;
  renameConversation: (id: string, title: string) => void;
  deleteConversation: (id: string) => void;
  togglePin: (id: string) => void;
  setConversationTitle: (id: string, title: string) => void;
  setConversationSummary: (
    id: string,
    summary: string | null,
    summarizedUpToId: string | null,
  ) => void;
  setConversationTags: (id: string, tags: string[]) => void;
  addMessage: (conversationId: string, message: Message) => void;
  /**
   * Attaches a generated or session-only file to a message in memory without mutating content or persisting to Turso.
   *
   * @param conversationId - Conversation owning the message.
   * @param messageId - Message to attach to.
   * @param attachment - Attachment payload to append.
   */
  addMessageAttachment: (conversationId: string, messageId: string, attachment: Attachment) => void;
  /**
   * Clears in-memory attachments on a message (for example before retrying a turn).
   *
   * @param conversationId - Conversation owning the message.
   * @param messageId - Message whose attachments should be cleared.
   */
  clearMessageAttachments: (conversationId: string, messageId: string) => void;
  appendMessageContent: (conversationId: string, messageId: string, delta: string) => void;
  appendMessageReasoning: (conversationId: string, messageId: string, delta: string) => void;
  setMessageOutput: (
    conversationId: string,
    messageId: string,
    output: Pick<Message, "content" | "reasoning">,
  ) => void;
  setMessageStatus: (conversationId: string, messageId: string, status: Message["status"]) => void;
  setMessageError: (conversationId: string, messageId: string, error: string) => void;
  deleteMessage: (conversationId: string, messageId: string) => void;
  regenerate: (conversationId: string) => void;
  editMessage: (conversationId: string, messageId: string, content: string) => void;
  persistConversation: (conversationId: string) => void;
  loadHistory: () => Promise<void>;
  /**
   * Loads messages and compaction metadata into an existing conversation row.
   *
   * It updates an existing row only and never re-creates an absent
   * conversation: a row that disappears while the load is in flight was
   * deleted, or dropped by a history reload, so the load gives up its loading
   * flag, its loaded marker, and a selection that names that id instead of
   * inserting an orphan row.
   *
   * @param conversationId - Conversation whose messages are loaded lazily.
   */
  loadMessagesForConversation: (conversationId: string) => Promise<void>;
  loadMonthConversations: (month: string, limit?: number) => Promise<void>;
  loadMoreMonthConversations: (month: string) => Promise<void>;
  addProvider: (input: ProviderInput) => void;
  updateProvider: (id: string, input: ProviderInput) => void;
  deleteProvider: (id: string) => void;
  setDefaultProvider: (id: string) => void;
  setProviderSyncEnabledFlag: (providerId: string, enabled: boolean) => void;
  refreshProviderModels: (providerId: string) => Promise<void>;
  enableProviderSync: (options: {
    passphrase?: string;
    recoveryKey?: string;
  }) => Promise<string | undefined>;
  disableProviderSync: () => void;
  syncProviders: (
    onSummary?: (summary: MergeSummary) => Promise<boolean>,
  ) => Promise<providerSync.MergeResult>;
  loadProviderSyncKey: () => Promise<void>;
  toggleModelEnabled: (providerId: string, modelId: string, enabled: boolean) => void;
  setProviderModelsEnabled: (providerId: string, enabled: boolean) => void;
  setModelsEnabled: (modelKeys: string[], enabled: boolean) => void;
  setAllModelsEnabled: (enabled: boolean) => void;
  isModelEnabled: (providerId: string, modelId: string) => boolean;
  getEnabledModels: (providerId: string) => ModelInfo[];
} & ChatTransientSlice;

export const PROVIDER_PRESETS: ProviderInput[] = [
  {
    label: "Opencode Go",
    baseUrl: "https://opencode.ai/zen/go/v1",
    apiKey: "",
    connectionMode: "direct",
  },
  {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    connectionMode: "direct",
  },
  {
    label: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    apiKey: "",
    connectionMode: "direct",
  },
  {
    label: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    apiKey: "",
    connectionMode: "direct",
  },
  {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "",
    connectionMode: "direct",
  },
];

const DEFAULT_MODEL = {
  providerId: "opencode-go",
  modelId: "mimo-v2.5",
};

export function createProviderId(label: string): string {
  return `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`;
}

function createProviderName(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function parseManualModels(value: string | undefined): ModelInfo[] {
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .map((id) => ({ id, name: id }));
}

function recordToProvider(record: ProviderRecord): ProviderInfo {
  return {
    id: record.id,
    name: record.name,
    label: record.label,
    baseUrl: record.baseUrl,
    apiKey: record.apiKey,
    isDefault: record.isDefault,
    connectionMode: record.connectionMode,
    models: record.models
      ? record.models.map((model) => ({
          id: model.id,
          name: model.id,
          contextWindow: model.contextWindow,
        }))
      : [],
    isLoadingModels: false,
    modelsError: null,
    syncEnabled: record.syncEnabled,
  };
}

function providerToRecord(provider: ProviderInfo): ProviderRecord {
  return {
    id: provider.id,
    name: provider.name,
    label: provider.label,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    isDefault: provider.isDefault,
    connectionMode: provider.connectionMode,
    models: provider.models.map((model) => ({ id: model.id, contextWindow: model.contextWindow })),
    updated_at: new Date().toISOString(),
    syncEnabled: provider.syncEnabled,
  };
}

function loadProviderState(): ProviderInfo[] {
  return providerStorage.getAll().map(recordToProvider);
}

function loadModelSelection(
  providers: ProviderInfo[],
  disabledModels: Set<string>,
): { providerId: string; modelId: string } {
  const stored = loadSelectedModel();
  if (!stored) {
    return getFallbackModel(providers, disabledModels);
  }

  // Validate: the stored provider must exist and the stored model must be enabled.
  const provider = providers.find((p) => p.id === stored.providerId);
  if (!provider) {
    return getFallbackModel(providers, disabledModels);
  }

  const model = provider.models.find((m) => m.id === stored.modelId);
  if (!model) {
    return getFallbackModel(providers, disabledModels);
  }

  if (disabledModels.has(`${stored.providerId}:${stored.modelId}`)) {
    const firstEnabled = provider.models.find(
      (m) => !disabledModels.has(`${stored.providerId}:${m.id}`),
    );
    if (firstEnabled) {
      return { providerId: stored.providerId, modelId: firstEnabled.id };
    }

    return getFallbackModel(providers, disabledModels);
  }

  return {
    providerId: stored.providerId,
    modelId: stored.modelId,
  };
}

function getFallbackModel(
  providers: ProviderInfo[],
  disabledModels: Set<string>,
): { providerId: string; modelId: string } {
  for (const provider of providers) {
    const firstEnabled = provider.models.find((m) => !disabledModels.has(`${provider.id}:${m.id}`));
    if (firstEnabled) {
      return { providerId: provider.id, modelId: firstEnabled.id };
    }
  }

  return DEFAULT_MODEL;
}

function loadConversations(): Conversation[] {
  return [];
}

function isTursoConfigured(): boolean {
  return getTursoConfig() !== null;
}

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

async function loadStoredProviderSyncKey(): Promise<CryptoKey | null> {
  if (!isBrowser()) {
    return null;
  }

  try {
    const stored = window.localStorage.getItem(PROVIDER_SYNC_KEY_STORAGE_KEY);
    if (!stored) {
      return null;
    }

    return providerEncryption.importKeyFromBase64(stored);
  } catch {
    return null;
  }
}

function clearStoredProviderSyncKey(): void {
  if (!isBrowser()) {
    return;
  }

  try {
    window.localStorage.removeItem(PROVIDER_SYNC_KEY_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function getSelectedModelInfo(
  state: Pick<ChatState, "providers" | "selectedModel">,
): MessageModelInfo {
  const provider = state.providers.find((item) => item.id === state.selectedModel.providerId);
  const model = provider?.models.find((item) => item.id === state.selectedModel.modelId);

  return {
    providerId: state.selectedModel.providerId,
    providerName: provider?.label ?? state.selectedModel.providerId,
    modelId: state.selectedModel.modelId,
    modelName: model?.name ?? state.selectedModel.modelId,
  };
}

function persistProviders(providers: ProviderInfo[]) {
  providerStorage.saveAll(providers.map(providerToRecord));
}

function persistSelectedModel(selection: { providerId: string; modelId: string }) {
  saveSelectedModel(toStoredModelSelection(selection.providerId, selection.modelId));
}

function updateConversation(
  state: ChatState,
  conversationId: string,
  updater: (conversation: Conversation) => Conversation,
): Conversation[] {
  return state.conversations.map((conversation) =>
    conversation.id === conversationId
      ? updater({ ...conversation, updatedAt: new Date() })
      : conversation,
  );
}

/**
 * Returns a copy of a set without one value.
 *
 * Store slices replace sets instead of mutating them, so removing a value in
 * place would leave the previous state object aliasing the changed set.
 *
 * @param values - Set to copy.
 * @param value - Value to remove; a missing value is a no-op.
 * @returns A new set without `value`.
 */
function withoutValue<T>(values: Set<T>, value: T): Set<T> {
  const next = new Set(values);
  next.delete(value);
  return next;
}

/**
 * Projects a conversation onto the shape the sidebar rows carry.
 *
 * Sidebar rows hold metadata only: no messages, no compaction summary, and no
 * cutoff id. Every conversation-creating path goes through this mapping so the
 * field list cannot drift between them; the field references (including `tags`)
 * are shared like they are in every other conversation action, and nothing
 * mutates them in place. The sidebar also uses it to turn a rendered row back
 * into the summary the selection action takes.
 *
 * @param conversation - Full conversation to project.
 * @returns The summary used for the `today`, `yesterday`, and month groups.
 */
export function toConversationSummary(conversation: Conversation): ConversationSummary {
  return {
    id: conversation.id,
    title: conversation.title,
    pinned: conversation.pinned,
    tags: conversation.tags,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  };
}

const initialProviders = loadProviderState();
const initialDisabledModels = loadDisabledModels();

export const useChatStore = create<ChatState>((set, get) => ({
  ...createChatTransientSlice(set, get),

  conversations: loadConversations(),
  selectedConversationId: null,
  selectedModel: loadModelSelection(initialProviders, initialDisabledModels),
  providers: initialProviders,
  thinkingLevel: "off",
  isHistoryLoaded: false,
  isHistoryLoading: false,
  historyError: null,
  messagesLoading: new Set(),
  loadedConversationIds: new Set(),
  today: [],
  yesterday: [],
  previous7Days: [],
  monthGroups: [],
  monthConversations: {},
  monthConversationLimits: {},
  monthsLoading: new Set(),
  providerSyncEnabled: providerStorage.isProviderSyncEnabled(),
  providerSyncKey: null,
  providerSyncKeyLoaded: false,
  providerSyncStatus: "never-synced",
  providerSyncError: null,
  providerSyncSummary: null,
  providerSyncPending: false,
  disabledModels: initialDisabledModels,

  selectConversation: (id) => {
    set({ selectedConversationId: id });
    if (id && !get().loadedConversationIds.has(id)) {
      void get().loadMessagesForConversation(id);
    }
  },

  selectConversationFromSummary: (summary) => {
    const isStored = get().conversations.some((conversation) => conversation.id === summary.id);

    // Seed first: `loadMessagesForConversation` only updates a row that exists.
    // A row that is already stored is left untouched, so a normal click keeps
    // state identity instead of notifying every subscriber for a no-op write.
    if (!isStored) {
      set((state) => ({
        conversations: [
          ...state.conversations,
          // Appended at the tail, not at the head like a new conversation: this
          // is old history, and no consumer reads `conversations` order - the
          // sidebar and the pinned list sort by `updatedAt`.
          //
          // Only the summary fields are spread in, exactly like the rows built
          // by `loadHistory`. Adding `summary`/`summarizedUpToId` here would make
          // `saveConversation` take its summary-aware INSERT branch and null the
          // persisted compaction summary on a pin, rename, or tag change before
          // the load installs the real values.
          { ...summary, messages: [] },
        ],
      }));
    }

    // Selection and the lazy message load stay owned by `selectConversation`.
    get().selectConversation(summary.id);
  },

  createConversation: (selectAfterCreate = false) => {
    const id = createConversationId();
    const now = new Date();
    const newConversation: Conversation = {
      id,
      title: DEFAULT_CONVERSATION_TITLE,
      messages: [],
      pinned: false,
      tags: [],
      summary: null,
      summarizedUpToId: null,
      createdAt: now,
      updatedAt: now,
    };

    const newSummary = toConversationSummary(newConversation);

    set((state) => ({
      conversations: [newConversation, ...state.conversations],
      selectedConversationId: selectAfterCreate ? id : state.selectedConversationId,
      loadedConversationIds: new Set([...state.loadedConversationIds, id]),
      today: [newSummary, ...state.today],
    }));

    return id;
  },

  forkConversation: (sourceId, upToMessageId) => {
    const state = get();

    // Messages load lazily, so an unloaded conversation would fork to nothing.
    // The caller (`useForkConversation`) loads them first and reports the
    // empty result to the user, so this stays a silent guard.
    if (!state.loadedConversationIds.has(sourceId)) {
      return null;
    }

    const source = state.conversations.find((conversation) => conversation.id === sourceId);

    if (!source) {
      return null;
    }

    const forked = buildForkedConversation(source, upToMessageId);

    if (!forked) {
      return null;
    }

    // The sidebar row carries no messages, summary, or cutoff id, exactly like
    // the rows produced by every other conversation-creating path.
    const forkedSummary = toConversationSummary(forked);

    set((current) => ({
      conversations: [forked, ...current.conversations],
      selectedConversationId: forked.id,
      loadedConversationIds: new Set([...current.loadedConversationIds, forked.id]),
      today: [forkedSummary, ...current.today],
    }));

    if (isTursoConfigured()) {
      // The fork carries summary keys, so this takes the summary-aware INSERT
      // branch and writes the conversation row plus every copied message row
      // in one batched call.
      void saveConversation(forked);
    }

    return forked.id;
  },

  renameConversation: (id, title) => {
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }

    set((state) => {
      const nextConversations = updateConversation(state, id, (conversation) => ({
        ...conversation,
        title: trimmed,
      }));

      if (isTursoConfigured()) {
        const updated = nextConversations.find((c) => c.id === id);
        if (updated) {
          void saveConversation(updated);
        }
      }

      return { conversations: nextConversations };
    });
  },

  deleteConversation: (id) => {
    set((state) => {
      const nextConversations = state.conversations.filter(
        (conversation) => conversation.id !== id,
      );
      let nextSelectedId = state.selectedConversationId;

      if (state.selectedConversationId === id && nextConversations.length > 0) {
        const mostRecent = nextConversations.reduce((latest, current) =>
          current.updatedAt.getTime() > latest.updatedAt.getTime() ? current : latest,
        );
        nextSelectedId = mostRecent.id;
      } else if (state.selectedConversationId === id) {
        nextSelectedId = null;
      }

      if (isTursoConfigured()) {
        void deleteConversationRemote(id);
      }

      return {
        conversations: nextConversations,
        selectedConversationId: nextSelectedId,
        loadedConversationIds: withoutValue(state.loadedConversationIds, id),
        messagesLoading: withoutValue(state.messagesLoading, id),
      };
    });

    // A deleted conversation must not keep an activity entry, so no orphaned
    // spinner can ever resurface for a recycled conversation id.
    get().setConversationActivity(id, null);
    // A compaction that was still running for this conversation is orphaned too.
    get().setConversationCompacting(id, false);
    // Tool counts belong to the conversation, so they go with it. Read from the
    // entries themselves, so this does not depend on loaded messages.
    get().clearConversationToolActivity(id);
    // Queued-but-unsent messages go with the conversation too, so a late drain
    // cannot recreate the queue of a conversation that no longer exists.
    get().clearConversationQueue(id);
    // The latest-turn usage record describes a message of this conversation, so
    // it goes with it. Session totals are intentionally kept: spend that already
    // happened is not refunded by deleting the conversation.
    get().clearConversationTurnUsage(id);
    // A pending subagent approval names this conversation, so it cannot outlive
    // it: the dialog closes and the awaiting tool call gets a cancelled result.
    cancelConversationApprovals(id);
  },

  setConversationTitle: (id, title) => {
    const trimmed = title.trim();
    set((state) => ({
      conversations: updateConversation(state, id, (conversation) => ({
        ...conversation,
        title: trimmed || conversation.title,
      })),
    }));
  },

  setConversationSummary: (id, summary, summarizedUpToId) => {
    set((state) => ({
      conversations: updateConversation(state, id, (conversation) => ({
        ...conversation,
        summary,
        summarizedUpToId,
      })),
    }));
  },

  setConversationTags: (id, tags) => {
    set((state) => {
      const nextConversations = updateConversation(state, id, (conversation) => ({
        ...conversation,
        tags,
      }));

      if (isTursoConfigured()) {
        const updated = nextConversations.find((c) => c.id === id);
        if (updated) {
          void saveConversation(updated);
        }
      }

      return { conversations: nextConversations };
    });
  },

  togglePin: (id) => {
    set((state) => {
      const nextConversations = updateConversation(state, id, (conversation) => ({
        ...conversation,
        pinned: !conversation.pinned,
      }));

      if (isTursoConfigured()) {
        const updated = nextConversations.find((c) => c.id === id);
        if (updated) {
          void saveConversation(updated);
        }
      }

      return { conversations: nextConversations };
    });
  },

  setSelectedModel: (providerId, modelId) => {
    set({ selectedModel: { providerId, modelId } });
    persistSelectedModel({ providerId, modelId });
  },

  setConversations: (conversations) => set({ conversations }),
  setThinkingLevel: (level) => set({ thinkingLevel: level }),

  addMessage: (conversationId, message) => {
    set((state) => {
      if (isTursoConfigured()) {
        void saveMessage(conversationId, message);
      }

      return {
        conversations: updateConversation(state, conversationId, (conversation) => ({
          ...conversation,
          messages: [...conversation.messages, message],
        })),
      };
    });
  },

  addMessageAttachment: (conversationId, messageId, attachment) => {
    set((state) => ({
      conversations: updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === messageId
            ? { ...message, attachments: [...(message.attachments ?? []), attachment] }
            : message,
        ),
      })),
    }));
  },

  clearMessageAttachments: (conversationId, messageId) => {
    set((state) => ({
      conversations: updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === messageId ? { ...message, attachments: undefined } : message,
        ),
      })),
    }));
  },

  appendMessageContent: (conversationId, messageId, delta) => {
    set((state) => ({
      conversations: updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === messageId ? { ...message, content: message.content + delta } : message,
        ),
      })),
    }));
  },

  appendMessageReasoning: (conversationId, messageId, delta) => {
    set((state) => ({
      conversations: updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) => {
          if (message.id !== messageId) {
            return message;
          }

          const currentReasoning = message.reasoning?.content ?? "";
          return {
            ...message,
            reasoning: { content: currentReasoning + delta },
          };
        }),
      })),
    }));
  },

  // Replaces streamed output for a message. Used to clear partial text and
  // reasoning before a retry attempt, and to put back the longest partial when
  // every attempt was interrupted.
  setMessageOutput: (conversationId, messageId, output) => {
    set((state) => ({
      conversations: updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === messageId
            ? { ...message, content: output.content, reasoning: output.reasoning }
            : message,
        ),
      })),
    }));
  },

  setMessageStatus: (conversationId, messageId, status) => {
    set((state) => ({
      conversations: updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === messageId ? { ...message, status } : message,
        ),
      })),
    }));
  },

  setMessageError: (conversationId, messageId, error) => {
    set((state) => ({
      conversations: updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) =>
          message.id === messageId ? { ...message, status: "error" as const, error } : message,
        ),
      })),
    }));
  },

  deleteMessage: (conversationId, messageId) => {
    set((state) => {
      if (isTursoConfigured()) {
        void deleteMessageRemote(messageId);
      }

      return {
        conversations: updateConversation(state, conversationId, (conversation) => ({
          ...conversation,
          messages: conversation.messages.filter((message) => message.id !== messageId),
        })),
      };
    });

    // The message no longer exists, so its tool counts must not survive it.
    get().clearMessageToolActivity(messageId);
  },

  persistConversation: (conversationId) => {
    if (!isTursoConfigured()) return;
    const state = get();
    if (!state.loadedConversationIds.has(conversationId)) {
      // Conversation messages not loaded yet - skipping persist to avoid data loss.
      return;
    }
    const conversation = state.conversations.find((c) => c.id === conversationId);
    if (conversation) {
      void saveConversation(conversation);
    }
  },

  loadHistory: async () => {
    set({ isHistoryLoading: true, historyError: null });

    try {
      if (!isTursoConfigured()) {
        set({ isHistoryLoaded: true, isHistoryLoading: false });
        return;
      }

      await runMigrations();
      const summaries = await loadConversationSummaries();

      // Each conversation gets an empty messages array - messages load lazily on select.
      const conversations: Conversation[] = [
        ...summaries.pinned.map((s) => ({ ...s, messages: [] })),
        ...summaries.today.map((s) => ({ ...s, messages: [] })),
        ...summaries.yesterday.map((s) => ({ ...s, messages: [] })),
        ...summaries.previous7Days.map((s) => ({ ...s, messages: [] })),
      ];

      set({
        conversations,
        today: summaries.today,
        yesterday: summaries.yesterday,
        previous7Days: summaries.previous7Days,
        monthGroups: summaries.monthGroups,
        isHistoryLoaded: true,
        isHistoryLoading: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to load history";
      set({ historyError: message, isHistoryLoaded: true, isHistoryLoading: false });
    }
  },

  loadMessagesForConversation: async (conversationId) => {
    const state = get();

    // Already loaded or already loading.
    if (
      state.loadedConversationIds.has(conversationId) ||
      state.messagesLoading.has(conversationId)
    ) {
      return;
    }

    set({ messagesLoading: new Set([...state.messagesLoading, conversationId]) });

    try {
      const [messages, metadata] = await Promise.all([
        loadMessagesRemote(conversationId),
        loadConversationMetadata(conversationId),
      ]);

      set((currentState) => {
        const existing = currentState.conversations.find((c) => c.id === conversationId);
        const messagesLoading = withoutValue(currentState.messagesLoading, conversationId);

        // An absent conversation was deleted while this load was in flight, or
        // dropped by a history reload, so it is not re-created: an inserted row
        // would be an orphan titled "Unknown" that no sidebar group owns, and
        // it would keep the deleted conversation alive for a fork. The load only
        // gives up its loading flag, its loaded marker, and a selection that
        // names this conversation - a phantom selection would render an empty
        // chat and throw the fetched messages away. Dropping the marker lets a
        // later selection retry from real metadata instead of showing an empty
        // chat.
        if (!existing) {
          return {
            selectedConversationId:
              currentState.selectedConversationId === conversationId
                ? null
                : currentState.selectedConversationId,
            loadedConversationIds: withoutValue(currentState.loadedConversationIds, conversationId),
            messagesLoading,
          };
        }

        const summaryFields = metadata ?? { summary: null, summarizedUpToId: null };

        return {
          conversations: currentState.conversations.map((c) =>
            c.id === conversationId ? { ...c, messages, ...summaryFields } : c,
          ),
          loadedConversationIds: new Set([...currentState.loadedConversationIds, conversationId]),
          messagesLoading,
        };
      });
    } catch {
      // Remove from loading set on error.
      set((currentState) => ({
        messagesLoading: withoutValue(currentState.messagesLoading, conversationId),
      }));
    }
  },

  loadMonthConversations: async (month, limit = 50) => {
    const state = get();

    // Already loaded with at least the default limit, or already loading.
    if (state.monthsLoading.has(month)) return;
    if (state.monthConversations[month] && limit <= 50) return;

    set({ monthsLoading: new Set([...get().monthsLoading, month]) });

    try {
      const summaries = await loadConversationsForMonth(month, limit);

      // Convert summaries to full Conversation objects (with empty messages).
      const conversations: Conversation[] = summaries.map((s) => ({ ...s, messages: [] }));

      set((currentState) => {
        // Deduplicate by id: a row already seeded by a selection keeps its place
        // with its real metadata instead of being replaced by a second copy.
        const existingIds = new Set(currentState.conversations.map((c) => c.id));
        const newConversations = conversations.filter((c) => !existingIds.has(c.id));

        return {
          conversations: [...currentState.conversations, ...newConversations],
          monthConversations: {
            ...currentState.monthConversations,
            [month]: summaries,
          },
          monthConversationLimits: {
            ...currentState.monthConversationLimits,
            [month]: { limit, hasMore: summaries.length === limit },
          },
        };
      });
    } catch {
      // Silently fail - month group stays collapsed.
    } finally {
      set((currentState) => ({
        monthsLoading: withoutValue(currentState.monthsLoading, month),
      }));
    }
  },

  loadMoreMonthConversations: async (month) => {
    const state = get();
    const current = state.monthConversationLimits[month];
    if (!current || state.monthsLoading.has(month)) return;

    set({ monthsLoading: new Set([...get().monthsLoading, month]) });

    const newLimit = current.limit * 2;

    try {
      const summaries = await loadConversationsForMonth(month, newLimit);
      const conversations: Conversation[] = summaries.map((s) => ({ ...s, messages: [] }));

      set((currentState) => {
        // Remove old unpinned month entries from conversations, keeping pinned ones.
        const oldIds = new Set((currentState.monthConversations[month] ?? []).map((c) => c.id));
        const filteredConversations = currentState.conversations.filter(
          (c) => !(oldIds.has(c.id) && !c.pinned),
        );
        // The rows that leave the list lose their waiting messages in the same
        // update, the way `deleteConversation` clears them, so a queue (with its
        // attachments) cannot outlive the conversation it was written for. The
        // final id set includes the freshly fetched page, because a row this
        // growth re-adds still exists and keeps its queue.
        const keptIds = new Set([
          ...filteredConversations.map((c) => c.id),
          ...conversations.map((c) => c.id),
        ]);
        const droppedIds = currentState.conversations
          .filter((c) => !keptIds.has(c.id))
          .map((c) => c.id);

        return {
          conversations: [...filteredConversations, ...conversations],
          conversationQueues: withoutConversationQueues(
            currentState.conversationQueues,
            droppedIds,
          ),
          monthConversations: {
            ...currentState.monthConversations,
            [month]: summaries,
          },
          monthConversationLimits: {
            ...currentState.monthConversationLimits,
            [month]: { limit: newLimit, hasMore: summaries.length === newLimit },
          },
        };
      });
    } catch {
      // Silently fail.
    } finally {
      set((currentState) => ({
        monthsLoading: withoutValue(currentState.monthsLoading, month),
      }));
    }
  },

  regenerate: (conversationId) => {
    // Ids dropped by this action, collected by the update itself so the same
    // guard decides. Cleared after `set`, because a nested store write inside
    // the updater would be overwritten by the outer merge.
    const droppedMessageIds: string[] = [];

    set((state) => {
      if (!state.loadedConversationIds.has(conversationId)) {
        // Messages not loaded yet - nothing to regenerate.
        return {};
      }

      const conversation = state.conversations.find((c) => c.id === conversationId);
      if (!conversation || conversation.messages.length === 0) {
        return {};
      }

      const lastMessage = conversation.messages[conversation.messages.length - 1];
      if (lastMessage?.role === "assistant") {
        droppedMessageIds.push(lastMessage.id);
      }

      const invalidateSummary =
        lastMessage?.role === "assistant" &&
        isSummaryInvalidatedBy(
          conversation.messages,
          lastMessage.id,
          conversation.summarizedUpToId,
        );

      const nextConversations = updateConversation(state, conversationId, (conversation) => ({
        ...conversation,
        messages: regenerateMessages(conversation.messages),
        ...(invalidateSummary ? { summary: null, summarizedUpToId: null } : {}),
      }));

      // Fire-and-forget, same as the other saveConversation calls in this
      // file. If auto-compact runs right after this and persists a fresh
      // summary, that write is expected to land later (it waits on an LLM
      // call) and win; a slow Turso write racing ahead of it is unguarded,
      // consistent with addMessage/togglePin/setConversationTags elsewhere.
      if (invalidateSummary && isTursoConfigured()) {
        const updated = nextConversations.find((c) => c.id === conversationId);
        if (updated) {
          void saveConversation(updated);
        }
      }

      return { conversations: nextConversations };
    });

    // The dropped answer no longer exists, so its tool counts must not survive.
    for (const droppedMessageId of droppedMessageIds) {
      get().clearMessageToolActivity(droppedMessageId);
    }
  },

  editMessage: (conversationId, messageId, content) => {
    // Ids dropped by the edit, collected by the update itself so the same guard
    // decides. Cleared after `set`, because a nested store write inside the
    // updater would be overwritten by the outer merge.
    const droppedMessageIds: string[] = [];

    set((state) => {
      const conversation = state.conversations.find((c) => c.id === conversationId);
      if (!conversation || !state.loadedConversationIds.has(conversationId)) {
        // Messages not loaded yet - cannot edit.
        return {};
      }

      const editedMessages = applyMessageEdit(conversation.messages, messageId, content);
      // Editing truncates every message after the edited one, and their tool
      // counts must go with them.
      for (const droppedMessage of conversation.messages.slice(editedMessages.length)) {
        droppedMessageIds.push(droppedMessage.id);
      }

      const editApplied = editedMessages !== conversation.messages;
      const invalidateSummary =
        editApplied &&
        isSummaryInvalidatedBy(conversation.messages, messageId, conversation.summarizedUpToId);

      if (isTursoConfigured()) {
        void (async () => {
          await truncateMessages(conversationId, messageId);
          const currentState = get();
          const conversation = currentState.conversations.find((c) => c.id === conversationId);
          if (conversation) {
            await saveConversation(conversation);
          }
        })();
      }

      return {
        conversations: updateConversation(state, conversationId, (conversation) => ({
          ...conversation,
          messages: editedMessages,
          ...(invalidateSummary ? { summary: null, summarizedUpToId: null } : {}),
        })),
      };
    });

    for (const droppedMessageId of droppedMessageIds) {
      get().clearMessageToolActivity(droppedMessageId);
    }
  },

  addProvider: (input) => {
    const state = get();
    const newProvider: ProviderInfo = {
      id: createProviderId(input.label),
      name: createProviderName(input.label),
      label: input.label,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      isDefault: state.providers.length === 0,
      connectionMode: input.connectionMode,
      models: parseManualModels(input.models),
      isLoadingModels: false,
      modelsError: null,
      syncEnabled: state.providerSyncEnabled,
    };

    const nextProviders = [...state.providers, newProvider];
    set({ providers: nextProviders });
    persistProviders(nextProviders);
    void get().syncProviders();
  },

  updateProvider: (id, input) => {
    const state = get();
    const nextProviders = state.providers.map((provider) =>
      provider.id === id
        ? {
            ...provider,
            label: input.label,
            name: createProviderName(input.label),
            baseUrl: input.baseUrl,
            apiKey: input.apiKey,
            connectionMode: input.connectionMode,
            models: parseManualModels(input.models),
            modelsError: null,
          }
        : provider,
    );

    set({ providers: nextProviders });
    persistProviders(nextProviders);
    void get().syncProviders();
  },

  deleteProvider: (id) => {
    const state = get();
    const remaining = state.providers.filter((provider) => provider.id !== id);
    const needsNewDefault =
      remaining.length > 0 && !remaining.some((provider) => provider.isDefault);

    const nextProviders = needsNewDefault
      ? remaining.map((provider, index) =>
          index === 0 ? { ...provider, isDefault: true } : provider,
        )
      : remaining;

    // Clear default model if it belonged to the deleted provider.
    let nextSelectedModel = state.selectedModel;
    if (state.selectedModel.providerId === id) {
      const defaultProvider = nextProviders.find((p) => p.isDefault) ?? nextProviders[0];
      if (defaultProvider) {
        const firstEnabled =
          defaultProvider.models.find(
            (m) => !state.disabledModels.has(`${defaultProvider.id}:${m.id}`),
          ) ?? defaultProvider.models[0];
        if (firstEnabled) {
          nextSelectedModel = { providerId: defaultProvider.id, modelId: firstEnabled.id };
          persistSelectedModel(nextSelectedModel);
        } else {
          nextSelectedModel = { providerId: defaultProvider.id, modelId: "" };
          persistSelectedModel(nextSelectedModel);
        }
      } else {
        nextSelectedModel = { providerId: "", modelId: "" };
        persistSelectedModel(nextSelectedModel);
      }
    }

    set({ providers: nextProviders, selectedModel: nextSelectedModel });
    persistProviders(nextProviders);
    providerStorage.addDeletedId(id);

    void (async () => {
      try {
        await providerSync.deleteRemoteProvider(id);
      } catch {
        // Best-effort: local deletion already applied; a future sync can retry.
      }
      await get().syncProviders();
    })();
  },

  setDefaultProvider: (id) => {
    const state = get();
    const nextProviders = state.providers.map((provider) => ({
      ...provider,
      isDefault: provider.id === id,
    }));

    set({ providers: nextProviders });
    persistProviders(nextProviders);
    void get().syncProviders();
  },

  setProviderSyncEnabledFlag: (providerId, enabled) => {
    const state = get();
    const nextProviders = state.providers.map((provider) =>
      provider.id === providerId ? { ...provider, syncEnabled: enabled } : provider,
    );

    set({ providers: nextProviders });
    persistProviders(nextProviders);

    void (async () => {
      if (!enabled) {
        try {
          await providerSync.deleteRemoteProvider(providerId);
        } catch {
          // Best-effort: local flag already updated; a future sync can retry.
        }
      }
      await get().syncProviders();
    })();
  },

  refreshProviderModels: async (providerId) => {
    const state = get();
    const provider = state.providers.find((item) => item.id === providerId);
    if (!provider) {
      return;
    }

    set({
      providers: state.providers.map((item) =>
        item.id === providerId ? { ...item, isLoadingModels: true, modelsError: null } : item,
      ),
    });

    try {
      const result = await fetchProviderModels({
        id: provider.id,
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        connectionMode: provider.connectionMode,
      });

      const nextState = get();
      const nextProviders = nextState.providers.map((item) =>
        item.id === providerId
          ? {
              ...item,
              models: result.models,
              connectionMode: result.usedProxy ? "proxy" : item.connectionMode,
              isLoadingModels: false,
              modelsError: null,
            }
          : item,
      );

      const selectedModel = nextState.selectedModel;
      if (
        selectedModel.providerId === providerId &&
        result.models.length > 0 &&
        !result.models.some((model) => model.id === selectedModel.modelId)
      ) {
        const fallbackModelId = result.models[0]?.id ?? selectedModel.modelId;
        set({
          providers: nextProviders,
          selectedModel: { providerId, modelId: fallbackModelId },
        });
        persistProviders(nextProviders);
        persistSelectedModel({ providerId, modelId: fallbackModelId });
      } else {
        set({ providers: nextProviders });
        persistProviders(nextProviders);
      }
    } catch (error) {
      const nextState = get();
      const message = error instanceof Error ? error.message : "Failed to fetch models";
      const currentProvider = nextState.providers.find((item) => item.id === providerId);
      const fallbackModels = currentProvider?.models ?? [];

      const nextProviders = nextState.providers.map((item) =>
        item.id === providerId
          ? {
              ...item,
              isLoadingModels: false,
              modelsError: fallbackModels.length === 0 ? message : null,
            }
          : item,
      );

      set({ providers: nextProviders });
      persistProviders(nextProviders);
    }
  },

  toggleModelEnabled: (providerId, modelId, enabled) => {
    const state = get();
    const key = `${providerId}:${modelId}`;
    const next = new Set(state.disabledModels);

    if (enabled) {
      next.delete(key);
    } else {
      next.add(key);
    }

    set({ disabledModels: next });
    saveDisabledModels(next);

    // If the toggled model was the selected model, fall back to first enabled.
    if (
      !enabled &&
      state.selectedModel.providerId === providerId &&
      state.selectedModel.modelId === modelId
    ) {
      const provider = state.providers.find((p) => p.id === providerId);
      if (provider) {
        const firstEnabled = provider.models.find((m) => !next.has(`${providerId}:${m.id}`));
        if (firstEnabled) {
          set({ selectedModel: { providerId, modelId: firstEnabled.id } });
          persistSelectedModel({ providerId, modelId: firstEnabled.id });
        } else {
          // No enabled models left in this provider. Fall back to another provider.
          const fallback = getFallbackModel(state.providers, next);
          set({ selectedModel: fallback });
          persistSelectedModel(fallback);
        }
      }
    }
  },

  setProviderModelsEnabled: (providerId, enabled) => {
    const state = get();
    const provider = state.providers.find((p) => p.id === providerId);
    if (!provider || provider.models.length === 0) return;

    const next = new Set(state.disabledModels);
    for (const model of provider.models) {
      const key = `${providerId}:${model.id}`;
      if (enabled) {
        next.delete(key);
      } else {
        next.add(key);
      }
    }

    set({ disabledModels: next });
    saveDisabledModels(next);
  },

  setModelsEnabled: (modelKeys, enabled) => {
    if (modelKeys.length === 0) return;

    const state = get();
    const next = new Set(state.disabledModels);
    for (const key of modelKeys) {
      if (enabled) {
        next.delete(key);
      } else {
        next.add(key);
      }
    }

    set({ disabledModels: next });
    saveDisabledModels(next);
  },

  setAllModelsEnabled: (enabled) => {
    const state = get();
    const allModelKeys: string[] = [];
    for (const provider of state.providers) {
      for (const model of provider.models) {
        allModelKeys.push(`${provider.id}:${model.id}`);
      }
    }

    if (allModelKeys.length === 0) return;

    const next = new Set(state.disabledModels);
    for (const key of allModelKeys) {
      if (enabled) {
        next.delete(key);
      } else {
        next.add(key);
      }
    }

    set({ disabledModels: next });
    saveDisabledModels(next);
  },

  isModelEnabled: (providerId, modelId) => {
    return !get().disabledModels.has(`${providerId}:${modelId}`);
  },

  getEnabledModels: (providerId) => {
    const state = get();
    const provider = state.providers.find((p) => p.id === providerId);
    if (!provider) {
      return [];
    }

    return provider.models.filter((m) => !state.disabledModels.has(`${providerId}:${m.id}`));
  },

  loadProviderSyncKey: async () => {
    if (!providerStorage.isProviderSyncEnabled()) {
      set({ providerSyncKeyLoaded: true });
      return;
    }

    const key = await loadStoredProviderSyncKey();
    if (key) {
      set({ providerSyncKey: key, providerSyncKeyLoaded: true });
      // Automatically sync on load to update status.
      // No onSummary callback - if data is unchanged this is a no-op status update.
      // If data differs, changes are applied without confirmation since sync was already
      // enabled by the user on a previous session.
      void get().syncProviders();
    } else {
      set({ providerSyncKeyLoaded: true });
    }
  },

  enableProviderSync: async (options) => {
    let key: CryptoKey;
    let recoveryKey: string | undefined;

    try {
      if (options.recoveryKey) {
        recoveryKey = options.recoveryKey;
        key = await providerEncryption.importKeyFromBase64(options.recoveryKey);
      } else if (options.passphrase) {
        key = await providerEncryption.deriveKeyFromPassphrase(options.passphrase);
        // Export the derived key so we can store and reload it.
        const exported = await crypto.subtle.exportKey("raw", key);
        recoveryKey = providerEncryption.base64Encode(new Uint8Array(exported));
      } else {
        throw new Error("Provide a passphrase or recovery key to enable sync.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid encryption key";
      set({ providerSyncError: message, providerSyncStatus: "error" });
      throw error;
    }

    if (recoveryKey && isBrowser()) {
      try {
        window.localStorage.setItem(PROVIDER_SYNC_KEY_STORAGE_KEY, recoveryKey);
      } catch {
        // Ignore storage errors.
      }
    }

    providerStorage.setProviderSyncEnabled(true);
    set({
      providerSyncEnabled: true,
      providerSyncKey: key,
      providerSyncKeyLoaded: true,
      providerSyncError: null,
    });
    return recoveryKey;
  },

  disableProviderSync: () => {
    providerStorage.setProviderSyncEnabled(false);
    clearStoredProviderSyncKey();
    set({
      providerSyncEnabled: false,
      providerSyncKey: null,
      providerSyncKeyLoaded: true,
      providerSyncStatus: "never-synced",
      providerSyncError: null,
    });
  },

  syncProviders: async (onSummary) => {
    const state = get();

    if (!state.providerSyncEnabled || !state.providerSyncKey) {
      return { summary: { imports: [], overwrites: [], pushes: [] }, applied: false };
    }

    if (!isTursoConfigured()) {
      set({ providerSyncStatus: "error", providerSyncError: "Turso is not configured." });
      return { summary: { imports: [], overwrites: [], pushes: [] }, applied: false };
    }

    set({ providerSyncPending: true, providerSyncStatus: "pending", providerSyncError: null });

    try {
      await runMigrations();
      const result = await providerSync.mergeAndApply(state.providerSyncKey, onSummary);

      if (result.applied) {
        set({
          providers: loadProviderState(),
          providerSyncStatus: "synced",
          providerSyncError: null,
        });
      } else {
        set({
          providerSyncStatus: state.providerSyncStatus === "synced" ? "synced" : "never-synced",
        });
      }

      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Provider sync failed";
      set({ providerSyncStatus: "error", providerSyncError: message });
      return { summary: { imports: [], overwrites: [], pushes: [] }, applied: false };
    } finally {
      set({ providerSyncPending: false });
    }
  },
}));

export function selectSelectedConversation(state: ChatState): Conversation | null {
  if (!state.selectedConversationId) {
    return null;
  }

  return (
    state.conversations.find((conversation) => conversation.id === state.selectedConversationId) ??
    null
  );
}
