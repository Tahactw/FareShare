// Monotonic settlement merge for the summary page's silent refresh.
//
// A poll whose settlements SELECT ran before a local «دفعت» /
// confirm-received write can commit after putSettlement advanced the
// local row; replacing state wholesale would regress payer_sent back
// to pending (or drop a just-inserted row) and settled back to
// payer_sent, re-offering the action until the next poll. Settlements
// are never deleted and the DB guard only allows forward transitions
// (payer: pending -> payer_sent/disputed; payee: payer_sent ->
// settled/disputed), so a status rank is a safe merge key: a loaded
// row never replaces a local row of higher rank, and a local row
// missing from the snapshot is kept (same trip only). Equal rank
// takes the loaded row (authoritative, e.g. settled vs waived).

export type SettlementStatus =
  | "pending"
  | "payer_sent"
  | "settled"
  | "disputed"
  | "waived";

export type MergeableSettlement = {
  id?: string;
  trip_id: string;
  payer_id: string;
  payee_id: string;
  status: SettlementStatus;
};

const STATUS_RANK: Record<SettlementStatus, number> = {
  pending: 0,
  payer_sent: 1,
  disputed: 2,
  settled: 3,
  waived: 3,
};

function sameSettlement(
  a: MergeableSettlement,
  b: MergeableSettlement,
): boolean {
  return (
    (a.id != null && b.id != null && a.id === b.id) ||
    (a.trip_id === b.trip_id &&
      a.payer_id === b.payer_id &&
      a.payee_id === b.payee_id)
  );
}

export function mergeSettlements<T extends MergeableSettlement>(
  current: T[],
  loaded: T[],
  tripId: string,
): T[] {
  const merged = loaded.map((row) => {
    const local = current.find((item) => sameSettlement(item, row));
    return local && STATUS_RANK[local.status] > STATUS_RANK[row.status]
      ? local
      : row;
  });
  const missingLocal = current.filter(
    (item) =>
      item.trip_id === tripId &&
      !loaded.some((row) => sameSettlement(item, row)),
  );
  return [...missingLocal, ...merged];
}
