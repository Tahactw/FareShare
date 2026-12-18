# FareShare: AWS Amplify → GitHub Pages + Supabase (prep, 2026-12-11)

Deadline: AWS free-plan credits expire 2026-12-14. Never upgrade / charge card.
Everything below is prepared locally; nothing pushed, main untouched.

## 1. Amplify touchpoints (audited on main @ eaee01e)

Only these files touch AWS/Amplify — everything else is portable as-is:

| File | What it does | Supabase replacement |
|---|---|---|
| `src/lib/backend.ts` | `createClient` from `@aws-amplifygen3/backend-client-js`; `getDb()` = PostgREST client, `getAuth()` = Better Auth shape, `getSessionUser()` | `@supabase/supabase-js` `createClient(url, anonKey)`; client itself has `.from/.rpc`; wrap auth to keep the same shape (below) |
| `src/lib/server-auth.ts` | Server session validation for the 3 API routes | **Deleted** — Storage RLS policies do this job (02_storage.sql) |
| `src/app/api/upload-url/route.ts` | Presigned S3 PUT, owner-prefix + content-type allowlist (incl. HEIC/HEIF) + referenced-key 409 | `supabase.storage.from('fareshare-uploads').upload(key, file)` + bucket mime allowlist + insert policy |
| `src/app/api/download-url/route.ts` | Presigned S3 GET; avatars any signed-in, verifications owner/admin | `createSignedUrl(key, 300)` + select policy |
| `src/app/api/delete-object/route.ts` | Orphan cleanup, fail-closed if referenced | `storage.remove([key])` + delete policy (referenced check inside policy) |
| `src/lib/upload.ts` | Client helpers calling the 3 routes | Same exported function signatures, bodies call Storage directly — callers unchanged. Error strings `upload_url_failed:401/403` that pages classify must be re-mapped: Storage returns 401/403 status in error; keep throwing `upload_url_failed:${status}` |
| `next.config.ts` | Injects `NEXT_PUBLIC_AMPLIFY_BACKEND_*` env | `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public by design; RLS is the guard) |
| `amplify.jsonc`, `package.json` | Amplify adapter build; 6 AWS deps | Deleted; add `@supabase/supabase-js`; GitHub Actions workflow for Pages |

16 files import from `@/lib/backend` — none need changes if `getDb/getAuth/
getSessionUser/isBackendConfigured` keep their signatures. DB call sites use
`.from(table)` (13 tables) and `.rpc()` (`get_trip_members`, `reserve_trip_seat`,
`leave_trip`, `list_my_blocks`, `list_blocked_user_ids`) — identical in supabase-js.
Unique-violation handling already matches both `WRITE_CONFLICT` (Amplify) and
`23505` (native Postgres/Supabase) at every site — verified by grep.
No realtime/websocket usage (polling only) — free tier fine.

### Auth call mapping (Better Auth → Supabase Auth)
- `auth.signUp.email({email,password,name})` → `supabase.auth.signUp({email,password,options:{data:{name}}})`. Returns `{data:{user},error}` — same shape AuthClient reads. **Requires "Confirm email" OFF** in Supabase dashboard so a session is returned immediately (activation gate = manual ID review, per Taha's decision; email verification stays off).
- `auth.signIn.email({email,password})` → `supabase.auth.signInWithPassword({email,password})` — same `{data:{user},error}` shape.
- `auth.getSession()` → `supabase.auth.getSession()` — user at `data.session.user`, identical; `getSessionUser()` unchanged.
- `auth.signOut()` → `supabase.auth.signOut()`.
- `auth.requestPasswordReset({email,redirectTo})` → `supabase.auth.resetPasswordForEmail(email,{redirectTo: location.origin + '/auth?mode=signin'})`. **New UI needed:** recovery link lands with a recovery session; AuthClient must detect it (`onAuthStateChange` `PASSWORD_RECOVERY` / `type=recovery`) and show a set-new-password form calling `supabase.auth.updateUser({password})`. ~40 lines, does not exist today.
- Session storage: localStorage (supabase-js default) instead of cookie — cookie was only needed for the deleted API routes.

## 2. Database bundle

`01_schema_bundle.sql` (4,375 lines) = migrations/ in order, 40 of 41 files
(admin bootstrap excluded → `99_admin_template.sql`), with 3 adaptations:
1. `user_profiles.user_id TEXT ... REFERENCES auth."user"(id)` → FK dropped.
   Better Auth ids are text; Supabase `auth.users.id` is uuid — a text FK to
   uuid is not allowed. Keeping every user-id column TEXT (value = Supabase
   uuid as text) means **zero** changes to RLS policies, RPCs, triggers, or
   client code. Cost: no cascade when an auth user is deleted (delete profile
   manually; acceptable).
2. `auth.uid()` → `auth.uid()::text` (3 sites).
3. `FROM auth."user"` backfill → `auth.users` with `u.id::text` (1 site).

Everything else ports cleanly: roles `anon/authenticated/service_role` exist in
Supabase; PostGIS + pgcrypto available on free tier in `extensions` schema
(already how migrations create them; Supabase PostgREST search path includes
`extensions` by default); SECURITY DEFINER RPCs, guard triggers, seed
(campus + meetup points, zones are client constants) unchanged.
Run once in SQL Editor on a fresh project, then `02_storage.sql`.
Not idempotent as a whole — fresh project only.

Dashboard settings after creating the project:
- Authentication → Email provider ON, **Confirm email OFF**.
- Authentication → password minimum length **8** (matches the client
  signup/recovery rule in `AuthClient.tsx`; the Supabase default 6 let
  direct Auth API signups undercut it — raised on prod 2026-12-19).
- Authentication → URL config: Site URL `https://fare-share.me`, redirect allowlist `https://fare-share.me/**`.
- Built-in email sending is heavily rate-limited on free tier (a few/hour) —
  password-reset emails may throttle. Fix later with free custom SMTP
  (e.g. Resend free tier) if resets actually get used; not a launch blocker.
