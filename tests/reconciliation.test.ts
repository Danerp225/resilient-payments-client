import { describe, expect, it } from "vitest";
import { generateCutoffCsv, reconcileLedgers } from "../src/reconciliation.js";
import type { LedgerEntry } from "../src/types.js";

const baseEntry = (overrides: Partial<LedgerEntry>): LedgerEntry => ({
  referenceId: "ref-001",
  gatewayPaymentId: "pay_001",
  amountMinor: 10000,
  currency: "MXN",
  status: "captured",
  settledAt: "2026-12-29T23:59:00Z",
  ...overrides,
});

describe("reconciliation & CSV cutoff reporting", () => {
  it("reports a balanced ledger when internal and gateway records match", () => {
    const internal = [
      baseEntry({ referenceId: "ref-001", amountMinor: 10000 }),
      baseEntry({ referenceId: "ref-002", gatewayPaymentId: "pay_002", amountMinor: 25000 }),
    ];
    const gateway = [...internal];

    const report = reconcileLedgers(internal, gateway);
    expect(report.isBalanced).toBe(true);
    expect(report.matchedCount).toBe(2);
    expect(report.discrepancies).toEqual([]);
    expect(report.netInternalMinor).toBe(35000);
    expect(report.netGatewayMinor).toBe(35000);
  });

  it("detects missing records, amount mismatches, currency mismatches, and status drift", () => {
    const internal = [
      baseEntry({ referenceId: "ref-1-amount", amountMinor: 10000 }),
      baseEntry({ referenceId: "ref-2-currency", currency: "MXN" }),
      baseEntry({ referenceId: "ref-3-status", status: "pending" }),
      baseEntry({ referenceId: "ref-4-only-internal" }),
    ];
    const gateway = [
      baseEntry({ referenceId: "ref-1-amount", amountMinor: 9999 }),
      baseEntry({ referenceId: "ref-2-currency", currency: "USD" }),
      baseEntry({ referenceId: "ref-3-status", status: "captured" }),
      baseEntry({ referenceId: "ref-5-only-gateway" }),
    ];

    const report = reconcileLedgers(internal, gateway);
    expect(report.isBalanced).toBe(false);
    expect(report.matchedCount).toBe(0);
    expect(report.discrepancies.map((d) => [d.referenceId, d.kind])).toEqual([
      ["ref-1-amount", "amount_mismatch"],
      ["ref-2-currency", "currency_mismatch"],
      ["ref-3-status", "status_mismatch"],
      ["ref-4-only-internal", "missing_in_gateway"],
      ["ref-5-only-gateway", "missing_in_internal"],
    ]);
  });

  it("generates a deterministic sorted CSV cutoff report", () => {
    const csv = generateCutoffCsv([
      baseEntry({ referenceId: "ref-b", gatewayPaymentId: "pay_b", amountMinor: 5000 }),
      baseEntry({ referenceId: "ref-a", gatewayPaymentId: "pay_a", amountMinor: 10000 }),
    ]);

    expect(csv.split("\n")).toEqual([
      "reference_id,gateway_payment_id,amount_minor,currency,status,settled_at",
      "ref-a,pay_a,10000,MXN,captured,2026-12-29T23:59:00Z",
      "ref-b,pay_b,5000,MXN,captured,2026-12-29T23:59:00Z",
    ]);
  });
});
