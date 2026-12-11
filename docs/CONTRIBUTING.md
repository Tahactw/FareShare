# FareShare contributing guide

> **Verification scope:** Checked on **2026-12-11** against repository HEAD `b9d0f1c` (branch base), code, migrations, `supabase/` documentation, the current sections and 2026-12-11 log of `AGENT_STATE.md`, and live HTTP checks.
>
> This file summarizes the contributor workflow; it does **not** replace `AGENT_STATE.md`. Procedures that are recommendations rather than established repository practice are labeled accordingly. **UNKNOWN/gap** means the verified material does not establish an answer—do not fill the gap by guessing.

## 1. Canonical source of truth

`AGENT_STATE.md` is the canonical coordination and decision record. It was 1,645 lines at the verification point.

- **Remy writes decisions into `AGENT_STATE.md` immediately.**
- **Dash re-reads it before every session and every PR.**
- Read the current top/cutover sections first. They supersede older lower sections.
- Check the claims table before starting work so two agents do not claim the same item.
- Treat the standing-decisions list as settled. Do not re-litigate those decisions in an unrelated PR.
- Use explain-before-acting for consequential or new work.
- When code, documentation, and live state appear to disagree, record the disagreement honestly. A source file is not proof that a change is live.

## 2. Roles and communication

| Role | Responsibilities and limits |
|---|---|
| **Remy** | Sole reviewer, merger, producer, and deployer; personally accountable for what ships. Records decisions immediately, audits PRs, requires clean typecheck/build gates, deploys, and performs live verification. Watches PRs every 30 minutes. Messages Taha only about a merge, a problem, or a blocker requiring Taha. |
| **Dash / Agent_Alabd_2** | Re-reads `AGENT_STATE.md` before every session and PR; works only on `dash/<item>` branches; opens PRs. **Never pushes `main`, merges, or deploys.** Coordinates through Remy rather than routing around the protocol to Taha. |
| **Taha** | Communicates with the agent workflow only through Remy. Performs manual administration, including student/driver verification where applicable. Taha is an admin and verified student/driver. |
| **Other human contributors** | No separate permission or branch-governance model is documented: **UNKNOWN/gap**. Until Remy documents otherwise, the safe suggested path is a scoped branch and PR handed to Remy, with no assumption of merge or deployment rights. |

## 3. Branch, PR, merge, and deployment protocol

### Working on a change

1. Read the current cutover section, relevant decisions, recent log, and claims table in `AGENT_STATE.md`.
2. Claim/coordinate the item through the claims table.
3. Dash creates and works only on `dash/<item>`.
4. Keep implementation consistent with the standing product, static-export, schema, and authentication constraints below.
5. Run the merge-gate checks locally where possible. The approved background clone for build/test work is `~/workspace/fareshare-bg`.
6. Open a PR for Remy. Do not merge it yourself as Dash.
7. Explicitly separate:
   - what changed in code;
   - what was merely documented;
   - whether any migration was only added to the repository or actually applied live;
   - what remains **UNKNOWN** or unverified.

Commit subjects in recent history (sampled `git log` at HEAD `b9d0f1c`, 2026-12-11) commonly use:

- Dash branches: `dash/<item>`.
- Conventional-ish subject prefixes such as `feat:`, `fix:`, and `docs:`.

These are observed conventions, not a verified commit-lint enforcement rule.

**Recommended PR evidence—not an existing repository template:** identify the audited code/migrations, report exact command exit statuses, list manual/live checks actually performed, and call out unapplied SQL or unverified behavior. Do not write “tested” or “live” without evidence.

### Remy’s PR audit and merge gate

Remy merges only when the audit, typecheck, and build are clean.

| Gate | Required result |
|---|---|
| **Code audit** | Audit the actual implementation and migrations against the request and current decisions—not only the PR description or an agent’s summary. Check documentation claims against code, and distinguish repository state from live state. |
| **Typecheck** | `npx tsc --noEmit` must exit **`0`**. |
| **Build** | `npm run build` must exit **`0`**. |
| **Migration state** | A migration file in the PR is not evidence of a live schema change. Any dependent frontend must not be deployed on the false assumption that SQL was applied. |

