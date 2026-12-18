# FareShare Production Runbook

**Document:** `docs/RUNBOOK.md`  
**Audience:** Remy, Dash (`Agent_Alabd_2`), and Taha  
**Verified baseline:** 2026-12-11, repository HEAD `b9d0f1c` (`base` branch), including code, migrations, `supabase/` documentation, the current sections and 2026-12-11 log of `AGENT_STATE.md`, and live HTTP checks at approximately 11:1x EET.

### Status language

- **Verified:** Directly established at the baseline above.
- **Derived:** Operational guidance inferred from verified behavior; it is not a claim that automation or a documented procedure already exists.
- **UNVERIFIED:** Plausible, but not confirmed in this repository or environment.
- **UNKNOWN/GAP:** Not established by the available evidence. Do not fill the gap by invention.

Never print or commit secret values, API tokens, service-role credentials, VAPID private material, push subscription keys, or signed document URLs. Publishable/anon/VAPID-public keys are public by design, but their values are still intentionally omitted here.

---

## 1. Production reference

| Component | Verified production state |
|---|---|
| Hosting | Cloudflare Pages project `fareshare`, **direct-upload**, not git-connected |
| Pages URL | `https://fareshare-7i8.pages.dev` |
| Custom domains | `https://fare-share.me` and `https://www.fare-share.me` |
| Live check | All three hosts returned HTTP 200 on 2026-12-11; DNS has landed |
| Deployment trigger | Pushing `main` does **not** deploy. Remy deploys manually with Wrangler |
| Application build | Next.js static export, `output: "export"`, `trailingSlash: true`; deployment artifact is `out/` |
| Backend | Supabase free-tier project, ref `oqcmbdizureyoauiyxry` |
| Supabase URL | `https://oqcmbdizureyoauiyxry.supabase.co` |
| Database baseline | 18 tables, RLS enabled on all 18; 49 forward-only migration files from `20261209163000` through `20261211113000` |
| Environments | Production only. Pages has production and preview environment-variable settings, but direct-upload means there are no git-connected preview deployments |
| Monitoring/backups | No monitoring or alerting was found in the repo. Backup/restore procedure is **UNKNOWN/GAP** |

The `AGENT_STATE.md` note saying Namecheap DNS is pending is **stale**. Its pre-cutover Amplify mechanics, `master`-to-`main` material, test-account material, `backend-env.json` references, and its “Known-accepted limitations” section (push/blocking are now implemented) are also stale; the cutover sections at the top supersede them. `README.md` remains create-next-app boilerplate and is not an operational source of truth.

---

## 2. Golden rules

### Ownership and agent protocol — Verified

- [ ] **Taha communicates only with Remy.** Remy records decisions in `AGENT_STATE.md` immediately.
- [ ] **Dash re-reads `AGENT_STATE.md` before every session and PR**, works only on `dash/<item>` branches, opens PRs, and never pushes `main`, merges, or deploys.
- [ ] **Remy is the sole reviewer, merger, and production deployer.** Remy is personally accountable for production.
- [ ] Remy merges only after audit, TypeScript checking, and build are clean, then deploys and live-verifies.
- [ ] Use the `AGENT_STATE.md` claims table to prevent collisions. Do not re-litigate its standing decisions.
- [ ] Explain before consequential or novel actions.
- [ ] Remy watches PRs every 30 minutes and messages Taha only about a merge, a problem, or a Taha-blocker.

### Production safety — Verified unless marked otherwise

1. **Never treat a git push as a deployment.**
2. **Never pipe TypeScript or build output through `tail` or another pipe that can mask the exit status.** Require explicit exit code `0`.
3. **A merged migration file changes nothing live by itself.** Live SQL application is a separate required step.
4. **Database changes are forward-only.** There are no down migrations. Do not hand-roll schema backward.
5. **Code rollback must remain compatible with the current live schema.**
6. Use Secure Vault surrogates:
   - Cloudflare: `custom.cloudflare`
   - Supabase Management API: `custom.supabase`
   
   Do not paste raw credentials into shells, logs, PRs, screenshots, or this document.
7. Build-time public environment variables are baked into the static JavaScript:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   
   Local builds use gitignored `.env.local`; both are also set on the Pages project for production and preview. **Derived:** changing a Pages environment-variable setting does not alter an already-built `out/`; rebuild and redeploy.
8. Do not delete `.github/workflows/keepalive.yml`.
9. There is no `test` script in `package.json`. Do not claim an automated repo test suite exists. The approved background clone for build/test work is `~/workspace/fareshare-bg`.
10. Never touch Taha’s own EC2 instance. AWS free credits expire on **2026-12-14**; never upgrade AWS or charge a card to preserve the retired Amplify setup.

