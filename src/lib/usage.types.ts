/**
 * Structural shape of the usage the AI SDK reports in its `finish` stream part.
 *
 * It mirrors the SDK's own `LanguageModelUsage` fields without importing the
 * SDK, so the pure usage arithmetic in `lib/usage.ts` stays free of any runtime
 * dependency. Every field is optional because a provider may omit any of them.
 */
export type ProviderTokenUsage = {
  /** Prompt tokens the provider billed, when it reported them. */
  inputTokens?: number;
  /** Completion tokens the provider billed, when it reported them. */
  outputTokens?: number;
  /** Total tokens of every step of the turn, when the provider reported them. */
  totalTokens?: number;
};

/**
 * Usage of one finished assistant turn.
 *
 * `isEstimated` is true only when the whole record came from the local
 * characters/4 estimator, which is the case for a stopped, failed, or
 * usage-less turn. A record converted from provider usage is never estimated,
 * even when the provider omitted one component: a missing input or output is
 * then derived arithmetically from the total and the other side.
 */
export type TurnTokenUsage = {
  /** Assistant message the turn produced, used to match the latest turn. */
  messageId: string;
  /** Input tokens of the turn; `0` when the provider reported only a total. */
  inputTokens: number;
  /** Output tokens of the turn; `0` when the provider reported only a total. */
  outputTokens: number;
  /** Total tokens of the turn, including every tool-call step. */
  totalTokens: number;
  /** Whether every number in this record came from the local estimator. */
  isEstimated: boolean;
};

/**
 * App-session token totals across every conversation.
 *
 * It is memory only: it exists exactly as long as the running app, survives
 * conversation switching, and returns to zero on reload because it is never
 * written to Turso, localStorage, or the config.
 */
export type SessionTokenUsage = {
  /** Number of recorded turns, estimated or not. */
  turns: number;
  /** How many of `turns` came from the estimator. */
  estimatedTurns: number;
  /** Summed input tokens of every recorded turn. */
  inputTokens: number;
  /** Summed output tokens of every recorded turn. */
  outputTokens: number;
  /** Summed total tokens of every recorded turn. */
  totalTokens: number;
};