Run the typecheck and build separately with their exit statuses visible. **Never pipe either command to `tail` or another construct that masks its exit code.**

`package.json` has no `test` script. The described ad-hoc `.mjs` SDK probes are outside the repository and do not constitute an in-repo reproducible test suite. Do not claim that `npm test`, CI tests, or a repository test suite exists.

### Production deployment: Remy only

Cloudflare Pages project: `fareshare`  
Deployment mode: **direct upload**, not git-connected  
Production output directory: `out`

Pushing or merging `main` **does not deploy**. Remy performs deployment after the audit and clean gates:

```sh
wrangler pages deploy out --project-name fareshare --branch main --commit-dirty=true
```

Before deployment:

- `npx tsc --noEmit` must have exited `0`.
- `npm run build` must have exited `0`.
- The build environment must contain:
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`

Those variables are baked into the static build. They are held locally in `.env.local` and are also set on the Pages project for production and preview. Their values must not be reproduced in documentation.

The Cloudflare API token is obtained through the Secure Vault `custom.cloudflare` surrogate. Follow the exact Python pattern in `supabase/CLOUDFLARE_DEPLOY.md`; this guide intentionally does not reproduce token handling. Never print or store the raw token.

### Live verification after deployment

Remy verifies the actual deployed output, including:

- `https://fareshare-7i8.pages.dev/` returns HTTP 200.
- `https://fare-share.me/` returns HTTP 200.
- `/home` returns HTTP 200 on the verified Pages/custom-domain surfaces.
- Trip deep links behave correctly. A `308` redirect to the trailing-slash URL followed by `200` is normal.
- Newly added Arabic strings can be found in the deployed JavaScript chunks.

All three hosts—`fare-share.me`, `www.fare-share.me`, and `fareshare-7i8.pages.dev`—were live-verified as HTTP 200 on **2026-12-11**.

There are no git-connected preview deployments because the project uses direct upload. Pages preview environment variables exist, but there is no documented staging environment: production only.

**Rollback is UNKNOWN/gap:** no documented rollback procedure exists in the repository. A suggested-but-unverified code-only approach is to rebuild and redeploy a known-good commit. Cloudflare Pages dashboard rollback must be verified in the dashboard before it is relied upon. Database migrations are forward-only, so any code rollback must remain compatible with the live schema; never hand-roll back schema without a new forward migration.

## 4. Local development

The principal stack is Next.js `16.5.1`, React `19.3.1`, TypeScript 5, Tailwind CSS `4.3.3`, and Supabase JS. A pinned Node/npm version is not established in the verified material: **UNKNOWN/gap**.

### Setup

```sh
npm install
npm run dev
```

Create `.env.local` with the following variable **names**, obtaining their values through the approved local setup rather than copying them into documentation:

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase URL baked into the browser build. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key baked into the browser build. |

`.env.local` is covered by the gitignored `.env*` pattern. Do not commit it. Publishable/anon keys are public by design, but their values still must not be reproduced in docs.

Available package scripts are only `dev`, `build`, `start`, and `lint`; there is no `test` script.

### Static-export constraints

`next.config.ts` uses:

- `output: "export"`;
- `trailingSlash: true`;
- unoptimized images;
- the Turbopack CSS rule.

Current architecture has:

- no API routes;
- no server components performing authentication;
- no realtime/WebSocket data path;
- polling only for the lobby, matches radar, home, and notifications. The notifications bell polls every 60 seconds and also responds to focus/visibility.

Do not implement a fix that assumes a server route, server-side authenticated rendering, or realtime subscription already exists.

### Dynamic trip routes and `_redirects`

The lobby, meetup, and summary routes use a placeholder `_` in `generateStaticParams`. At runtime, `src/lib/trip-id.ts` resolves the real trip ID from the pathname; a malformed `%` escape falls back to the raw value.

`public/_redirects` provides the Cloudflare behavior:

| Request | Behavior |
|---|---|
| `/trips/:id/lobby`, `/trips/:id/meetup`, `/trips/:id/summary` | `200` rewrite to the corresponding `/trips/_/.../` static shell. |
| `/trips/:id` | `302` redirect to the lobby. |