---

## 3. Deploy step by step

### 3.1 Preconditions

**Verified process with derived bookkeeping checks.**

- [ ] Remy is performing the deployment; Dash is not.
- [ ] The intended commit has been audited, reviewed, and merged by Remy.
- [ ] The relevant decisions and current state in `AGENT_STATE.md` have been re-read.
- [ ] Any required live migration has already been applied and verified according to [Section 5](#5-database-migration-apply).
- [ ] Local `.env.local` contains the required build-time variables. Confirm presence without printing values.
- [ ] The Cloudflare credential is available only through the Secure Vault `custom.cloudflare` surrogate.
- [ ] The release-specific Arabic string or strings that will be checked in deployed JavaScript have been identified, if the release adds new copy.

### 3.2 Type-check — Verified

Run standalone:

```sh
npx tsc --noEmit
```

- [ ] Confirm explicit exit code **`0`**.
- [ ] Stop on any nonzero exit. Do not deploy.
- [ ] Do not pipe this command through `tail`.

### 3.3 Build — Verified

Run standalone:

```sh
npm run build
```

- [ ] Confirm explicit exit code **`0`**.
- [ ] Stop on any nonzero exit. Do not deploy.
- [ ] Do not pipe this command through `tail`.
- [ ] Confirm the static export produced the `out/` deployment artifact.

### 3.4 Deploy with Wrangler — Verified

Follow the exact Secure Vault/Python surrogate invocation pattern in `supabase/CLOUDFLARE_DEPLOY.md`, using `custom.cloudflare`. That document is authoritative for credential handling; do not copy or improvise raw-token handling.

The deploy command invoked through that pattern is:

```sh
wrangler pages deploy out --project-name fareshare --branch main --commit-dirty=true
```

- [ ] Deploy the same audited `out/` produced by the successful build.
- [ ] Do not treat a Wrangler success message as completion of live verification.
- [ ] **Derived:** record the deployed commit, deployment time, and any associated migration filenames in the `AGENT_STATE.md` log.

### 3.5 Live-verification checklist — Verified requirements

Check redirects rather than rejecting a response solely because the first response is a redirect.

- [ ] `https://fareshare-7i8.pages.dev/` returns HTTP 200.
- [ ] `https://fare-share.me/` returns HTTP 200.
- [ ] `https://www.fare-share.me/` returns HTTP 200.
- [ ] `/home` returns HTTP 200 on the Pages host and `fare-share.me`.
- [ ] HTTP-check `/` and `/home`, not only the deployment dashboard.
- [ ] Inspect/grep deployed JavaScript chunks for the release’s new Arabic strings. If they are absent, suspect a stale or incorrect build/deployment rather than declaring success.
- [ ] Verify trip deep links for lobby, meetup, and summary:
  - `/trips/<id>/lobby`
  - `/trips/<id>/meetup`
  - `/trips/<id>/summary`
- [ ] Verify `/trips/<id>` redirects to the lobby.
- [ ] Confirm deep links finish at a usable HTTP 200 page after rewrites and trailing-slash redirects.

A `308` followed by the trailing-slash URL and then `200` is normal. The dynamic trip pages use the placeholder static shell, Cloudflare rewrites in `public/_redirects`, and client-side trip-ID resolution. Rewrite targets must be clean-URL directories, not `index.html`.

If verification fails, stop the release and use the relevant incident tree below. Do not keep redeploying unchanged output hoping for a different result.

---

## 4. Rollback

### Verified gap

**No documented rollback procedure exists in the repository.** Cloudflare Pages retains previous deployments, but dashboard-based rollback is **UNVERIFIED** in this repository and must be checked in the dashboard before the team relies on it.

Database migrations are forward-only. A frontend rollback does not reverse a migration.

### Derived rollback runbook

- [ ] Stop further deployments and record the failing commit, deployment time, symptoms, and any recently applied migration.
- [ ] Determine whether the fault is frontend/static hosting, backend data/auth, or schema compatibility. Do not roll back frontend code for a database-only outage without investigating.
- [ ] Identify the last known-good commit whose code is compatible with the **current live schema**.

#### Option A: Redeploy a known-good build — Derived from verified deployment mechanics

- [ ] Check out the known-good commit.
- [ ] Run `npx tsc --noEmit` and require exit code `0`.
- [ ] Run `npm run build` and require exit code `0`.
- [ ] Deploy using the same Secure Vault/Wrangler procedure in Section 3.
- [ ] Run the complete live-verification checklist.
- [ ] Record the rollback deployment and compatibility assumptions in `AGENT_STATE.md`.

#### Option B: Pages dashboard rollback — UNVERIFIED

- [ ] Verify the current Pages dashboard actually exposes rollback to a prior deployment before using this option in an incident.
- [ ] If used, live-verify all hosts and deep links afterward.
- [ ] Document the verified dashboard steps afterward; until then, do not present them as established repo procedure.

#### Schema caution

- [ ] Never restore old schema by hand as part of a code rollback.
- [ ] If a migration caused the problem, fix forward with a new migration and verify it with a probe.
- [ ] If old frontend code is incompatible with the newer schema, redeploying it may prolong the outage. Keep it undeployed until compatibility is established.

---

## 5. Database migration apply

### 5.1 Standard process — Verified

- [ ] Create a new forward migration named:

  ```text
  migrations/YYYYMMDDHHMMSS_name.sql
  ```

- [ ] Do not create or rely on a down migration.
- [ ] Review whether the current frontend and a possible previous-frontend rollback remain compatible with the change.
- [ ] Apply the SQL to the **live Supabase project** through the Management API helper. Use Secure Vault `custom.supabase` and the invocation documented in `supabase/CLOUDFLARE_DEPLOY.md`.

The documented helper interface is:

```text
~/workspace/custom-connectors/custom.supabase/bin/supabase_mgmt.py run-sql <ref> <file>
```

The current project ref is `oqcmbdizureyoauiyxry`. Do not expose the credential used by the helper.

- [ ] Remember: merging the migration file without this live application changes **nothing** in production.
- [ ] Verify the resulting live state with a probe query appropriate to the change.
- [ ] Record the migration filename and its applied state in the `AGENT_STATE.md` log.

### 5.2 Probe and ordering — Derived operational detail

A probe should check the actual object or behavior introduced by the migration, not merely that the file exists. Examples of probe targets include the intended table/column, policy behavior, trigger, or RPC behavior. No universal probe SQL is established; write it for the specific migration.

| Situation | Required order |
|---|---|
| Frontend depends on a new database object or behavior | Apply migration → verify live probe → deploy frontend |
| Migration application fails | Stop; do **not** deploy the dependent frontend |
| Frontend-only change | Normal audit/type-check/build/deploy process |
| Database already changed and frontend must be rolled back | Confirm old frontend compatibility first |
| Live behavior still fails after file merge | Check whether the migration was actually applied live and whether RLS/triggers match expectations |

### 5.3 Bundle warning — Verified

Do not use `supabase/01_schema_bundle.sql` as a production reset or assume it reconstructs current production:

- The bundle is for a fresh project, is not idempotent, and predates later migrations.
- `supabase/02_storage.sql` installs storage policies.
- `supabase/99_admin_template.sql` is excluded from the bundle and is for admin bootstrap.
- Web push, notifications, Google instant activation, and other later changes exist only in post-cutover migrations.
- Rebuilding requires the bundle followed by post-cutover migrations in order.
- The exact bundle cutover point is **UNKNOWN** from the files alone. `supabase/MIGRATION.md` says the bundle represented 40 of 41 files at preparation time.

A tested backup/restore or full-production-reconstruction procedure is **UNKNOWN/GAP**.

---

## 6. Edge Function and secrets: `send-push`

### 6.1 Verified architecture

- Source: `supabase/functions/send-push/index.ts`
- Runtime/libraries: Deno, `npm:web-push`, and a service-role Supabase client.
- Database triggers call `notify_push()`, which is `SECURITY DEFINER`, fire-and-forget, and asynchronous through `pg_net`.
- `notify_push()` writes notification inbox rows and dispatches an HTTP request to the Edge Function.
- Push failures are swallowed and never roll back the caller’s database transaction. A successful join/message/status change therefore does not prove push delivery.
- The Edge Function:
  - accepts POST only;
  - returns `401` for a bad `x-push-secret`;
  - sends with six-hour TTL and high urgency;
  - deletes dead subscriptions on `404`/`410`;
  - returns `{sent, pruned}`.
- Secret/public-key placement:
  - Edge secret name: `PUSH_WEBHOOK_SECRET`
  - Supabase Vault mirror: `push_webhook_secret`
  - VAPID private key and subject: Edge secrets only
  - VAPID public key source: `src/lib/push.ts`, value intentionally omitted here
- The webhook secret was created out of band and was never committed.

### 6.2 UNKNOWN/GAP

At the verified baseline:

- There is no `supabase/config.toml` in the repo.
- How `send-push` was originally deployed or subsequently updated is **UNKNOWN**: dashboard versus CLI is not established.
- Edge Function secret rotation is **UNKNOWN/GAP**.
- Exact dashboard log-access and redeployment steps are **UNVERIFIED**.

Remy and Taha must confirm these procedures before an Edge Function update or rotation. Do not invent CLI deployment or secret-setting commands as established practice.

### 6.3 Subscription renewal reminders (issue #937)

- Migration `20261218070000_subscription_renewal_reminders.sql` adds the dedupe table `subscription_renewal_reminders` and `send_subscription_renewal_reminders()`, which sends inbox + push through `notify_push()` at 10, 3, and 1 Cairo calendar days left in the paid month (most urgent only per run, once per threshold per cycle; suppressed when already renewed or a cancellation/refund is in flight).
- Scheduling is pg_cron inside the database, daily 07:17 UTC, chosen over an Edge Function or GitHub Actions workflow because it needs no new secret and no anon-callable RPC. The migration's scheduling block is guarded: if pg_cron is unavailable it raises a NOTICE and leaves the sender ready to schedule by hand — after applying, confirm the job exists (`SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'fareshare-subscription-renewal-reminders';`) before calling reminders live.
- Limits: jobs do not run while a free project is paused; a missed day is caught up by the most-urgent-threshold rule on the next run; push delivery itself still depends on `send-push` above.

### Derived change safeguards

- [ ] Confirm the current deployment method before changing the function.
- [ ] Do not print Edge environment values, Vault values, VAPID private material, or service-role credentials.
- [ ] Treat webhook-secret rotation as a coordinated change: a mismatch between Vault and the Edge secret produces `401`.
- [ ] Verify both notification inbox creation and actual push delivery after an authorized change.
- [ ] Record the confirmed deploy/rotation procedure in `AGENT_STATE.md` and then update this runbook.

---

## 7. Incident response

The decision trees below are **Derived runbook guidance** built from the verified behaviors cited in each section.

### 7.1 Initial triage for every incident

- [ ] Record date/time, affected URL/route, reporter, last deployed commit, and recently applied migration filenames.
- [ ] Preserve sanitized errors and status codes. Do not attach tokens, signed verification-document URLs, push endpoints/keys, or student documents.
- [ ] Compare the custom domain with `fareshare-7i8.pages.dev` before changing DNS or application code.
- [ ] Check whether the problem follows the last deployment, a migration, an auth change, or no known change.
- [ ] Remy owns production actions and records consequential decisions. Dash investigates through a `dash/<item>` branch and PR.

---

### 7.2 Site down: isolate DNS/custom domain versus Pages

| Observation | Isolation and next action |
|---|---|
| `fareshare-7i8.pages.dev` is 200, but `fare-share.me` or `www.fare-share.me` fails | Application deployment is reachable. Investigate the custom-domain/DNS/TLS path rather than redeploying blindly. Escalate Namecheap work to Taha |
| Pages host also fails | Check Cloudflare status, Pages dashboard deployments, and the last deploy commit |
| Root loads but `/home` fails | Check `/` and `/home` independently and compare with the last good deployment |
| Root and `/home` load, but trip deep links fail | Inspect `public/_redirects`, clean-URL rewrite targets, and trailing-slash behavior |
| Failure began immediately after a deployment | Redeploy a compatible known-good build using Section 4 while continuing diagnosis |
| Both hosts return 200 but users report an old release | Check deployed chunk contents first, then use the stale service-worker tree in Section 7.8 |

Expected DNS documented in `supabase/CLOUDFLARE_DEPLOY.md`:

- Namecheap `ALIAS @ -> fareshare-7i8.pages.dev`
- `CNAME www -> fareshare-7i8.pages.dev`
- Old Amplify records removed

HTTPS is automatic through Cloudflare. The exact current Namecheap panel state is **UNKNOWN** from the repo. Do not resurrect the stale “DNS pending” note.

---

### 7.3 App loads, but data or auth fails

- [ ] **Check Supabase pause state.** The free project can pause after approximately one week idle.
- [ ] Inspect `.github/workflows/keepalive.yml` run history. Its schedule is:

  ```text
  17 5 */2 * *
  ```

  It also supports `workflow_dispatch` and pings `/auth/v1/health` with a publishable apikey header. Do not delete the workflow or print the apikey.
- [ ] Check the Supabase auth health endpoint without exposing credentials.
- [ ] If the project is paused, Taha or Remy must use the Supabase dashboard to restore it. The exact free-tier pause/restore procedure is **UNKNOWN** from the repo.
- [ ] **Check build-time environment configuration by variable name, not value.** Incorrect baked Supabase settings require a rebuild with the correct `.env.local` and a redeployment.
- [ ] **Check live migration state.** A merged file does not prove application. Run a targeted probe and apply through the Management API helper if it was missed.
- [ ] Consider RLS or guard behavior when a migration was recently applied. All 18 tables have RLS enabled; the exact current live policy count is **UNKNOWN** without a database query.
- [ ] If the frontend was deployed before a required migration, stop dependent releases and complete the migration process rather than weakening client-side or RLS checks.

No repo monitoring or alert will necessarily detect these failures automatically.

---

### 7.4 Google auth broken

Verified production configuration:

- Google provider has been live since **2026-12-11**.
- Site URL: `https://fare-share.me`
- Redirect allowlist:
  - `https://fare-share.me/**`
  - `https://*.pages.dev/**`
- The client preflights `/auth/v1/settings` for `external.google`.
- OAuth uses provider `google`, `redirectTo` set to the current origin’s `/auth/callback/`, an `hd=hu.edu.eg` hint, and `prompt=select_account`.

Derived diagnosis:

- [ ] Confirm Google remains enabled and the settings preflight succeeds.
- [ ] Check the Site URL and redirect allowlist exactly, including the callback’s trailing slash.
- [ ] Do not treat `hd=hu.edu.eg` as the security boundary. The callback and database enforce eligibility.
- [ ] A non-`@hu.edu.eg` Google account is expected to have its push subscription released, be signed out, and receive `error=university_email`.
- [ ] A Google user with no profile goes to `/onboarding`; an existing profile goes to the saved redirect or `/home`.
- [ ] If an eligible Google user is unexpectedly stuck pending student activation, verify that migration `20261211113000` and its guards/helper functions are live.

Instant activation applies only to a confirmed Google `@hu.edu.eg` identity. It does not allow an email/password account to self-verify through a client claim, and it cannot escape suspension. A one-time catch-up verified pre-existing eligible Google profiles. Driver verification remains manual for everyone.

For email/password incidents, confirm-email must remain **OFF**; enabling it is not an established fix.

---

### 7.5 Password-reset throttling or recovery failure

- [ ] Distinguish an expired recovery link from a mail-delivery problem. An expired link currently ends in an honest dead-end.
- [ ] Check for throttling/`429`. Supabase’s built-in email is heavily rate-limited on the free tier, and password reset may throttle.
- [ ] Do not misrepresent a throttled email as a successful delivery.
- [ ] **Derived:** avoid automated retry storms that worsen throttling.
- [ ] Custom SMTP is **not configured**. Resend free tier is only a possible future option, not an available production fallback.
- [ ] Do not turn confirm-email on or bypass recovery-session handling as an incident workaround.

---

### 7.6 Push notifications broken

First confirm that the event is expected to notify. Verified events include participant joins/group full/rejoin, participant leaving to the creator, admin transfer, trip messages, student activation/rejection, and new pending verification to admins. Trip-message push is throttled to at most one per two quiet minutes, and chat inbox rows coalesce to one unread row per user and trip.

#### Decision tree

1. **Check for the actual notification inbox row, not only the bell UI.** The bell polls every 60 seconds.

   - **No inbox row:** investigate the database trigger, `notify_push()`, and whether the relevant migrations were applied live. Do not start by blaming the browser.
   - **Inbox row exists, but no device push:** the inbox side ran. Investigate asynchronous dispatch, `pg_net`, Edge Function, VAPID/secrets, subscription state, service worker, and browser/client state.

2. **Check subscription and client state.**

   - [ ] Confirm a `push_subscriptions` row exists for the intended user. Do not print its endpoint, `p256dh`, or `auth` values; the endpoint plus keys is a capability.
   - [ ] Check browser permission and the state exposed by `src/lib/push.ts`: loading, unsupported, iOS-needs-install, default, subscribed, unsubscribed, or denied.
   - [ ] On iOS, push requires an installed PWA on iOS 16.4 or later.
   - [ ] `enablePush` must be initiated from a user gesture.
   - [ ] On a shared browser, `claim_push_subscription` can reassign an endpoint between accounts.
   - [ ] Sign-out releases the subscription on a best-effort basis with a 1.5-second timeout; a stale row may therefore be relevant.

3. **Check downstream dispatch.**

   - [ ] A Vault/Edge webhook-secret mismatch produces `401`.
   - [ ] Edge Function log access is through a procedure currently **UNVERIFIED**; confirm with Remy/Taha rather than inventing commands.
   - [ ] Dead subscriptions are pruned on `404`/`410`; use `{sent, pruned}` in authorized logs/results to distinguish delivery from cleanup.
   - [ ] Remember that `notify_push()` failures are swallowed, so the original user transaction can succeed while dispatch fails.

4. **Check the service worker.**

   - [ ] Baseline worker: `public/sw.js`, version `fs-sw-v2`.
   - [ ] It displays RTL Arabic notifications, handles notification clicks by focusing/navigating or opening a window, and attempts re-subscription on `pushsubscriptionchange`.

No authorized end-to-end test-push command is documented; that procedure is **UNKNOWN/GAP**.

---

### 7.7 Bad or partially understood migration

- [ ] **Stop.** Do not deploy frontend code that depends on the failed migration.
- [ ] Record the migration filename, sanitized error, helper result, and whether any dependent frontend was already live.
- [ ] Probe the live schema to establish actual state. Transaction/partial-application behavior for every possible failing migration is **UNKNOWN**; do not assume either full success or full rollback.
- [ ] Do not rerun the non-idempotent schema bundle against production.
- [ ] Do not create an improvised down migration or hand-edit schema backward.
- [ ] Create a new forward migration that fixes the established live state.
- [ ] Apply it through the Management API helper.
- [ ] Verify with a targeted probe.
- [ ] Record failure, actual applied state, fix-forward filename, and verification in `AGENT_STATE.md`.
- [ ] If production frontend is affected, use a schema-compatible frontend rollback while the fix is prepared.

---

### 7.8 Stale service worker or cache

Verified `public/sw.js` behavior:

- Install calls `skipWaiting`.
- Activation purges old caches and claims clients.
- Cross-origin and Supabase requests are network-only.
- `/_next/static` uses cache-first.
- Navigations use network-first with an offline fallback.

Derived diagnosis:

- [ ] Compare the Pages host and custom domain.
- [ ] Grep deployed JavaScript chunks for release-specific Arabic strings before asking users to clear data. Missing strings point toward build/deployment, not merely a browser cache.
- [ ] Check whether the release changed service-worker caching strategy.
- [ ] Navigation staleness is less likely to explain a full outage because navigations are network-first.
- [ ] If changing cache strategy, bump the service-worker version from the baseline `fs-sw-v2`, redeploy, and verify old-cache cleanup and the new chunks.
- [ ] If environment configuration changed, rebuild; clearing browser storage cannot repair values baked into an incorrect build.

Do not prescribe clearing all browser data as the first or universal fix.

---

## 8. Administrative operations

### 8.1 Access — Verified

`/admin/verifications` is gated by `role_flags` containing `admin`, using the live session only. Do not rely on localStorage shell hints for admin authorization.

Verification documents are read through signed URLs. Storage signed URLs last 300 seconds. Taha is an admin and a verified student/driver.

### 8.2 Student verification — Verified behavior, derived checklist

Email/password onboarding collects student information and an ID upload, then enters `pending_review`. Until approval, the user sees «حسابك بانتظار التفعيل».

- [ ] Confirm the account is actually in `pending_review`.
- [ ] Review the verification document through the admin UI.
- [ ] Approve only from `pending_review`; approval sets `student_status` to `verified`.
- [ ] Reject only from `pending_review`; rejection sets `student_status` to `rejected`.
- [ ] Provide the rejection reason through the existing prompt.
- [ ] If an update affects zero rows, use the reconcile notice and re-read state rather than assuming success.
- [ ] For rejection, instruct the student to re-upload a clearer ID.
- [ ] For a stuck submission, remember that only one pending submission per user/type is enforced.

Google users with a confirmed `@hu.edu.eg` identity are verified at profile insertion and should not require ID upload or this manual wait. Investigate unexpected pending Google accounts as an auth/migration issue rather than weakening the guards.

### 8.3 Driver verification — Verified

Driver verification remains manual for everyone, including instantly activated Google students.

- [ ] Review the driver and vehicle submission.
- [ ] Approve or reject through `/admin/verifications`.
- [ ] Approval/rejection updates both `driver_status` and `vehicles.verification_status`.
- [ ] Supply a rejection reason where rejecting.
- [ ] Preserve the one-car-per-driver constraint.

### 8.4 Bootstrap another admin — Verified template, derived control

- [ ] Obtain Taha’s approval first.
- [ ] Use `supabase/99_admin_template.sql` as the starting template.
- [ ] The service/admin insert path bypasses the normal activation guard; treat it as privileged production work.
- [ ] Do not commit real user details, credentials, or a completed privileged SQL file into documentation.
- [ ] Record the authorization and resulting state in `AGENT_STATE.md`.

The template is excluded from the schema bundle.

### 8.5 Suspension and user management — GAP

- There is no verified in-app user-management or ban route.
- Suspension is database-only, but the exact procedure is **UNKNOWN/GAP**.
- Do not invent suspension SQL in an incident. Escalate to Remy and Taha and document a reviewed procedure before relying on one.
- Suspension cannot be escaped through Google instant activation.

### 8.6 Safety reports — GAP

- `safety_reports` exists in the database.
- `/safety` exists and includes emergency links for `122` and `123`.
- No admin safety-report queue UI is verified; the only admin route is `/admin/verifications`.
- Report-review ownership, response procedure, and SLA are **UNKNOWN/GAP**. Do not claim that reports are being handled through an admin dashboard.

---

## 9. Routine checks and operational gaps

### 9.1 Recurring checks

| Cadence/owner | Checklist |
|---|---|
| Every Dash session/PR | Re-read `AGENT_STATE.md`; use a `dash/<item>` branch; check the claims table; open a PR rather than pushing `main` |
| Every 30 minutes, Remy | Watch PRs; message Taha only for merge/problem/Taha-blocker |
| Every merge/deploy, Remy | Audit, type-check, build, deploy, and complete live verification |
| After every DB change, Remy | Confirm live application with a probe and record applied state in `AGENT_STATE.md` |
| Periodic; exact cadence not defined | Inspect keepalive workflow runs and auth health behavior |
| Periodic; exact cadence not defined | Check domain reachability and Pages deployment state |
| Periodic; exact cadence not defined | Review free-tier consumption manually; no repo usage monitoring was found |

### 9.2 Free-tier notes

At migration/cutover time, documented Supabase free limits were:

| Resource | At-cutover note |
|---|---:|
| Database | 500 MB |
| Storage | 1 GB |
| Monthly active users | 50,000 |

Vendor limits can change; these are not guaranteed current limits. Current usage and current vendor limits are **UNKNOWN** without dashboard/vendor checks.

The built-in email service is heavily rate-limited. The free project may pause after roughly one week idle, which is why the keepalive workflow must remain.

### 9.3 Gap register

| Area | State |
|---|---|
| Backup and restore | **UNKNOWN/GAP**; do not assume Supabase free backups provide a tested restore |
| Monitoring and alerting | None found in repo |
| Analytics | None found |
| Staging | None; production only |
| Git-connected previews | None because Pages is direct-upload |
| Edge Function deployment/update | **UNKNOWN** |
| Edge secret rotation | **UNKNOWN/GAP** |
| Pages dashboard rollback | **UNVERIFIED**; validate before relying on it |
| Supabase pause/restore clicks | **UNKNOWN** from repo; dashboard action by Taha/Remy |
| Custom SMTP | Not done; Resend free tier is only a future option |
| Exact current Namecheap panel state | **UNKNOWN** from repo |
| Suspension procedure | Database-only, exact procedure **UNKNOWN** |
| Admin safety queue | No verified UI route |
| Exact live RLS policy count | **UNKNOWN** without querying the DB |
| Automated repo tests | No test script; ad-hoc external probes are not established repo tests |

### 9.4 Monitoring, backup, and recovery procedures (#800) — Derived; live setup UNVERIFIED

Added for issue #800 from the verified facts above only. No production
dashboard was inspected and no production change was made for this section,
so anything marked **UNVERIFIED** below must be confirmed by the deployment
owner (Remy, escalating to Taha) before the team relies on it.

#### Health checks and alert ownership

There is still **no monitoring or alerting automation in this repository**.
The keepalive workflow (Section 7.3) is not monitoring: it only pings
`/auth/v1/health` every two days, and whether anyone is notified when it
fails is **UNKNOWN**, and a succeeding keepalive run is not by itself a health signal for Auth/Data API. Until an owner-approved alerting setup exists, the
checks below are manual/derived, owned by Remy as sole deployer, with
escalation to Taha per Section 10.

| Check | Expected result | First response |
|---|---|---|
| `https://fare-share.me`, `https://www.fare-share.me`, `https://fareshare-7i8.pages.dev`, and `/home` | HTTP 200 (allowing the normal trailing-slash redirect) | Isolate DNS/custom domain vs Pages per Section 7.2 |
| Supabase Auth health (`/auth/v1/health`, publishable apikey header; never print it) | Healthy response; keepalive workflow runs succeeding on schedule `17 5 */2 * *` | Check pause state and keepalive run history per Section 7.3 |
| Supabase Data API / app data load (sign in and load a trip list) | Data loads without auth or RLS errors | Section 7.3: pause state, build-time env names, live migration state |
| Google sign-in preflight (`/auth/v1/settings`, `external.google`) | Google provider reported enabled | Section 7.4 |

#### Backup and restore — provider capability UNVERIFIED

- **Do not assume** the current Supabase free-tier project provides
  automated backups, point-in-time recovery, or a tested restore. No
  backup artifact or restore drill is recorded in this repository; the
  plan's actual backup capability is **UNVERIFIED** until Taha/Remy confirm
  it in the Supabase dashboard and record the result here.
- Self-managed approach to verify (not yet established procedure — no dump script, schedule, or retention policy exists in this repo yet): a
  logical database dump (for example `pg_dump` or the Supabase CLI
  `db dump`) taken with credentials supplied only through the Secure Vault,
  stored encrypted outside this repository, and never committed. Any sample
  command added here must use placeholders only — no connection strings,
  passwords, or tokens.
- A database dump does not by itself preserve Storage objects (for example
  verification documents); bucket contents need their own export/restore
  plan, currently **UNKNOWN/GAP**.
- Safe restore verification, once a dump exists: restore only into a
  disposable, non-production project (confirm the target project ref is not production before starting, and delete the disposable project after the drill); then verify table/RLS presence, Auth
  sign-in, and a representative data read. Never test a restore against
  production. Until such a drill is done and recorded, restore is
  **UNVERIFIED**.
- Escalation path if no supported backup exists on the current plan:
  Taha decides on plan/billing changes (Section 10); agents must not
  upgrade, subscribe, or spend.

#### Rollback and paused-project recovery — owner verification pending

- Pages rollback: redeploying a known-good build (Section 4, Option A) is
  the derived fallback for the frontend only — it does not reverse migrations (Section 4 schema caution). Dashboard rollback (Option B) remains
  **UNVERIFIED**; Remy/Taha verification means confirming in the Pages
  dashboard that a prior deployment can be promoted, without performing an
  unplanned production rollback to test it, then recording the exact steps
  here.
- Paused Supabase project: the free project may pause after roughly one
  week idle despite keepalive; whether keepalive reliably prevents pausing
  is **UNVERIFIED**. Restoration is a dashboard action by Taha or Remy;
  exact steps and recovery time are **UNKNOWN** from this repo. After any
  restore, re-run the health checks above (site, Auth, Data API, Google
  preflight) and record the outcome and duration here.
- Owner checklist to close #800's verification gaps:
  - [ ] Confirm current Supabase plan backup/PITR capability in dashboard.
  - [ ] Produce one logical dump and restore it into a disposable project.
  - [ ] Confirm Pages dashboard rollback availability and record steps.
  - [ ] Confirm paused-project restore steps (from dashboard/docs, or after
        a real incident) and record them.
  - [ ] Decide whether external uptime alerting is wanted, who receives
        alerts, and record the setup — or record the accepted manual-only
        posture.

---

## 10. Escalation to Taha

### Communication path

- Dash escalates through Remy, not directly to Taha.
- Remy messages Taha only for a merge, a problem, or a Taha-blocker.
- Remy records the decision or incident outcome in `AGENT_STATE.md`.

### Escalate specifically for

| Situation | Required escalation/action |
|---|---|
| Namecheap DNS changes | Namecheap-side changes were Taha's action at cutover (`supabase/CLOUDFLARE_DEPLOY.md`: “Taha sets at Namecheap”); exact current panel state is UNKNOWN from the repo — escalate DNS changes to Taha (derived). Provide the expected ALIAS/CNAME and sanitized HTTP observations |
| Account ownership, dashboard access, or billing decisions | Escalate to Taha. Do not assume this runbook authorizes plan upgrades or charges |
| Student/driver operational approvals | Taha performs the established manual approval workflow |
| Bootstrapping a new admin | Requires Taha’s approval |
| Supabase free-project restore | Taha or Remy via dashboard; exact restore procedure remains UNKNOWN |
| Edge Function deploy/secret rotation | Confirm with Remy/Taha before acting because no procedure is documented |
| Suspension or safety-report handling | Escalate; established UI/procedure is absent or UNKNOWN |
| Retired AWS/Amplify resources | Do not upgrade or charge a card. Never touch Taha’s EC2 instance |

### Escalation packet — Derived

Include:

- [ ] Date/time and affected production URLs.
- [ ] Whether Pages, custom domain, or both fail.
- [ ] Last deployed commit and last known-good commit, if known.
- [ ] Recent migration filenames and confirmed live-applied state.
- [ ] HTTP status codes, sanitized errors, and checks already completed.
- [ ] Whether inbox rows exist for a push incident.
- [ ] The exact decision or access needed from Taha.
- [ ] No secrets, raw credentials, push subscription material, private student documents, or signed URLs.