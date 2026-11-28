import type {
  ChatTransientSet,
  ChatTransientSlice,
  ConversationActivity,
} from "./chat-transient.types";

/**
 * Creates the in-memory transient slice holding per-conversation turn activity.
 *
 * The slice holds no persistence and no side effects. Activity is written and
 * cleared by the turn lifecycle in `hooks/chat-stream-lifecycle.ts` while a
 * turn is in flight; `store/chat.ts` additionally clears the entry of a
 * deleted conversation as an orphan guard.
 *
 * @param set - Store setter used to apply slice updates.
 * @returns The initial slice state plus its `setConversationActivity` action.
 */
export function createChatTransientSlice(set: ChatTransientSet): ChatTransientSlice {
  return {
    conversationActivity: {},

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
  };
}
