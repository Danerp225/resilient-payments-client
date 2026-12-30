import { describe, expect, it, vi } from "vitest";
import {
  WebhookDeduplicator,
  signWebhookPayload,
  verifyWebhookEvent,
} from "../src/webhook.js";
import { WebhookVerificationError } from "../src/types.js";

const SECRET = "whsec_test_secret_12345";
const FIXED_NOW_MS = 1_767_000_000_000;
const FIXED_TS = Math.floor(FIXED_NOW_MS / 1000);

describe("webhook verification & deduplication", () => {
  const sampleBody = JSON.stringify({
    id: "evt_001",
    type: "payment.captured",
    createdAt: "2026-12-29T18:00:00Z",
    data: { paymentId: "pay_123", amountMinor: 15000 },
  });

  it("verifies a valid HMAC-SHA256 signed webhook within tolerance", () => {
    const sig = signWebhookPayload(sampleBody, FIXED_TS, SECRET);
    const event = verifyWebhookEvent<{ paymentId: string }>({
      rawBody: sampleBody,
      signatureHeader: `t=${FIXED_TS},v1=${sig}`,
      secret: SECRET,
      now: () => FIXED_NOW_MS,
    });

    expect(event.id).toBe("evt_001");
    expect(event.data.paymentId).toBe("pay_123");
  });

  it("rejects tampered payloads, missing headers, and expired timestamps", () => {
    const sig = signWebhookPayload(sampleBody, FIXED_TS, SECRET);

    expect(() =>
      verifyWebhookEvent({
        rawBody: sampleBody.replace("15000", "1"),
        signatureHeader: `t=${FIXED_TS},v1=${sig}`,
        secret: SECRET,
        now: () => FIXED_NOW_MS,
      })
    ).toThrow(WebhookVerificationError);

    expect(() =>
      verifyWebhookEvent({
        rawBody: sampleBody,
        signatureHeader: undefined,
        secret: SECRET,
        now: () => FIXED_NOW_MS,
      })
    ).toThrow("Missing webhook signature header");

    expect(() =>
      verifyWebhookEvent({
        rawBody: sampleBody,
        signatureHeader: `t=${FIXED_TS - 301},v1=${signWebhookPayload(sampleBody, FIXED_TS - 301, SECRET)}`,
        secret: SECRET,
        toleranceSeconds: 300,
        now: () => FIXED_NOW_MS,
      })
    ).toThrow("replay window");
  });

  it("processes duplicate webhook deliveries only once", async () => {
    const dedup = new WebhookDeduplicator();
    const handler = vi.fn(async () => {});
    const event = JSON.parse(sampleBody);

    expect(await dedup.handleOnce(event, handler)).toEqual({ handled: true });
    expect(await dedup.handleOnce(event, handler)).toEqual({ handled: false });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(dedup.hasProcessed("evt_001")).toBe(true);
  });
});