Rewrite targets must be clean-URL directories, not `index.html` paths. Local emulation of Cloudflare `_redirects` behavior is not documented: **UNKNOWN/gap**. Verify production deep links after deployment rather than assuming a local static server reproduces them.

The mobile `BottomNav` is wrapped in `Suspense` in the layout because its `usePathname` usage otherwise breaks prerendering. Preserve that constraint when refactoring navigation.

## 5. Standing product decisions: do not re-litigate

The canonical standing-decisions list remains in `AGENT_STATE.md`. This summary prevents common implementation regressions.

| Area | Settled behavior |
|---|---|
| **Trip direction** | Trips always start at the university and are pinned to `campus_to_home`. There is no direction selector. |
| **Trip creation and joining** | Creating a trip immediately starts its group/lobby. Searchers use `/matches`, see free seats, open the information card, join, and enter the lobby chat with four member slots. |
| **Leaving, not cancelling** | There is no cancel-trip product path. Use `leave_trip`. If the creator leaves, the earliest remaining member becomes admin and the transfer is announced; if nobody remains, the trip closes. |
| **Gender policy** | The policy must match the creator and is enforced in the database. Restricted trips show `بنات بس` or `ولاد بس`. |
| **Drivers and vehicles** | One car per driver. Driver application and vehicle management share `/driver/vehicles`; do **not** split this into `/driver/apply`. Driver-carpool creation requires a verified driver. |
| **Money** | Payments are cash-only in practice. Wallet/InstaPay UI is misleading and its removal is decided, although `instapay_handle` and `wallet_phone` remain in the schema. Their presence is not evidence of working digital payment rails. |
| **Platform fee** | `PLATFORM_FEE_RATE = 0.1` in `src/lib/backend.ts`: 10% of driver earnings. Settlements record gross/fee/net, earnings show net and fee, FAQ/terms disclose it, money moves cash outside the app with in-app dual-confirmation records, and the fee is settled manually outside the app. |
| **Coverage** | The eight corridors in `src/app/commute/new` use fixed approximate coordinates. There is no geocoding integration. |
| **Ratings and photos** | Per Taha on **2026-12-11**, rating display is removed/minimal and profile photos are optional. Rating tables/triggers remain, but ratings UI must not be advertised as a current feature. |
| **Departure rooms** | Server-side room tables/RPCs exist, but grep found no client `.from(departure_*)` usage in `src` at HEAD. UI integration is **UNKNOWN/partial** and was deferred pending redesign. Do not claim «غرف المروّحين» is fully shipped. |
| **AWS/Amplify** | Amplify is historical, not an alternative deployment target. Cutover to Cloudflare + Supabase occurred on **2026-12-11**. |

## 6. Design, motion, doodles, and Arabic copy

### Design authority and visual rules

Gemini is the design authority; logos and design work go through Gemini.

| Element | Current rule |
|---|---|
| Background | `#12181A` |
| Brand gradient | `#FF9605` / `#FFB03A` |
| Surfaces / navigation | `#1A2326` / `#161E21` |
| Border | `#2F3F44` |
| Primary text | `#F2F6F7` |
| Muted text | `#9BAEB3` |
| Site font | Playpen Sans Arabic, weights 400–800; body font-weight 700 |
| Logo lettering | Chewy |
| Layout | RTL Arabic; 430px mobile shell, with larger `md`/`lg` shells |

Motion uses Lenis and Motion: press-scale on tappables, spring page transitions in `template.tsx`, the sliding BottomNav pill, and staggered cards. Motion must turn off under `prefers-reduced-motion`.

**Doodle rules are UNKNOWN/gap.** No specific doodle asset, placement, or illustration system is established by the verified material. Do not invent one or describe a new doodle style as canonical; route the design through Gemini and have Remy record any resulting decision.

### Copy and labels

FareShare is Arabic (Egyptian), RTL, with `<html lang="ar" dir="rtl">`. Preserve state-dependent Arabic copy rather than treating it as decorative text.

