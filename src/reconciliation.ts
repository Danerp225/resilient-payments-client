import type {
  LedgerEntry,
  ReconciliationDiscrepancy,
  ReconciliationReport,
} from "./types.js";

function csvCell(value: string | number): string {
  const s = String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

/**
 * Formats a deterministic CSV cutoff report for finance/ops auditing.
 */
export function generateCutoffCsv(entries: readonly LedgerEntry[]): string {
  const header = [
    "reference_id",
    "gateway_payment_id",
    "amount_minor",
    "currency",
    "status",
    "settled_at",
  ].join(",");

  const rows = [...entries]
    .sort((a, b) => a.referenceId.localeCompare(b.referenceId))
    .map((e) =>
      [
        csvCell(e.referenceId),
        csvCell(e.gatewayPaymentId),
        csvCell(e.amountMinor),
        csvCell(e.currency),
        csvCell(e.status),
        csvCell(e.settledAt),
      ].join(",")
    );

  return [header, ...rows].join("\n");
}

function sumCapturedMinor(entries: readonly LedgerEntry[]): number {
  return entries
    .filter((e) => e.status === "captured")
    .reduce((acc, e) => acc + e.amountMinor, 0);
}

/**
 * Compares internal ledger records against gateway settlement records
 * and surfaces missing transactions, amount/currency mismatches, and status drift.
 */
export function reconcileLedgers(
  internalEntries: readonly LedgerEntry[],
  gatewayEntries: readonly LedgerEntry[]
): ReconciliationReport {
  const internalMap = new Map(internalEntries.map((e) => [e.referenceId, e]));
  const gatewayMap = new Map(gatewayEntries.map((e) => [e.referenceId, e]));
  const allRefs = new Set([...internalMap.keys(), ...gatewayMap.keys()]);

  const discrepancies: ReconciliationDiscrepancy[] = [];
  let matchedCount = 0;

  for (const ref of [...allRefs].sort()) {
    const internal = internalMap.get(ref);
    const gateway = gatewayMap.get(ref);

    if (!internal && gateway) {
      discrepancies.push({ referenceId: ref, kind: "missing_in_internal", gateway });
      continue;
    }
    if (internal && !gateway) {
      discrepancies.push({ referenceId: ref, kind: "missing_in_gateway", internal });
      continue;
    }
    if (!internal || !gateway) continue;

    if (internal.currency !== gateway.currency) {
      discrepancies.push({ referenceId: ref, kind: "currency_mismatch", internal, gateway });
    } else if (internal.amountMinor !== gateway.amountMinor) {
      discrepancies.push({ referenceId: ref, kind: "amount_mismatch", internal, gateway });
    } else if (internal.status !== gateway.status) {
      discrepancies.push({ referenceId: ref, kind: "status_mismatch", internal, gateway });
    } else {
      matchedCount += 1;
    }
  }

  const netInternalMinor = sumCapturedMinor(internalEntries);
  const netGatewayMinor = sumCapturedMinor(gatewayEntries);

  return {
    matchedCount,
    discrepancies,
    netInternalMinor,
    netGatewayMinor,
    isBalanced: discrepancies.length === 0 && netInternalMinor === netGatewayMinor,
  };
}
