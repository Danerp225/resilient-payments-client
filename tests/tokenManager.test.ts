import { describe, expect, it, vi } from "vitest";
import { TokenManager } from "../src/tokenManager.js";

describe("TokenManager", () => {
  it("caches tokens until within the expiry buffer", async () => {
    let clock = 1_000_000;
    const fetchToken = vi.fn(async () => ({
      accessToken: `tok_${fetchToken.mock.calls.length}`,
      expiresAtMs: clock + 120_000,
    }));

    const tm = new TokenManager({
      fetchToken,
      expiryBufferSeconds: 30,
      now: () => clock,
    });

    expect(await tm.getAccessToken()).toBe("tok_1");
    clock += 60_000; // still 60s left (> 30s buffer)
    expect(await tm.getAccessToken()).toBe("tok_1");
    expect(fetchToken).toHaveBeenCalledTimes(1);

    clock += 31_000; // 29s left (<= 30s buffer) -> triggers refresh
    expect(await tm.getAccessToken()).toBe("tok_2");
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it("deduplicates concurrent refreshes with single-flight execution", async () => {
    let resolveFetch!: (v: { accessToken: string; expiresAtMs: number }) => void;
    const fetchToken = vi.fn(
      () =>
        new Promise<{ accessToken: string; expiresAtMs: number }>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const tm = new TokenManager({ fetchToken });

    const p1 = tm.getAccessToken();
    const p2 = tm.getAccessToken();
    const p3 = tm.getAccessToken();

    resolveFetch({ accessToken: "shared_tok", expiresAtMs: Date.now() + 60_000 });
    const results = await Promise.all([p1, p2, p3]);

    expect(results).toEqual(["shared_tok", "shared_tok", "shared_tok"]);
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });

  it("forces a fresh token after invalidate()", async () => {
    let n = 0;
    const fetchToken = vi.fn(async () => ({
      accessToken: `tok_${++n}`,
      expiresAtMs: Date.now() + 300_000,
    }));

    const tm = new TokenManager({ fetchToken });
    expect(await tm.getAccessToken()).toBe("tok_1");
    tm.invalidate();
    expect(await tm.getAccessToken()).toBe("tok_2");
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });
});