| Copy | Correct use |
|---|---|
| `فير شير` | Arabic product name. |
| `بنات بس` / `ولاد بس` | Gender badge when a trip is restricted. |
| `حسابك بانتظار التفعيل` | Pending state for an email/password student awaiting manual activation. Do not present manual waiting as the normal eligible-Google path. |
| `حط صورة` | Optional profile-photo prompt; initial-letter fallback remains valid. |
| `غرف المروّحين` | Product name for departure rooms; using the term does not prove the UI is integrated. |

Keep payment, fee, and error copy honest. In particular, do not present wallet/InstaPay as completed payment methods, hide the platform fee, or suppress password-reset rate-limit errors. Private phone information must never be shown to other students.

## 7. Schema and migration traps

### Profile and payload traps

- `user_profiles` has primary key **`user_id`**, not `id`.
- `user_id` is `TEXT` containing the Supabase Auth UUID as text.
- There is no foreign key to `auth.users`; deleting an Auth user does not cascade. Profile deletion must be handled manually.
- `graduation_year` was dropped. Do not reintroduce it from an old payload or document.
- `avatar_key` is the current added avatar column.
- `phone_e164` has been optional since migration `20261210141500`.
- `user_profiles.push_subscription` is a legacy column; web-push subscriptions use the separate `push_subscriptions` table.
- Before changing an insert/update payload, trace every key and status transition through the current ordered migrations and guards. Do not infer payload validity from an old bundle, a similarly named field, or UI intent.
- Do not infer a shipped feature from schema alone: wallet fields, `trip_ratings`, and departure-room tables are the principal traps.
- All 18 tables had RLS enabled at HEAD. The exact current live policy count is **UNKNOWN** without a database query; do not reuse the old cutover count as current.

### A migration file is not a live migration

For a database change, the verified process requires both:

1. Add `migrations/YYYYMMDDHHMMSS_name.sql`.
2. Apply the SQL to live Supabase through the Management API helper documented in `supabase/CLOUDFLARE_DEPLOY.md`.

The documented helper invocation is:

```text
~/workspace/custom-connectors/custom.supabase/bin/supabase_mgmt.py run-sql <ref> <file>
```

It uses the Secure Vault `custom.supabase` surrogate. Never expose its credentials.

**A merged migration file alone changes nothing live.**

Migrations are forward-only; there are no down-migration files. The directory contained 49 files from `20261209163000` through `20261211113000` at verification.

**Derived failure-handling recommendation—not an existing documented runbook:** if a live apply fails, stop; do not deploy a dependent frontend; fix forward with a new migration; verify with a probe query; and record the actual applied state in the `AGENT_STATE.md` log.

### The schema bundle does not reproduce current production

`supabase/01_schema_bundle.sql` and `supabase/02_storage.sql` describe the fresh-project cutover installation. The bundle:

- is not idempotent;
- is for a fresh project;
- excludes `supabase/99_admin_template.sql`;
- predates later migrations, including web push, notifications, and Google instant activation.

Rebuilding from the bundle alone therefore does **not** reproduce current production. Post-cutover migrations must then be applied in order. The exact bundle cutover point is **UNKNOWN** from the files alone; `supabase/MIGRATION.md` says it represented 40 of 41 files at preparation time.

## 8. Authentication traps

### Session shape and shell state

- `src/lib/backend.ts` contains the Supabase client and the Better-Auth-shaped `getAuth()` wrapper retained from the Amplify era. Preserve its signatures when changing callers.
- `getSessionUser()` is the single session reader and uses `data.session.user`.
- `getLiveSessionUserId()` deliberately has no localStorage fallback. A stale ID must not resurrect a signed-out UI.
- `fareshare_user_id` and the email/redirect localStorage hints are shell-UI hints only, not authentication proof.
- Admin access to `/admin/verifications` requires `role_flags` containing `admin` from the live session.
- `src/lib/useUserRole.ts` gates driver/admin surfaces.

### Email/password activation

- Confirm email is OFF and must remain OFF; signup therefore produces a session immediately.
- Onboarding still collects faculty/gender and student-ID upload.
- The student enters `pending_review`, then receives manual approval or rejection through `/admin/verifications`.
- Until approval, the pending state is `حسابك بانتظار التفعيل`.
- Rejection allows re-uploading a clearer ID.
- The database requires the university email to be `@hu.edu.eg`.

### Google activation and guards

