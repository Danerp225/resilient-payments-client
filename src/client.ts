import { createHash } from "node:crypto";
import { withExponentialBackoff, type RetryOptions } from "./retry.js";
import type { TokenManager } from "./tokenManager.js";
import {
  PaymentGatewayError,
  type PaymentIntent,
  type PaymentIntentRequest,
  type PaymentStatus,
} from "./types.js";

export interface ResilientPaymentsClientOptions {
  baseUrl: string;
  tokenManager: TokenManager;
  fetchImpl?: typeof fetch;
  retry?: RetryOptions;
}

/**
 * Generates a deterministic idempotency key so retries for the same
 * business operation always share the same key across process restarts.
 */
export function deriveIdempotencyKey(request: PaymentIntentRequest): string {
  if (request.idempotencyKey) {
    return request.idempotencyKey;
  }
  const canonical = `${request.referenceId}|${request.currency.toUpperCase()}|${request.amountMinor}`;
  return `idem_${createHash("sha256").update(canonical).digest("hex").slice(0, 32)}`;
}

/**
 * Unified REST API client with:
 * - OAuth bearer token caching & single-flight refresh (plus 1-shot retry on HTTP 401)
 * - Bounded exponential backoff for transient 429/5xx/network errors
 * - Automatic Idempotency-Key header for mutation safety
 * - Pull-based status recovery when webhooks are delayed or dropped
 */
export class ResilientPaymentsClient {
  private readonly baseUrl: string;
  private readonly tokenManager: TokenManager;
  private readonly fetchImpl: typeof fetch;
  private readonly retry: RetryOptions | undefined;

  constructor(options: ResilientPaymentsClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.tokenManager = options.tokenManager;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.retry = options.retry;
  }

  async createPaymentIntent(request: PaymentIntentRequest): Promise<PaymentIntent> {
    if (!Number.isInteger(request.amountMinor) || request.amountMinor <= 0) {
      throw new PaymentGatewayError("amountMinor must be a positive integer.", 400, {
        retryable: false,
      });
    }

    const idempotencyKey = deriveIdempotencyKey(request);

    return this.requestJson<PaymentIntent>("/v1/payment-intents", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({
        amount_minor: request.amountMinor,
        currency: request.currency.toUpperCase(),
        reference_id: request.referenceId,
        metadata: request.metadata ?? {},
      }),
    });
  }

  async getPaymentIntent(paymentId: string): Promise<PaymentIntent> {
    return this.requestJson<PaymentIntent>(
      `/v1/payment-intents/${encodeURIComponent(paymentId)}`,
      { method: "GET" }
    );
  }

  /**
   * Pull-based status recovery: reconciles a list of pending payment IDs directly
   * against the gateway API so dropped webhooks never leave orders stuck forever.
   */
  async recoverPendingStatuses(
    pendingIds: readonly string[],
    terminalStatuses: ReadonlySet<PaymentStatus> = new Set(["captured", "failed", "refunded"])
  ): Promise<{ resolved: PaymentIntent[]; stillPending: PaymentIntent[] }> {
    const resolved: PaymentIntent[] = [];
    const stillPending: PaymentIntent[] = [];

    for (const id of pendingIds) {
      const latest = await this.getPaymentIntent(id);
      if (terminalStatuses.has(latest.status)) {
        resolved.push(latest);
      } else {
        stillPending.push(latest);
      }
    }

    return { resolved, stillPending };
  }

  private async requestJson<T>(path: string, init: RequestInit): Promise<T> {
    let refreshedAfter401 = false;

    return withExponentialBackoff(async () => {
      const token = await this.tokenManager.getAccessToken();
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(init.headers as Record<string, string> | undefined),
        },
      });

      if (response.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        this.tokenManager.invalidate();
        throw new PaymentGatewayError("Access token rejected; retrying once after refresh.", 401, {
          retryable: true,
        });
      }

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new PaymentGatewayError(
          `Gateway request failed with HTTP ${response.status}`,
          response.status,
          { responseBody: body }
        );
      }

      return (await response.json()) as T;
    }, this.retry);
  }
}
