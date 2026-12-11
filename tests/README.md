# FareShare integration tests

Runnable Node suites against the **live Supabase project**, using only the
public anon key from `.env.local` — the same surface a browser sees.
Added 2026-12-11 (credit-burn batch 2: test coverage).

## Run

```bash
node tests/run-all.mjs          # every suite, own process each
node tests/04-rpc-trips.mjs     # one suite
```

Exit code is non-zero if any check fails. Each suite prints
`PASS/FAIL/SKIP` per check and a summary line.

## Suites

| File | Covers |
| --- | --- |
| `01-rls-anon.mjs` | Anonymous SELECT/INSERT/UPDATE/DELETE + RPC denial on every table |
| `02-rls-own-other.mjs` | Own vs other user's rows: profiles, vehicles, blocks (+`list_my_blocks`), intents, submissions, settlements, safety, notifications, participants, messages |
| `03-profile-guards.mjs` | Google auto-verify guard (password user cannot self-verify), privilege-column guards on INSERT/UPDATE, university-email domain guard |
| `04-rpc-trips.mjs` | `reserve_trip_seat`, `leave_trip` (seat restore, admin transfer, last-leave closes), `get_trip_members`, duplicate reserve, one-active-created-trip, gender policy on join |
| `05-role-gates.mjs` | Unverified/verified/non-driver/driver gates, intent mode clamping, one-car-per-driver, vehicle verification guard, gender policy at creation |
| `06-notifications-push.mjs` | Inbox creation on join/message/leave, chat coalescing, mark-read, other-user isolation; `claim_push_subscription` lifecycle (claim, rotation, cross-account rebind, anon denial, sign-out release) |
| `07-unit-backend.mjs` | Pure helpers in `src/lib/backend.ts` (no DB): `isUniversityEmail`, `googleProfileFromUser`, `platformFeeFor` |
| `08-journeys.mjs` | E2E journeys: email signup→pending→admin approve (simulated, no real `student_id` submission — that would notify the real admin)→group→join→chat→leave/rejoin→admin transfer→close; driver apply (real doc submissions)→both-docs approve→offer→rider→transfer; Google-guard simulated identity (fresh/heal/suspended/wrong-domain); notifications inbox sequence; concurrency: double-join, seat/multi-seat/12-racer races, double-leave, leave-vs-join, invalid `p_seats` |

## Throwaway data & cleanup

Every suite creates throwaway accounts
(`burntest-<tag>-*@hu.edu.eg`, random passwords, never printed) and rows
labelled `BURN-TEST-<tag>`, then cleans up and asserts **zero residue**
(profiles / auth users / trips / push subscriptions).

Verified-only flows need a profile marked `verified`, which no client
can do for itself (that is the point of suite 03). When the Supabase
Management API helper is present on the machine
(`~/workspace/custom-connectors/custom.supabase/bin/supabase_mgmt.py`),
suites use it **only** to mark throwaway profiles verified and to
hard-delete throwaway data. Without it, verified-only checks are
skipped and cleanup falls back to client-side deletes/cancels with a
printed warning naming the residue to purge.

Suites never insert real verification submissions or safety reports
(they would notify admins / pollute the review queue) and never touch
real users' rows.

## Profile INSERT guard (resolved)

Suite 03 encodes correct behaviour for the profile INSERT guard. The
privilege-escalation hole it found (password signup inserting
`role_flags=['student','admin']` / `driver_status='verified'`) was fixed
live by `migrations/20261211120000_security_audit_guards.sql`; suite 03
re-run 2026-12-11: 23/23 green, zero residue.
