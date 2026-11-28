/**
 * Options of one turn's usage recorder.
 *
 * Everything a recorded turn needs is captured when the turn starts, so the
 * recorder itself reads no React closure and can be called from any terminal
 * path of the stream.
 */
export type TurnUsageRecorderOptions = {
  /** Conversation the turn belongs to; keys its latest-turn record. */
  conversationId: string;
  /** Assistant message the turn produces; matched against the last assistant message. */
  messageId: string;
  /**
   * Estimated input tokens of the outgoing request.
   *
   * Used only when the provider reported no usage at all. It is computed once,
   * after compaction, so it describes the request that was actually sent.
   */
  estimatedInputTokens: number;
};
