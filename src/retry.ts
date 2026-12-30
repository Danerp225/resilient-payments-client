import { PaymentGatewayError } from "./types.js";

export interface RetryOptions {
  /** Maximum total attempts including the initial request (default: 3). */
  maxAttempts?: number;
  /** Base delay in ms for attempt 1 -> 2 (default: 200). */
  baseDelayMs?: number;
  /** Upper cap on computed backoff delay in ms (default: 4000). */
  maxDelayMs?: number;
  /** Deterministic jitter source returning [0, 1) (default: Math.random). */
  random?: () => number;
  /** Injectable sleep function for fast unit tests. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Computes full-jitter bounded exponential backoff for a 1-indexed failed attempt.
 */
export function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number
): number {
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  return Math.round(exponential * (0.5 + random() * 0.5));
}

export function isRetryableError(err: unknown): boolean {
  if (err instanceof PaymentGatewayError) {
    return err.retryable;
  }
  // Treat network/transport TypeErrors from fetch as transient.
  return err instanceof TypeError;
}

/**
 * Executes an async operation with bounded exponential backoff.
 * Non-retryable errors (e.g., HTTP 400/401/403/404/422) fail immediately.
 */
export async function withExponentialBackoff<T>(
  operation: (attempt: number) => Promise<T>,
  options?: RetryOptions
): Promise<T> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 3);
  const baseDelayMs = options?.baseDelayMs ?? 200;
  const maxDelayMs = options?.maxDelayMs ?? 4000;
  const random = options?.random ?? Math.random;
  const sleep = options?.sleep ?? defaultSleep;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isRetryableError(err)) {
        throw err;
      }
      const delayMs = computeBackoffMs(attempt, baseDelayMs, maxDelayMs, random);
      await sleep(delayMs);
    }
  }

  throw lastError;
}
