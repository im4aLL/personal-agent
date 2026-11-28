import type { ProviderTokenUsage, SessionTokenUsage, TurnTokenUsage } from "./usage.types";

/**
 * Session totals with nothing recorded yet.
 *
 * The object is shared and must never be mutated: the store copies it with a
 * spread, and {@link addTurnUsage} always returns a new object, so every
 * consumer simply reads these zeroes.
 */
export const EMPTY_SESSION_USAGE: Readonly<SessionTokenUsage> = {
  turns: 0,
  estimatedTurns: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
};

/**
 * Formats a token count for the composer indicator, the header badge, and the
 * usage popover.
 *
 * Counts are shortened to one decimal above a thousand (`1.5k`) and above a
 * million (`1.2M`), and a trailing `.0` is dropped so a round number stays
 * readable (`2k`, not `2.0k`). Smaller counts are shown exactly.
 *
 * @param tokens - Token count to format.
 * @returns The shortened count, e.g. `999`, `1.5k`, or `1.2M`.
 */
export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${trimTrailingZero((tokens / 1_000_000).toFixed(1))}M`;
  if (tokens >= 1_000) return `${trimTrailingZero((tokens / 1_000).toFixed(1))}k`;
  return String(tokens);
}

/**
 * Drops a trailing `.0` from an already rounded count.
 *
 * @param formatted - Decimal string produced by `toFixed(1)`.
 * @returns The string without a trailing `.0`.
 */
function trimTrailingZero(formatted: string): string {
  return formatted.endsWith(".0") ? formatted.slice(0, -2) : formatted;
}

/**
 * Reads one optional provider count as a usable, non-negative number.
 *
 * A value that is absent, not a finite number, or negative is treated as
 * unknown, so a malformed provider response can never produce a negative row
 * in the popover.
 *
 * @param value - Count as reported by the provider.
 * @returns The count clamped at zero, or `null` when it is missing or unusable.
 */
function readTokenCount(value: number | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }

  return Math.max(0, value);
}

/**
 * Converts provider-reported usage into a turn record.
 *
 * `totalTokens` is used as reported, and `input + output` stands in when the
 * provider omitted it. A missing input or output is derived from the total and
 * the other side, clamped at zero, so a provider that reports only two of the
 * three numbers still yields a consistent record. When only the total is known,
 * input and output stay at `0` instead of inventing a split.
 *
 * @param messageId - Assistant message the turn produced.
 * @param usage - Usage from the stream's `finish` part, possibly absent.
 * @returns The turn record, or `null` when the provider reported no usable
 *   number at all (which is when the caller falls back to the estimator).
 */
export function turnUsageFromProvider(
  messageId: string,
  usage: ProviderTokenUsage | null | undefined,
): TurnTokenUsage | null {
  const input = readTokenCount(usage?.inputTokens);
  const output = readTokenCount(usage?.outputTokens);
  const total = readTokenCount(usage?.totalTokens);

  if (input === null && output === null && total === null) {
    return null;
  }

  if (total === null) {
    // Without a total the two known sides are added; a side the provider never
    // reported contributes nothing, because there is nothing to derive it from.
    const inputTokens = input ?? 0;
    const outputTokens = output ?? 0;

    return {
      messageId,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      isEstimated: false,
    };
  }

  return {
    messageId,
    inputTokens: input ?? (output === null ? 0 : Math.max(0, total - output)),
    outputTokens: output ?? (input === null ? 0 : Math.max(0, total - input)),
    totalTokens: total,
    isEstimated: false,
  };
}

/**
 * Builds an estimated turn record from the local characters/4 heuristic.
 *
 * Used for turns the provider never reported usage for: a stopped turn, a turn
 * that failed before any `finish` part, or a provider that omits usage. The
 * record is labeled estimated so the popover can say so.
 *
 * @param messageId - Assistant message the turn produced.
 * @param inputTokens - Estimated tokens of the outgoing request.
 * @param outputTokens - Estimated tokens of the visible content and reasoning.
 * @returns A turn record with `isEstimated: true`.
 */
export function turnUsageFromEstimate(
  messageId: string,
  inputTokens: number,
  outputTokens: number,
): TurnTokenUsage {
  return {
    messageId,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    isEstimated: true,
  };
}

/**
 * Adds one recorded turn to the session totals.
 *
 * @param totals - Current session totals; never mutated.
 * @param turn - Turn to add.
 * @returns New totals with `turns` incremented once, `estimatedTurns`
 *   incremented only for an estimated turn, and the three token fields summed.
 */
export function addTurnUsage(
  totals: Readonly<SessionTokenUsage>,
  turn: TurnTokenUsage,
): SessionTokenUsage {
  return {
    turns: totals.turns + 1,
    estimatedTurns: totals.estimatedTurns + (turn.isEstimated ? 1 : 0),
    inputTokens: totals.inputTokens + turn.inputTokens,
    outputTokens: totals.outputTokens + turn.outputTokens,
    totalTokens: totals.totalTokens + turn.totalTokens,
  };
}
