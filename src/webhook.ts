import { createHmac, timingSafeEqual } from "node:crypto";
import { WebhookVerificationError, type WebhookEvent } from "./types.js";

export interface VerifyWebhookOptions {
  /** Raw unmodified UTF-8 request body. */
  rawBody: string;
  /** Header formatted as `t=<unix_seconds>,v1=<hex_hmac_sha256>`. */
  signatureHeader: string | undefined;
  /** Shared webhook signing secret. */
  secret: string;
  /** Allowed replay window in seconds (default: 300). */
  toleranceSeconds?: number;
  /** Clock provider returning Unix epoch ms (default: Date.now). */
  now?: () => number;
}

/**
 * Computes `HMAC-SHA256(secret, "${timestamp}.${rawBody}")` in lowercase hex.
 */
export function signWebhookPayload(
  rawBody: string,
  timestampSeconds: number,
  secret: string
): string {
  return createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`, "utf8")
    .digest("hex");
}

function parseSignatureHeader(header: string): { timestamp: number; signature: string } {
  const parts = header.split(",").map((p) => p.trim());
  let timestampRaw: string | undefined;
  let signature: string | undefined;

  for (const part of parts) {
    const [key, value] = part.split("=", 2);
    if (key === "t") timestampRaw = value;
    if (key === "v1") signature = value;
  }

  if (!timestampRaw || !signature || !/^\d+$/.test(timestampRaw) || !/^[0-9a-f]+$/i.test(signature)) {
    throw new WebhookVerificationError(
      "Malformed webhook signature header; expected t=<unix>,v1=<hex>.",
      "malformed_header"
    );
  }

  return { timestamp: Number(timestampRaw), signature: signature.toLowerCase() };
}

/**
 * Verifies webhook origin authenticity and freshness using constant-time comparison
 * to prevent timing side-channels and replay attacks.
 */
export function verifyWebhookEvent<TPayload = unknown>(
  options: VerifyWebhookOptions
): WebhookEvent<TPayload> {
  if (!options.signatureHeader) {
    throw new WebhookVerificationError(
      "Missing webhook signature header.",
      "missing_signature"
    );
  }

  const { timestamp, signature } = parseSignatureHeader(options.signatureHeader);
  const tolerance = options.toleranceSeconds ?? 300;
  const nowSeconds = Math.floor((options.now ?? Date.now)() / 1000);

  if (Math.abs(nowSeconds - timestamp) > tolerance) {
    throw new WebhookVerificationError(
      `Webhook timestamp outside allowed ${tolerance}s replay window.`,
      "timestamp_expired"
    );
  }

  const expectedHex = signWebhookPayload(options.rawBody, timestamp, options.secret);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(signature, "hex");

  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    throw new WebhookVerificationError(
      "Invalid webhook HMAC signature.",
      "invalid_signature"
    );
  }

  return JSON.parse(options.rawBody) as WebhookEvent<TPayload>;
}

/**
 * Minimal idempotent event processor tracking already-handled event IDs
 * so redelivered webhooks never apply duplicate state transitions.
 */
export class WebhookDeduplicator {
  private readonly processed = new Set<string>();

  async handleOnce<TPayload>(
    event: WebhookEvent<TPayload>,
    handler: (event: WebhookEvent<TPayload>) => Promise<void>
  ): Promise<{ handled: boolean }> {
    if (this.processed.has(event.id)) {
      return { handled: false };
    }
    await handler(event);
    this.processed.add(event.id);
    return { handled: true };
  }

  hasProcessed(eventId: string): boolean {
    return this.processed.has(eventId);
  }
}
