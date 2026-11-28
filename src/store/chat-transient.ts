import { addTurnUsage, EMPTY_SESSION_USAGE } from "#lib/usage";
import type { TurnTokenUsage } from "#lib/usage.types";
import type {
  ChatTransientGet,
  ChatTransientSet,
  ChatTransientSlice,
  ConversationActivity,
  MessageToolActivity,
  QueuedMessage,
  ToolCallActivity,
  ToolCallStatus,
} from "./chat-transient.types";

/**
 * Upper bound of one conversation's send queue.
 *
 * The cap bounds a single conversation, not the session, so every conversation
 * can hold its own waiting messages. Items are counted, not bytes: the worst
 * case is this many items whose attachments already obey the composer's 10 MB
 * per-file limit, which is the same order as the same number of real messages
 * kept in the store.
 */
export const MAX_QUEUED_MESSAGES = 20;

/**
 * Shared empty queue returned when a conversation has nothing waiting.
 *
 * It must be one stable reference: a fresh `[]` per selector call would make a
 * Zustand v5 selector snapshot change on every read and loop the subscriber.
 */
const EMPTY_QUEUE: QueuedMessage[] = [];

/**
 * Creates the id of one queued message.
 *
 * The id only needs to be unique within the session: queued items are memory
 * only, so two ids generated in different runs can never meet.
 *
 * @returns A locally unique queued-message id.
 */