- Free project **pauses after ~1 week of inactivity** — with real students
  using it daily this should not trigger; a tiny keep-alive ping (GitHub
  Actions cron hitting the REST endpoint) removes the risk. Free limits
  (500 MB DB, 1 GB storage, 50k MAU) are far above current usage.

## 3. GitHub Pages feasibility

App is 16/17 client pages, no `next/image`, no server components reading
headers/cookies except two thin wrappers (`/auth`, `/home`) passing
`searchParams` — those must become client `useSearchParams` (inside Suspense)
for static export. Blockers and fixes:
1. **API routes** (3) — deleted, replaced by Storage (above). Required anyway.
2. **Dynamic routes** `/trips/[id]/{lobby,meetup,summary}` (client `useParams`,
   14 link sites) — `output:'export'` requires `generateStaticParams`.
   Options: (a) `generateStaticParams: () => [{id:'_'}]` + a `404.html`
   redirect shim — fragile with Next's client router; (b) move to query-param
   routes (`/trips/lobby?id=...`) — clean, ~17 small edits, URLs change
   (nothing external links to lobby URLs except share-token flow — check);
   (c) host on Cloudflare Pages instead (free, SPA fallback `_redirects`,
   custom domain) and keep code on GitHub — zero route changes.
   Recommendation: (b) if Taha wants pure GitHub, (c) is less code churn.
   **Decision needed from Taha** (his pick was GitHub; default = b).
3. `cacheComponents`/`partialPrefetching` in next.config — incompatible with
   static export, remove. `next/font/google` works at build time (CI has net).
4. `trailingSlash: true` for Pages; custom domain fare-share.me via CNAME file
   + DNS at Namecheap (apex A records to GitHub Pages IPs / ALIAS; www CNAME),
   HTTPS auto. Deploy via GitHub Actions (`actions/deploy-pages`) on push to main.
5. Env vars become build-time `NEXT_PUBLIC_*` in the workflow (anon key is public).

Static-export build test NOT yet run — see blocker in report (execution-risk
flag on the fresh clone; needs explicit go-ahead to run build/git in it).

## 4. Data migration (honest version)

- **Passwords do NOT port.** Better Auth hashes are not importable into
  Supabase Auth in any supported way. Every existing user must either
  re-register or use "forgot password" (which works properly for the first
  time on Supabase). Current real user base is tiny (Taha + a handful of
  pending students), so: Taha re-registers + `99_admin_template.sql`;
  students re-register and re-upload ID, OR pre-create their auth users via
  service-role Admin API with the same emails and send reset links, keeping
  their profile rows (remap user_id old-text → new-uuid-text in every table).
  The remap path preserves verification status/trips; doable with a script
  once service_role key exists. Decide based on how many verified users exist
  at cutover (check via Data API before AWS closes).
- **Profile/trip/etc. rows:** export via Data API (PostgREST) per table →
  transform user ids → insert via service role (bypasses RLS). Geography
  columns export as GeoJSON/WKT — reinsert as `ST_GeomFromText` or EWKT
  strings PostgREST accepts. Small data, one script.
- **Uploads (S3 → Storage):** download bucket objects (aws s3api) → upload to
  `fareshare-uploads` bucket under identical keys, but the `<userId>` segment
  changes if ids remap — rename prefix and update `s3_object_key`/`avatar_key`.
  Few objects today.
- **Lost:** active sessions (everyone signs in again), passwords (above),
  anything not exported before 2026-12-14. Export everything BEFORE cutover
  regardless of which user path is chosen.

## 5. What Taha must send to finish

1. Supabase project created (free) → **Project URL** + **anon/public key**
   (Settings → API). These are safe to paste; anon key is public by design.
2. **service_role key + DB password: do NOT paste in chat** — needed only for
   the data-import script; hand over via secure vault entry or run the import
   step with him present. (service_role bypasses all RLS — treat as root.)
3. Decision: GitHub Pages with query-param trip routes (b) vs Cloudflare
   Pages hosting (c), code stays on GitHub either way.
4. Namecheap DNS change at cutover (he does it himself, as before — exact
   records will be given then; fare-share.me stays on Amplify until the new
   site is verified, then flips).

## 6. Remaining implementation (branch `migrate/supabase`, not yet created)

backend.ts swap + upload.ts Storage bodies + delete api routes/server-auth +
AuthClient recovery form + searchParams client wrappers + next.config export
settings + Pages workflow + tsc/build + live test against the real project.
All mechanical once URL/anon key exist; estimated one focused session.
