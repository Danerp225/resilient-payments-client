# resilient-payments-client

Zero-dependency TypeScript reference implementation demonstrating production patterns for **reliable payment gateway integrations**, built and tested with **Vitest**.

> **Portfolio Note:** This repository is a clean, standalone, original reference implementation using synthetic sandbox data — zero proprietary code or credentials.

## Architecture

```mermaid
flowchart LR
  App["Caller / Checkout Service"] --> Client["ResilientPaymentsClient"]
  Client --> Token["TokenManager (Single-Flight OAuth Cache)"]
  Client --> Retry["Exponential Backoff + Jitter"]
  Client --> Idem["Deterministic Idempotency-Key"]
  Retry --> GW["Payment Gateway REST API"]
  GW --> WH["Webhook Endpoint"]
  WH --> Verify["HMAC-SHA256 + Timing-Safe + Replay Window"]
  Verify --> Dedup["WebhookDeduplicator"]
  Client --> Recon["Pull Status Recovery & CSV Cutoff Reconciler"]
```

## Key Patterns Implemented

| Module | What it solves |
|---|---|
| `src/tokenManager.ts` | Caches OAuth bearer tokens with an expiry safety buffer and deduplicates concurrent refreshes (single-flight mutex) to prevent thundering-herd auth calls. |
| `src/retry.ts` | Full-jitter bounded exponential backoff that retries transient `429`, `5xx`, and transport errors while failing immediately on non-retryable `4xx` errors. |
| `src/client.ts` | Unified REST client deriving deterministic SHA-256 `Idempotency-Key` headers, performing 1-shot token refresh on unexpected `401`, and supporting pull-based status recovery for dropped webhooks. |
| `src/webhook.ts` | Verifies webhook origin authenticity via `HMAC-SHA256`, `crypto.timingSafeEqual` (constant-time comparison), replay-window checks, and idempotent event deduplication. |
| `src/reconciliation.ts` | Produces deterministic sorted CSV cutoff reports and reconciles internal vs. gateway ledgers (missing records, amount/currency mismatches, status drift). |

## Quickstart

```bash
npm install
npm run typecheck
npm test
npm run build
```

## License

MIT — © 2026 Daniel Efraín Ruiz Pérez
