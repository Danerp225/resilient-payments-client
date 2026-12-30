import { describe, expect, it, vi } from "vitest";
import {
  ResilientPaymentsClient,
  deriveIdempotencyKey,
} from "../src/client.js";
import { TokenManager } from "../src/tokenManager.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ResilientPaymentsClient", () => {
  it("derives deterministic idempotency keys across identical requests", () => {
    const k1 = deriveIdempotencyKey({
      amountMinor: 15000,
      currency: "mxn",
      referenceId: "inv-2026-001",
    });
    const k2 = deriveIdempotencyKey({
      amountMinor: 15000,
      currency: "MXN",
      referenceId: "inv-2026-001",
    });
    const k3 = deriveIdempotencyKey({
      amountMinor: 15001,
      currency: "MXN",
      referenceId: "inv-2026-001",
    });

    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1.startsWith("idem_")).toBe(true);
  });

  it("sends the same Idempotency-Key across transient 503 retries", async () => {
    const seenKeys: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      seenKeys.push(headers["Idempotency-Key"] ?? "");
      if (fetchImpl.mock.calls.length === 1) {
        return jsonResponse({ error: "temporary outage" }, 503);
      }
      return jsonResponse({
        id: "pay_123",
        referenceId: "inv-99",
        amountMinor: 49900,
        currency: "MXN",
        status: "captured",
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-01T10:00:01Z",
      });
    });

    const tm = new TokenManager({
      fetchToken: async () => ({
        accessToken: "bearer_abc",
        expiresAtMs: Date.now() + 60_000,
      }),
    });

    const client = new ResilientPaymentsClient({
      baseUrl: "https://sandbox.gateway.example",
      tokenManager: tm,
      fetchImpl,
      retry: { maxAttempts: 3, sleep: async () => {} },
    });

    const intent = await client.createPaymentIntent({
      amountMinor: 49900,
      currency: "MXN",
      referenceId: "inv-99",
    });

    expect(intent.id).toBe("pay_123");
    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[0]).toBe(seenKeys[1]);
  });

  it("refreshes the cached token once on an unexpected HTTP 401", async () => {
    let tokenSeq = 0;
    const tm = new TokenManager({
      fetchToken: vi.fn(async () => ({
        accessToken: `tok_${++tokenSeq}`,
        expiresAtMs: Date.now() + 300_000,
      })),
    });

    const seenAuth: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      seenAuth.push(headers.Authorization ?? "");
      if (fetchImpl.mock.calls.length === 1) {
        return jsonResponse({ error: "expired" }, 401);
      }
      return jsonResponse({
        id: "pay_456",
        referenceId: "inv-456",
        amountMinor: 1000,
        currency: "USD",
        status: "captured",
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-01T10:00:01Z",
      });
    });

    const client = new ResilientPaymentsClient({
      baseUrl: "https://sandbox.gateway.example",
      tokenManager: tm,
      fetchImpl,
      retry: { maxAttempts: 3, sleep: async () => {} },
    });

    const intent = await client.getPaymentIntent("pay_456");
    expect(intent.status).toBe("captured");
    expect(seenAuth).toEqual(["Bearer tok_1", "Bearer tok_2"]);
  });

  it("recovers pending statuses via pull-based API checks", async () => {
    const states: Record<string, string> = {
      pay_a: "captured",
      pay_b: "pending",
      pay_c: "failed",
    };
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const id = String(url).split("/").pop() ?? "";
      return jsonResponse({
        id,
        referenceId: `ref_${id}`,
        amountMinor: 2500,
        currency: "MXN",
        status: states[id],
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-01T10:05:00Z",
      });
    });

    const tm = new TokenManager({
      fetchToken: async () => ({
        accessToken: "tok_x",
        expiresAtMs: Date.now() + 60_000,
      }),
    });
    const client = new ResilientPaymentsClient({
      baseUrl: "https://sandbox.gateway.example",
      tokenManager: tm,
      fetchImpl,
    });

    const res = await client.recoverPendingStatuses(["pay_a", "pay_b", "pay_c"]);
    expect(res.resolved.map((p) => p.id)).toEqual(["pay_a", "pay_c"]);
    expect(res.stillPending.map((p) => p.id)).toEqual(["pay_b"]);
  });

  it("rejects non-positive or fractional minor amounts locally", async () => {
    const tm = new TokenManager({
      fetchToken: async () => ({
        accessToken: "tok",
        expiresAtMs: Date.now() + 60_000,
      }),
    });
    const client = new ResilientPaymentsClient({
      baseUrl: "https://sandbox.gateway.example",
      tokenManager: tm,
    });

    await expect(
      client.createPaymentIntent({ amountMinor: 0, currency: "MXN", referenceId: "bad" })
    ).rejects.toThrow("positive integer");
    await expect(
      client.createPaymentIntent({ amountMinor: 12.5, currency: "MXN", referenceId: "bad" })
    ).rejects.toThrow("positive integer");
  });
});
