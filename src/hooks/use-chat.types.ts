import type { ProviderInfo } from "#lib/types/chat";

/**
 * The provider, model, and thinking level one turn must use.
 *
 * It is resolved from live store state at call time, so a queued message that
 * flushes later, or a model change made while an earlier turn is still
 * streaming, is honored by the turn that actually starts. The system prompt is
 * deliberately not part of this context: it is rebuilt separately at send time
 * by `buildCurrentSystemPrompt`.
 *
 * @property provider - The provider record the selected model belongs to.
 * @property selectedModel - The selected model ids, captured as one value.
 * @property thinkingLevel - The reasoning level to request for this turn.
 */
export interface TurnContext {
  provider: ProviderInfo;
  selectedModel: { providerId: string; modelId: string };
  thinkingLevel: string;
}
