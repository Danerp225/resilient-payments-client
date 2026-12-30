import type { OAuthToken } from "./types.js";

export interface TokenManagerOptions {
  /** Fetches a fresh OAuth access token from the gateway auth endpoint. */
  fetchToken: () => Promise<OAuthToken>;
  /** Seconds before true expiry to proactively refresh (default: 30). */
  expiryBufferSeconds?: number;
  /** Clock provider for deterministic testing (default: Date.now). */
  now?: () => number;
}

/**
 * Caches OAuth access tokens with an expiry safety buffer and prevents
 * thundering-herd token requests via single-flight in-progress deduplication.
 */
export class TokenManager {
  private readonly fetchToken: () => Promise<OAuthToken>;
  private readonly expiryBufferMs: number;
  private readonly now: () => number;

  private cached: OAuthToken | null = null;
  private inflight: Promise<string> | null = null;

  constructor(options: TokenManagerOptions) {
    this.fetchToken = options.fetchToken;
    this.expiryBufferMs = (options.expiryBufferSeconds ?? 30) * 1000;
    this.now = options.now ?? (() => Date.now());
  }

  async getAccessToken(): Promise<string> {
    if (this.cached && this.now() + this.expiryBufferMs < this.cached.expiresAtMs) {
      return this.cached.accessToken;
    }
    return this.refreshSingleFlight();
  }

  /** Invalidates cached token (e.g., after an unexpected HTTP 401 response). */
  invalidate(): void {
    this.cached = null;
  }

  private refreshSingleFlight(): Promise<string> {
    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = this.fetchToken()
      .then((token) => {
        this.cached = token;
        return token.accessToken;
      })
      .finally(() => {
        this.inflight = null;
      });

    return this.inflight;
  }
}
