// Optimistic lobby-chat messages (issue #938).
//
// The client generates the row id (trip_messages.id is a UUID with a
// server default, and no guard trigger restricts a client-supplied
// id), so the optimistic bubble and the confirmed server row share
// one identity: the 2s poll can never duplicate a message, and a
// retry after an ambiguous failure (insert landed, response lost)
// reuses the same id instead of creating a second row — the poll
// then prunes the optimistic entry once the real row is visible.

export type OptimisticStatus = 'pending' | 'failed';

export interface OptimisticMessage {
  id: string;
  trip_id: string;
  sender_id: string;
  message_type: 'text' | 'quick_status';
  body: string;
  created_at: string;
  status: OptimisticStatus;
  errorText: string | null;
  seq: number;
}

interface Identified {
  id?: unknown;
}

function idOf(row: Identified): string {
  return typeof row?.id === 'string' ? row.id : '';
}

// Server rows keep their server order; optimistic entries the server
// has not confirmed yet follow in send order (seq). An optimistic
// entry whose id already exists among the server rows is dropped —
// that is the poll-arrived-first / retry-after-landed-insert case.
export function mergeOptimisticMessages<T extends Identified>(
  serverMessages: readonly T[],
  optimistic: readonly OptimisticMessage[],
): Array<T | OptimisticMessage> {
  const serverIds = new Set(serverMessages.map(idOf).filter(Boolean));
  const pending = optimistic
    .filter((entry) => !serverIds.has(entry.id))
    .sort((a, b) => a.seq - b.seq);
  return [...serverMessages, ...pending];
}

// Drop optimistic entries the latest poll already contains.
export function pruneConfirmedOptimistic(
  optimistic: readonly OptimisticMessage[],
  serverMessages: readonly Identified[],
): OptimisticMessage[] {
  const serverIds = new Set(serverMessages.map(idOf).filter(Boolean));
  return optimistic.filter((entry) => !serverIds.has(entry.id));
}

// Append a confirmed row unless the poll already delivered it.
export function confirmMessage<T extends Identified>(
  serverMessages: readonly T[],
  row: T,
): T[] {
  const id = idOf(row);
  if (id && serverMessages.some((message) => idOf(message) === id)) {
    return [...serverMessages];
  }
  return [...serverMessages, row];
}

export function markOptimistic(
  optimistic: readonly OptimisticMessage[],
  id: string,
  status: OptimisticStatus,
  errorText: string | null,
): OptimisticMessage[] {
  return optimistic.map((entry) =>
    entry.id === id ? { ...entry, status, errorText } : entry,
  );
}

export function removeOptimistic(
  optimistic: readonly OptimisticMessage[],
  id: string,
): OptimisticMessage[] {
  return optimistic.filter((entry) => entry.id !== id);
}