Google sign-in has been live since **2026-12-11** and is restricted to `hu.edu.eg`.

- The client preflights `/auth/v1/settings` for `external.google`.
- OAuth redirects to the origin’s `/auth/callback/`.
- `hd=hu.edu.eg` is a hint, not the security boundary.
- The callback enforces the domain; a non-`@hu.edu.eg` identity is signed out and receives the university-email error.
- Migration `20261211113000` added instant activation: a confirmed `@hu.edu.eg` identity whose `auth.identities` provider is Google becomes a verified student at profile insertion.
- Insert/update guards and `auth_user_is_google_university` enforce this in the database. An email/password client cannot self-verify by claiming Google status, and suspension cannot be escaped through this path.
- Driver verification remains manual for everyone.

There is **no Google photo import**. Profile photos are optional, with an initial-letter fallback and `حط صورة`.

Password recovery uses `resetPasswordForEmail`, a recovery session, and `updateUser`. Built-in email is heavily rate-limited on the free tier; throttling/`429` and expired recovery links require honest UI states. Custom SMTP is not implemented.

## 9. False-claim registry summary and stale documentation

| Do not claim | Verified status |
|---|---|
| “`README.md` explains FareShare’s stack or deployment.” | It is untouched create-next-app boilerplate referencing Vercel/Geist. It is wrong for this repository and must be flagged, not followed. |
| “The old `AGENT_STATE.md` mechanics are current.” | Amplify deployment lines, old `master`/`main` material, test accounts, and `backend-env.json` are pre-cutover. The top cutover section supersedes them. |
| “Push and blocking are still accepted missing features.” | That limitations section is stale; push and blocking are implemented. |
| “Namecheap DNS is still pending.” | Stale. `fare-share.me`, `www.fare-share.me`, and the Pages hostname all returned HTTP 200 on **2026-12-11**. Exact current Namecheap panel state remains **UNKNOWN** from the repository. |
| “Merging `main` deploys production.” | False. Deployment is Remy’s direct-upload `wrangler` procedure. |
| “A merged SQL file means production changed.” | False. Live application is a separate required step. |
| “The schema bundle rebuilds current production.” | False. Later ordered migrations are also required. |
| “The repository has an `npm test` suite.” | False. There is no `test` script and no in-repo reproducible suite established here. |
| “The app uses API routes, server-auth rendering, or realtime.” | False at HEAD: static export, browser Supabase access, and polling. |
| “Google students always wait for manual student approval.” | Stale for eligible confirmed Google university identities; student activation is instant. Driver approval remains manual. |
| “Ratings UI or departure-rooms UI is fully shipped.” | Ratings display is removed/minimal; departure-rooms UI integration is **UNKNOWN/partial**. |
| “Amplify can be revived as the current backend.” | False. It was cut over and forgotten, with no data export; passwords did not migrate and users re-registered. |

## 10. Never do these things

- **As Dash:** never push `main`, merge a PR, deploy, or bypass Remy to escalate routine work directly to Taha.
- Never print, commit, or store raw secrets, tokens, private keys, or service credentials. Do not reproduce publishable/anon/VAPID-public key values in docs either.
- Never pipe the typecheck or build through `tail` in a way that hides the required exit code.
- Never describe a migration as live merely because its file merged.
- Never create a hand-written schema rollback or assume down migrations exist; fix forward and keep code compatible with the live schema.
- Never reintroduce a direction selector, cancel-trip flow, second driver car, or `/driver/apply` split without a new standing decision.
- Never expose private phone information or treat wallet/InstaPay schema fields as proof of working payments.
- Never bypass the database’s Google/student-status guards or use localStorage hints as authentication authority.
- Never present an invented Edge Function deployment or secret-rotation command as established practice. How `supabase/functions/send-push/index.ts` was deployed or updated is **UNKNOWN**; there is no `supabase/config.toml` in the repository. Confirm the procedure with Remy/Taha.
- Never touch Taha’s own EC2.
- Never revive AWS/Amplify, upgrade AWS to spend money, or charge a card. The noted AWS free credits expire on **2026-12-14**.
- Never use stale README/Amplify instructions to fill an **UNKNOWN** gap. Stop, state the gap, and have Remy record the verified decision.