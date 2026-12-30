import { describe, expect, it, vi } from "vitest";
import { computeBackoffMs, withExponentialBackoff } from "../src/retry.js";
import { PaymentGatewayError } from "../src/types.js";

describe("retry / exponential backoff", () => {
  it("computes bounded exponential delays with jitter", () => {
    expect(computeBackoffMs(1, 200, 1000, () => 0)).toBe(100);
    expect(computeBackoffMs(1, 200, 1000, () => 1)).toBe(200);
    expect(computeBackoffMs(2, 200, 1000, () => 1)).toBe(400);
    expect(computeBackoffMs(5, 200, 1000, () => 1)).toBe(1000); // capped
  });

  it("retries retryable 5xx/429 errors and succeeds within maxAttempts", async () => {
    const sleep = vi.fn(async () => {});
    const op = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new PaymentGatewayError("Rate limited", 429))
      .mockRejectedValueOnce(new PaymentGatewayError("Gateway timeout", 504))
      .mockResolvedValueOnce("ok");

    const result = await withExponentialBackoff(op, {
      maxAttempts: 3,
      baseDelayMs: 100,
      maxDelayMs: 500,
      random: () => 1,
      sleep,
    });

    expect(result).toBe("ok");
    expect(op).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenNthCalledWith(1, 100);
    expect(sleep).toHaveBeenNthCalledWith(2, 200);
  });

  it("does NOT retry non-retryable 4xx validation errors", async () => {
    const sleep = vi.fn(async () => {});
    const op = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new PaymentGatewayError("Invalid currency", 422));

    await expect(withExponentialBackoff(op, { maxAttempts: 4, sleep })).rejects.toThrow(
      "Invalid currency"
    );
    expect(op).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
