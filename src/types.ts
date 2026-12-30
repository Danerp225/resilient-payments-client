export type PaymentStatus =
  | "pending"
  | "authorized"
  | "captured"
  | "failed"
  | "refunded";

export interface PaymentIntentRequest {
  /** Exact amount in minor currency units (e.g., centavos/cents). */
  amountMinor: number;
  /** ISO-4217 currency code (e.g., "MXN", "USD"). */
  currency: string;
  /** Caller-side order/invoice reference for reconciliation. */
  referenceId: string;
  /** Optional deterministic idempotency key; derived from referenceId when omitted. */
  idempotencyKey?: string;
  metadata?: Record<string, string>;
}

export interface PaymentIntent {
  id: string;
  referenceId: string;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OAuthToken {
  accessToken: string;
  /** Unix epoch timestamp in milliseconds when the token expires. */
  expiresAtMs: number;
}

export interface WebhookEvent<TPayload = unknown> {
  id: string;
  type: "payment.authorized" | "payment.captured" | "payment.failed" | "payment.refunded";
  createdAt: string;
  data: TPayload;
}

export interface LedgerEntry {
  referenceId: string;
  gatewayPaymentId: string;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  settledAt: string;
}

export type ReconciliationDiscrepancyKind =
  | "missing_in_internal"
  | "missing_in_gateway"
  | "amount_mismatch"
  | "currency_mismatch"
  | "status_mismatch";

export interface ReconciliationDiscrepancy {
  referenceId: string;
  kind: ReconciliationDiscrepancyKind;
  internal?: LedgerEntry;
  gateway?: LedgerEntry;
}

export interface ReconciliationReport {
  matchedCount: number;
  discrepancies: ReconciliationDiscrepancy[];
  netInternalMinor: number;
  netGatewayMinor: number;
  isBalanced: boolean;
}

export class PaymentGatewayError extends Error {
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly responseBody?: string;

  constructor(
    message: string,
    statusCode: number,
    options?: { retryable?: boolean; responseBody?: string; cause?: unknown }
  ) {
    super(message, { cause: options?.cause });
    this.name = "PaymentGatewayError";
    this.statusCode = statusCode;
    this.retryable =
      options?.retryable ?? (statusCode === 429 || statusCode >= 500 || statusCode === 0);
    this.responseBody = options?.responseBody;
  }
}

export class WebhookVerificationError extends Error {
  public readonly reason:
    | "missing_signature"
    | "malformed_header"
    | "timestamp_expired"
    | "invalid_signature";

  constructor(
    message: string,
    reason:
      | "missing_signature"
      | "malformed_header"
      | "timestamp_expired"
      | "invalid_signature"
  ) {
    super(message);
    this.name = "WebhookVerificationError";
    this.reason = reason;
  }
}
