// Regression: both mark-read writes trusted a null PostgREST error
// as proof. RLS/session-expiry matching 0 rows also returns
// error=null, so the optimistic badge clear faked success while the
// server row stayed unread. Both writes must .select("id") and
// treat zero returned rows as failure (rollback + resync/banner).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bell = readFileSync(
  new URL("../src/components/NotificationsBell.tsx", import.meta.url),
  "utf8",
);

test("mark-all proves rows updated, zero rows rolls back and resyncs", () => {
  assert.match(
    bell,
    /\.update\(\{ is_read: true \}\)\s*\.eq\("user_id", uid\)\s*\.eq\("is_read", false\)\s*\.select\("id"\)/,
  );
  assert.match(bell, /const \{ data, error \} = await db/);
  assert.match(bell, /const failed = Boolean\(error\) \|\| !data \|\| data\.length === 0;/);
  assert.match(bell, /if \(failed && !stale\(\)\) \{/);
  // Zero rows can also mean another tab already read everything:
  // resync from server truth instead of leaving the rollback (and
  // its failed banner, hidden once unread is 0) as the last word.
  assert.match(bell, /setMarkAllFailed\(true\);[\s\S]{0,300}?void load\(\);/);
});

test("open-row mark-read is owner-scoped and proves the row updated", () => {
  assert.match(
    bell,
    /\.update\(\{ is_read: true \}\)\s*\.eq\("id", row\.id\)\s*\.eq\("user_id", uid\)\s*\.select\("id"\)/,
  );
  // No is_read=false filter: already-read-elsewhere still returns
  // the row, so empty data only means RLS/session blocked the write.
  assert.match(
    bell,
    /\.then\(\(\{ data, error \}\) => \{\s*if \(error \|\| !data \|\| data\.length === 0\)\s*rollbackAndResync\(\);/,
  );
});