export function createQueuedMessageId(): string {
  return `queued-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Reads a conversation's queue with a stable empty fallback.
 *
 * Returning the shared {@link EMPTY_QUEUE} constant for a missing conversation
 * or id keeps the selector snapshot reference stable across reads, which is what
 * lets a component subscribe to its own queue without looping.
 *
 * @param state - State carrying the transient queue map.
 * @param conversationId - Conversation whose queue is needed.
 * @returns That conversation's queue, or the shared empty queue.
 */
export function selectConversationQueue(
  state: Pick<ChatTransientSlice, "conversationQueues">,
  conversationId: string | null | undefined,
): QueuedMessage[] {
  if (!conversationId) {
    return EMPTY_QUEUE;
  }

  return state.conversationQueues[conversationId] ?? EMPTY_QUEUE;
}

/**
 * Removes the queues of conversations that left the conversation list.
 *
 * It mirrors `clearConversationQueue` for several ids at once, so a caller that
 * drops conversations can delete their queue keys in the same state update
 * instead of leaving orphaned items (and their attachments) behind. The map
 * itself keeps its identity when no queue key matched, so subscribers that only
 * watch other conversations are not notified.
 *
 * @param queues - Current per-conversation queue map.
 * @param conversationIds - Ids whose queues should be deleted.
 * @returns The pruned map, or the same reference when nothing was removed.
 */
export function withoutConversationQueues(
  queues: Record<string, QueuedMessage[]>,
  conversationIds: Iterable<string>,
): Record<string, QueuedMessage[]> {
  const ids = [...conversationIds].filter((id) => id in queues);

  if (ids.length === 0) {
    return queues;
  }

  const nextQueues: Record<string, QueuedMessage[]> = { ...queues };

  for (const id of ids) {
    delete nextQueues[id];
  }

  return nextQueues;
}

/**
 * Logs, in development only, a tool settlement that arrived without a known
 * call. It makes provider-executed tool parts (which never emit `tool-call`)
 * visible instead of silently dropping them.
 *
 * @param messageId - Assistant message whose activity was updated.
 * @param toolCallId - Call id that could not be matched.
 */
function logUnknownToolCall(messageId: string, toolCallId: string): void {
  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.log(
      `[personal-agent] tool settle without a started call: message=${messageId} toolCallId=${toolCallId}`,
    );
  }
}

/**
 * Removes one key from the tool activity map while preserving the identity of
 * both the shared state and the returned partial when nothing changes.
 *
 * @param activity - Current tool activity map.
 * @param messageId - Key to remove.
 * @returns New map, or `null` when the key was already absent.
 */
function withoutMessageActivity(
  activity: Record<string, MessageToolActivity>,
  messageId: string,
): Record<string, MessageToolActivity> | null {
  if (!(messageId in activity)) {
    return null;
  }

  const nextActivity: Record<string, MessageToolActivity> = { ...activity };
  delete nextActivity[messageId];

  return nextActivity;
}

/**
 * Applies a status to the matching call inside a call list, leaving every other
 * call reference untouched so memoized rows do not re-render needlessly.
 *
 * @param calls - Current call list of one assistant turn.
 * @param toolCallId - Call id to settle.
 * @param status - Status to apply.
 * @returns The new call list, or `null` when no call needed a change (unknown
 *   id, or a call already in that status, so a duplicated part writes nothing).
 */
function withSettledCall(
  calls: ToolCallActivity[],
  toolCallId: string,
  status: ToolCallStatus,
): ToolCallActivity[] | null {
  let changed = false;

  const nextCalls = calls.map((call) => {
    if (call.toolCallId !== toolCallId || call.status === status) {
      return call;
    }

    changed = true;

    return { ...call, status };
  });

  return changed ? nextCalls : null;
}

/**
 * Drops the tool activity entry of one assistant message.
 *
 * Shared by the retry reset and the message-removal clear so both paths behave
 * identically; deleting a missing key keeps state identity.
 *
 * @param set - Store setter used to apply the update.
 * @param messageId - Assistant message whose activity should be discarded.
 */
function clearMessageActivity(set: ChatTransientSet, messageId: string): void {
  set((state) => {
    const nextActivity = withoutMessageActivity(state.messageToolActivity, messageId);

    return nextActivity ? { messageToolActivity: nextActivity } : state;
  });
}

/**
 * Creates the in-memory transient slice holding per-conversation turn activity,
 * manual compaction windows, per-assistant-message tool activity, the
 * per-conversation send queue, and the token usage of the latest turn plus the
 * app-session totals.
 *
 * The slice holds no persistence: the queue and the usage numbers are memory
 * only and are never written to Turso or localStorage. It has five writers:
 * conversation activity is updated by the turn lifecycle in
 * `hooks/chat-stream-lifecycle.ts`, the compaction window by `compactNow` in
 * `hooks/use-chat.ts`, tool activity from the stream loop in `hooks/use-chat.ts`,
 * the queue by the composer and the queue drain in
 * `hooks/chat-turn-runner.ts`, and usage by `hooks/chat-usage.ts` once per
 * finished turn. `store/chat.ts` additionally clears the conversation-scoped
 * entries as orphan guards when a message or conversation is removed or
 * replaced.
 *
 * @param set - Store setter used to apply slice updates.
 * @param get - Store reader used for decisions that must stay outside the updater.
 * @returns The initial slice state plus its activity, compaction, tool-activity,
 *   queue, and usage actions.
 */
export function createChatTransientSlice(
  set: ChatTransientSet,
  get: ChatTransientGet,
): ChatTransientSlice {
  return {
    conversationActivity: {},
    messageToolActivity: {},
    compactingConversations: new Set(),
    conversationQueues: {},
    lastTurnUsage: {},
    sessionTokenUsage: { ...EMPTY_SESSION_USAGE },

    recordTurnUsage: (conversationId, usage) => {
      set((state) => {
        // Session totals are app-wide and unconditional: spend is kept even for
        // a conversation that was deleted while its turn was still running.
        const sessionTokenUsage = addTurnUsage(state.sessionTokenUsage, usage);
        const isConversationPresent = state.conversations.some(
          (conversation) => conversation.id === conversationId,
        );

        if (!isConversationPresent) {
          return { sessionTokenUsage };
        }

        return {
          sessionTokenUsage,
          // Only this conversation's key is replaced, so every other record
          // keeps its identity and its subscriber is not notified.
          lastTurnUsage: { ...state.lastTurnUsage, [conversationId]: usage },
        };
      });
    },

    resetSessionTokenUsage: () => {
      // A fresh copy of the shared zero constant is written so a later turn
      // never mutates the constant itself. The updater form is used because the
      // slice setter only accepts functional updates.
      set(() => ({ sessionTokenUsage: { ...EMPTY_SESSION_USAGE } }));
    },

    clearConversationTurnUsage: (conversationId) => {
      set((state) => {
        if (!(conversationId in state.lastTurnUsage)) {
          return state;
        }

        const nextUsage: Record<string, TurnTokenUsage> = { ...state.lastTurnUsage };
        delete nextUsage[conversationId];

        return { lastTurnUsage: nextUsage };
      });
    },

    setConversationActivity: (conversationId, activity) => {
      set((state) => {
        if (activity === null) {
          if (!(conversationId in state.conversationActivity)) {
            // Returning the same state keeps object identity, so the store
            // skips notifying subscribers for a clear that changes nothing.
            return state;
          }

          const nextActivity: Record<string, ConversationActivity> = {
            ...state.conversationActivity,
          };
          delete nextActivity[conversationId];

          return { conversationActivity: nextActivity };
        }

        return {
          conversationActivity: {
            ...state.conversationActivity,
            [conversationId]: activity,
          },
        };
      });
    },

    setConversationCompacting: (conversationId, compacting) => {
      set((state) => {
        if (state.compactingConversations.has(conversationId) === compacting) {
          // Same idiom as the activity clear above: a write that changes
          // nothing keeps state identity so no subscriber is notified.
          return state;
        }

        const nextCompacting = new Set(state.compactingConversations);

        if (compacting) {
          nextCompacting.add(conversationId);
        } else {
          nextCompacting.delete(conversationId);
        }

        return { compactingConversations: nextCompacting };
      });
    },

    startToolCall: (messageId, conversationId, toolCallId, toolName) => {
      set((state) => {
        const entry = state.messageToolActivity[messageId];
        const calls = entry?.calls ?? [];
        const existing = calls.find((call) => call.toolCallId === toolCallId);

        if (existing?.toolName === toolName) {
          // A duplicated `tool-call` part must not add a second count, and a
          // known call (running or already settled) needs no write at all.
          return state;
        }

        const nextCalls: ToolCallActivity[] = existing
          ? calls.map((call) => (call.toolCallId === toolCallId ? { ...call, toolName } : call))
          : [...calls, { toolCallId, toolName, status: "running" }];

        // The entry has exactly a conversation id and a call list, so replacing
        // it wholesale keeps untouched entries shared and this one complete.
        return {
          messageToolActivity: {
            ...state.messageToolActivity,
            [messageId]: { conversationId, calls: nextCalls },
          },
        };
      });
    },

    settleToolCall: (messageId, toolCallId, status) => {
      // Read before `set` so the dev-only log of an unmatched settlement stays
      // outside the state updater, which must remain a pure computation.
      const known = get().messageToolActivity[messageId]?.calls.some(
        (call) => call.toolCallId === toolCallId,
      );

      if (!known) {
        logUnknownToolCall(messageId, toolCallId);

        return;
      }

      set((state) => {
        const entry = state.messageToolActivity[messageId];
        const nextCalls = entry ? withSettledCall(entry.calls, toolCallId, status) : null;

        if (!entry || !nextCalls) {
          return state;
        }

        return {
          messageToolActivity: {
            ...state.messageToolActivity,
            [messageId]: { ...entry, calls: nextCalls },
          },
        };
      });
    },

    interruptRunningToolCalls: (messageId) => {
      set((state) => {
        const entry = state.messageToolActivity[messageId];

        if (!entry?.calls.some((call) => call.status === "running")) {
          return state;
        }

        return {
          messageToolActivity: {
            ...state.messageToolActivity,
            [messageId]: {
              ...entry,
              calls: entry.calls.map((call) =>
                call.status === "running" ? { ...call, status: "interrupted" } : call,
              ),
            },
          },
        };
      });
    },

    resetMessageToolActivity: (messageId) => {
      // A retry discards the interrupted attempt's output, so its calls restart
      // too instead of accumulating across attempts.
      clearMessageActivity(set, messageId);
    },

    clearMessageToolActivity: (messageId) => {
      clearMessageActivity(set, messageId);
    },

    clearConversationToolActivity: (conversationId) => {
      set((state) => {
        const entries = Object.entries(state.messageToolActivity);
        const keptEntries = entries.filter(([, entry]) => entry.conversationId !== conversationId);

        if (keptEntries.length === entries.length) {
          return state;
        }

        return { messageToolActivity: Object.fromEntries(keptEntries) };
      });
    },

    enqueueMessage: (conversationId, message) => {
      // The length is read before `set` so the cap decision stays outside the
      // state updater, which must remain a pure computation.
      const currentQueue = get().conversationQueues[conversationId] ?? EMPTY_QUEUE;

      if (currentQueue.length >= MAX_QUEUED_MESSAGES) {
        return false;
      }

      set((state) => ({
        conversationQueues: {
          ...state.conversationQueues,
          // Only the touched conversation key is replaced, so every other
          // queue keeps its identity and its subscribers are not notified.
          [conversationId]: [...(state.conversationQueues[conversationId] ?? EMPTY_QUEUE), message],
        },
      }));

      return true;
    },

    removeQueuedMessage: (conversationId, messageId) => {
      set((state) => {
        const currentQueue = state.conversationQueues[conversationId];

        if (!currentQueue) {
          return state;
        }

        const nextQueue = currentQueue.filter((item) => item.id !== messageId);

        if (nextQueue.length === currentQueue.length) {
          // Nothing matched: keep state identity instead of writing a new map.
          return state;
        }

        const nextQueues: Record<string, QueuedMessage[]> = { ...state.conversationQueues };

        if (nextQueue.length === 0) {
          delete nextQueues[conversationId];
        } else {
          nextQueues[conversationId] = nextQueue;
        }

        return { conversationQueues: nextQueues };
      });
    },

    requeueQueuedMessage: (conversationId, message) => {
      set((state) => {
        const currentQueue = state.conversationQueues[conversationId] ?? EMPTY_QUEUE;

        if (currentQueue.some((item) => item.id === message.id)) {
          // Idempotent: a blocked drain must not duplicate an item it already
          // put back.
          return state;
        }

        return {
          conversationQueues: {
            ...state.conversationQueues,
            [conversationId]: [message, ...currentQueue],
          },
        };
      });
    },

    clearConversationQueue: (conversationId) => {
      set((state) => {
        if (!(conversationId in state.conversationQueues)) {
          return state;
        }

        const nextQueues: Record<string, QueuedMessage[]> = { ...state.conversationQueues };
        delete nextQueues[conversationId];

        return { conversationQueues: nextQueues };
      });
    },
  };
}
