import type {
  ChatTransientGet,
  ChatTransientSet,
  ChatTransientSlice,
  ConversationActivity,
  MessageToolActivity,
  ToolCallActivity,
  ToolCallStatus,
} from "./chat-transient.types";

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
 * manual compaction windows, and per-assistant-message tool activity.
 *
 * The slice holds no persistence. It has three writers: conversation activity is
 * updated by the turn lifecycle in `hooks/chat-stream-lifecycle.ts`, the
 * compaction window by `compactNow` in `hooks/use-chat.ts`, and tool activity
 * from the stream loop in `hooks/use-chat.ts`. `store/chat.ts` additionally
 * clears all three as orphan guards when a message or conversation is removed or
 * replaced.
 *
 * @param set - Store setter used to apply slice updates.
 * @param get - Store reader used for decisions that must stay outside the updater.
 * @returns The initial slice state plus its activity actions.
 */
export function createChatTransientSlice(
  set: ChatTransientSet,
  get: ChatTransientGet,
): ChatTransientSlice {
  return {
    conversationActivity: {},
    messageToolActivity: {},
    compactingConversations: new Set(),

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
  };
}
