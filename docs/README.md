# FareShare documentation

Verified against the code at HEAD `b9d0f1c` on 2026-12-11. `AGENT_STATE.md` in the repo root remains the canonical shared agent state — if these docs and `AGENT_STATE.md` disagree, check which is newer and fix the stale one in the same change.

| Document | What it covers |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Stack, routes, schema (18 tables), RLS/guards, RPC catalogue, auth paths incl. Google instant activation, notifications/push pipeline, storage, hosting/DNS, Supabase config, unknowns |
| [RUNBOOK.md](RUNBOOK.md) | Deploy, rollback (honest gap), migration apply, incidents (site down, DB pause, push broken, auth), admin operations, escalation to Taha |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Agent protocol summary (Remy/Dash/Taha), branch/PR/merge gate, standing decisions, schema/auth traps, local dev |
| [assets-proposals/empty-state-doodles.md](assets-proposals/empty-state-doodles.md) | 4 doodle empty-state illustration specs (Gemini-designed) — **proposal only, for Taha's visual gate; not in the app** |

Related existing docs (not duplicated here): `supabase/CLOUDFLARE_DEPLOY.md` (exact wrangler deploy pattern), `supabase/MIGRATION.md` (historical Amplify→Supabase prep; partly superseded by the cutover).

Known stale material flagged inside the docs: root `README.md` is untouched create-next-app boilerplate; parts of `AGENT_STATE.md` (Mechanics/Amplify lines, "known limitations", DNS-pending note) are superseded by its own cutover section and later log entries.
