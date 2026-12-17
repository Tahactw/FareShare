# FareShare Architecture

**Verified:** 2026-12-11  
**Repository baseline:** HEAD `b9d0f1c` (base commit for this docs branch)  
**Verification scope:** application code, migrations, `supabase/` documentation, the current top sections and 2026-12-11 log of `AGENT_STATE.md`, and live HTTP checks at approximately 11:1x EET on 2026-12-11.

This document distinguishes verified repository facts from derived recommendations. **UNKNOWN** means the available repository material does not establish the answer; it must not be filled in by assumption. Secret, token, private-key, and public-key values are intentionally omitted.

## How to update this document

1. Re-verify against the new HEAD: application code, `migrations/`, `supabase/` documentation, and the current sections/log of `AGENT_STATE.md`.
2. Repeat the live checks for Cloudflare Pages and the custom domains before describing hosting behavior as currently verified.
3. Distinguish **migration committed** from **migration applied to live Supabase**. A merged SQL file alone does not change production.
4. Update the verification date and HEAD above. Preserve **UNKNOWN** markers where the new evidence is still insufficient.
5. Do not add credentials, key values, token-handling code, or unverified operational commands.

---

## 1. Overview and product model

FareShare (**فير شير**) is an Arabic/Egyptian, right-to-left PWA for Heliopolis University students. It supports:

- **Rider ride-splits:** students share a commute trip and its cost.
- **Driver carpools:** a verified driver offers seats in one registered car.

### Trip model

- Every trip starts at the university.
- Direction is pinned to `campus_to_home`; there is no direction selector.
- Creating a trip immediately creates its group/lobby.
- Searchers use `/matches`, the sonar-style search page, to see trips with free seats.
- The search flow is: trip → information card → join → lobby chat.
- Restricted trips show a gender badge: **بنات بس** or **ولاد بس**.
- The lobby presents four member slots.
- There is **no cancel-trip product operation**. Departure uses the `leave_trip` RPC:
  - If the creator leaves, the earliest remaining member becomes admin and the transfer is announced.
  - If nobody remains, the trip closes.
- Database guards constrain users to one active trip and enforce the creator/gender rules.
- A boarding PIN is shown to members and requested at meetup.
- Drivers are limited to one car.

### Zones and corridors

`src/app/commute/new` defines eight corridors with fixed approximate coordinates. There is no geocoding integration:

1. مدينة نصر
2. الكوربة ومصر الجديدة
3. التجمع الخامس
4. المعادي
5. الدقي والزمالك
6. الرحاب
7. مدينتي
8. العبور

### Gender and verification

- A trip’s gender policy must match its creator.
- Gender-restricted trips are enforced in the database, not only in the UI.
- `rider_split` trips are open to verified students.
- Creating a `driver_carpool` trip requires a verified driver.
- Google university users can receive instant student activation, but **driver verification remains manual for everyone**.

### Payments and platform fee

Payments are cash-only in practice: money moves between students outside the app, while the settlement record is dual-confirmed in-app (payer marks paid, payee confirms). The 10% platform fee itself is settled manually outside the app.

- `src/lib/backend.ts` defines `PLATFORM_FEE_RATE = 0.1`: a **10% fee on driver earnings**.
- Settlements record gross, fee, and net amounts.
- The earnings page shows net earnings and the fee.
- The FAQ/terms disclose the fee.
- Wallet/InstaPay UI is misleading relative to actual product behavior, and its removal has been decided.
- The schema still contains `instapay_handle` and `wallet_phone`. The phone value is private and must never be shown to other students.

---

## 2. High-level architecture

The Next.js application is statically exported to Cloudflare Pages. Application data, authentication, storage, database enforcement, and push dispatch are provided by Supabase. There are no Next.js API routes, no server components performing authentication, and no realtime/WebSocket data channel.

```mermaid
flowchart LR
    Browser["Browser PWA<br/>React client + service worker"]
    Pages["Cloudflare Pages<br/>static export"]
    Auth["Supabase Auth"]
    DB[("Supabase Postgres<br/>PostgREST + RLS + RPCs")]
    Storage["Supabase Storage<br/>private fareshare-uploads bucket"]
    Trigger["Database triggers<br/>notify_push - SECURITY DEFINER"]
    Inbox["notifications inbox rows"]
    PgNet["pg_net<br/>asynchronous net.http_post"]
    Edge["Edge Function send-push<br/>Deno + web-push"]
    Subs["push_subscriptions"]
    SW["Browser service worker<br/>push + notificationclick"]

    Browser -->|"HTTPS static assets and navigations"| Pages
    Browser -->|"Authentication"| Auth
    Browser -->|"Data queries and RPC calls"| DB
    Browser -->|"Authenticated uploads and signed URLs"| Storage
    DB --> Trigger
    Trigger -->|"Writes inbox before dispatch"| Inbox
    Trigger --> PgNet
    PgNet -->|"POST authenticated by x-push-secret"| Edge
    Edge -->|"Web Push delivery"| SW
    Edge -->|"Prune dead subscriptions on 404/410"| Subs
    Browser -->|"Inbox polling and push subscription management"| DB
```

### Runtime communication

- Lobby, matches radar, home, and notification surfaces use polling rather than realtime subscriptions.
- The notifications bell polls every 60 seconds and also refreshes on focus/visibility changes.
- Database push dispatch is fire-and-forget through `pg_net`; a push failure does not roll back the caller’s transaction.

---

## 3. Stack

| Area | Verified implementation |
|---|---|
| Framework | Next.js `16.5.1` |
| UI | React `19.3.1`, TypeScript `5` |
| Styling | Tailwind CSS `4.3.3` with `@tailwindcss/turbopack` |
| Backend client | `@supabase/supabase-js ^2.120.0` |
| Animation | `motion ^15.0.2`, `lenis ^1.3.30` |
| Icons/animation assets | `lucide-react ^1.89.0`, `@lottiefiles/dotlottie-react` |
| Package scripts | `dev`, `build`, `start`, `lint`, and `test` |
| Tests | `npm test` runs the in-repo regression suite in `tests/` (Node test runner, no production credentials/data) and CI runs it on every PR via `.github/workflows/tests.yml` (issue #802). Ad-hoc `.mjs` SDK probes outside the repo remain **UNKNOWN**. |
| Next output | `output: "export"` in `next.config.ts` |
| URLs | `trailingSlash: true` |
| Images | `images.unoptimized` |
| CSS | Turbopack CSS rule in `next.config.ts` |
| Backend application routes | None: no Next.js API routes |
| Server-side authentication | No server components performing authentication |
| Realtime | None; polling only |

---

## 4. Repository layout

| Path | Responsibility |
|---|---|
| `src/app/` | Static-exported application routes and global app-shell files |
| `src/app/commute/new` | Trip creation and the fixed corridor definitions |
| `src/lib/backend.ts` | Supabase browser client, Better-Auth-shaped compatibility wrapper, shared types, university-domain constant, Google-profile helper, and platform-fee constant |
| `src/lib/useUserRole.ts` | Driver/admin surface gating |
| `src/lib/upload.ts` | Storage upload helpers; preserves `upload_url_failed:<status>` error strings |
| `src/lib/push.ts` | Browser push client and subscription states |
| `src/lib/trip-id.ts` | Dynamic trip-ID resolution from the browser pathname |
| `public/_redirects` | Cloudflare Pages trip deep-link rewrites and redirect |
| `public/sw.js` | Service worker, cache behavior, push display, notification clicks, and subscription-change handling |
| `supabase/01_schema_bundle.sql` | Generated fresh-project schema bundle (all migrations except admin bootstrap); see §16 |
| `supabase/02_storage.sql` | Storage bucket/object policies |
| `supabase/99_admin_template.sql` | Administrative bootstrap template; excluded from the schema bundle |
| `supabase/functions/send-push/index.ts` | Deno Edge Function using `npm:web-push` and a service-role Supabase client |
| `supabase/CLOUDFLARE_DEPLOY.md` | Deployment, credential-surrogate, DNS, and Management API references |
| `supabase/MIGRATION.md` | Amplify-to-Supabase migration notes and at-cutover limits |
| `supabase/export-amplify-data.mjs` | Historical export script; no production data export was performed during cutover |
| `migrations/` | 49 forward-only migration files |
| `.github/workflows/keepalive.yml` | Supabase auth-health keepalive workflow |
| `AGENT_STATE.md` | Canonical agent coordination and decision log; some older sections are stale |
| `README.md` | Untouched `create-next-app` boilerplate; not an accurate architecture/deploy source |

There is no `supabase/config.toml` in the verified repository tree.

---

## 5. Routes

There are 18 `page.tsx` routes.

| Route | Purpose and implementation notes |
|---|---|
| `/` | Guest landing page |
| `/home` | Signed-in hub: greeting plus large search/create actions; implemented through `HomeClient` |
| `/matches` | Sonar-style trip search with auto-refresh |
| `/commute/new` | Create a trip and immediately start its lobby/group |
| `/trips/mine` | Current user’s trips |
| `/trips/[id]/lobby` | Trip lobby, membership, chat, and related actions |
| `/trips/[id]/meetup` | Meetup/boarding surface |
| `/trips/[id]/summary` | Trip summary |
| `/auth` | Authentication entry, including `AuthClient` |
| `/auth/callback` | Google OAuth callback handling |
| `/onboarding` | Faculty/gender onboarding and, where required, student-ID verification |
| `/profile` | Profile, optional photo, and blocking management |
| `/driver/vehicles` | Combined driver application and vehicle management; one car. Do not split this into `/driver/apply`. |
| `/driver/earnings` | Net earnings and platform-fee display |
| `/admin/verifications` | Admin review of student and driver verification |
| `/safety` | Safety information, including emergency `122`/`123` links |
| `/privacy` | Privacy information |
| `/terms` | Terms and platform-fee disclosure |

The app also contains `error.tsx`, `loading.tsx`, and `template.tsx`.

### Dynamic trip routes under static export

The three dynamic trip routes use a placeholder `"_"` shell from `generateStaticParams`. Cloudflare `_redirects` rewrites real trip URLs to that shell, and `resolveTripId` in `src/lib/trip-id.ts` parses the actual browser pathname.

- A malformed percent escape falls back to the raw value.
- `/trips/:id` redirects to the lobby with HTTP `302`.
- Lobby, meetup, and summary deep links use HTTP `200` rewrites.
- Rewrite targets must be clean-URL directories, not direct `index.html` targets.
- A deep link returning `308` to add the trailing slash and then `200` is normal.

---

## 6. Frontend architecture

### Application shell

- `<html>` uses `lang="ar"` and `dir="rtl"`.
- The mobile shell is capped at 430px; wider `md` and `lg` layouts use `4xl` and `7xl` container widths.
- `BottomNav` is mobile-only (`md:hidden`) with a sliding active pill.
- It is wrapped in `Suspense` in the layout because its `usePathname` usage otherwise breaks prerendering.
- `HeaderNav` provides desktop navigation.
- `template.tsx` supplies spring page transitions.

### Visual system

| Element | Value |
|---|---|
| Primary font | Playpen Sans Arabic, weights 400–800 |
| Body font weight | 700 |
| Logo lettering | Chewy |
| Background | `#12181A` |
| Brand orange | `#FF9605` |
| Brand gradient secondary | `#FFB03A` |
| Surfaces | `#1A2326` |
| Navigation surface | `#161E21` |
| Borders | `#2F3F44` |
| Primary text | `#F2F6F7` |
| Muted text | `#9BAEB3` |

### Motion and interaction

- Lenis supplies smooth scrolling.
- Motion supplies page and element animation.
- Tappable elements use press-scale feedback.
- Cards enter with staggered animation.
- Motion is disabled under `prefers-reduced-motion`.

### PWA and installation

The manifest is standalone, Arabic, and RTL, with theme color `#12181A`. Icons include 192px, 512px, maskable variants, and a 180px Apple icon.

`InstallApp.tsx` provides the install card/sheet:

- A dismissal starts a 14-day cooldown.
- The install prompt disappears after two dismissals.
- It is hidden when already running in standalone mode.

### Service worker

`public/sw.js` is versioned as `fs-sw-v2`.

| Lifecycle/request | Behavior |
|---|---|
| Install | Calls `skipWaiting` |
| Activate | Purges old caches and claims clients |
| Cross-origin and Supabase requests | Network-only |
| `/_next/static` | Cache-first |
| Navigations | Network-first with offline fallback |
| Push | Displays an Arabic RTL notification using `{title, body, url, tag}` and renotify |
| Notification click | Focuses an existing client and navigates, or opens a new window |
| `pushsubscriptionchange` | Re-subscribes |

Because navigations are network-first, stale service-worker cache is less likely to be the primary cause of a site-wide failure. The service-worker version should be bumped if its strategy changes.

---

## 7. `backend.ts`, authentication wrapper, and session rules

`src/lib/backend.ts` is the browser-side integration boundary. It contains:

- The Supabase client.
- A Better-Auth-shaped `getAuth()` wrapper whose signatures were preserved from the Amplify-era client.
- Shared types.
- `PLATFORM_FEE_RATE`.
- `UNIVERSITY_EMAIL_DOMAIN = "hu.edu.eg"`.
- `googleProfileFromUser`.

### Session rules

- `supabase-js` stores the session in `localStorage`.
- `getSessionUser()` is the single session reader and uses `data.session.user`.
- `getLiveSessionUserId` deliberately has no raw-`localStorage` fallback. A stale stored ID must not resurrect signed-out UI.
- `fareshare_user_id`, email, and redirect values in `localStorage` are hints for shell UI only, not proof of a live session.
- `src/lib/useUserRole.ts` gates driver/admin surfaces.
- `/admin/verifications` requires `admin` in `role_flags` and relies on the live session.

---

## 8. Authentication paths

### 8.1 Email/password and manual student activation

1. The client calls `signUp`, storing the name in `user_metadata`.
2. Email confirmation is disabled, so signup produces a session immediately.
3. Onboarding collects faculty and gender and requests a student-ID upload.
4. Submission moves `student_status` to `pending_review`.
5. Until approval, the user sees **حسابك بانتظار التفعيل**.
6. Taha reviews the submission in `/admin/verifications`.
7. Approval sets the student to `verified`; rejection sets `rejected` and allows a clearer ID to be uploaded again.

Database enforcement requires `university_email` to end in `@hu.edu.eg`. The guard raises `university_email_domain_required` with SQLSTATE `23514` (check_violation) — `migrations/20261211090500_google_auth_university_domain_guard.sql`.

Admin approval/rejection only operates from `pending_review`. Zero-row update guards and a reconciliation notice protect against stale or invalid transitions.

### 8.2 Google OAuth and instant activation

Google OAuth is restricted to Heliopolis University accounts and has been live since 2026-12-11.

#### Sign-in sequence

1. `getAuth().signIn.google` preflights `/auth/v1/settings` and checks `external.google`.
2. The client calls `signInWithOAuth` with provider `google`.
3. `redirectTo` is `<origin>/auth/callback/`.
4. The request uses the `hd=hu.edu.eg` hosted-domain hint and `prompt=select_account`.
5. The callback consumes the resulting session.
6. If the account is not `@hu.edu.eg`, the callback releases the push subscription, signs out, and returns `error=university_email`.
7. If no profile exists, the user goes to `/onboarding`:
   - Name comes from Google metadata.
   - Only faculty and gender still need to be collected.
8. An existing profile proceeds to the saved redirect or `/home`.

The `hd` parameter is only a hint. The callback and database enforcement remain authoritative.

#### Instant activation

Migration `20261211113000`, installed on 2026-12-11, activates eligible Google university profiles immediately:

- A confirmed `@hu.edu.eg` identity with `auth.identities.provider = google` causes `student_status = verified` at profile insertion.
- No student-ID upload or manual waiting period is required for that student activation.
- `auth_user_is_google_university` and the profile insert/update guards enforce this in the database.
- An email/password account cannot self-verify by claiming Google eligibility from the client.
- Suspension cannot be escaped through this activation path.
- A one-time catch-up verified pre-existing eligible Google profiles.
- Driver verification remains manual.

Google photos are not imported. Profile photos are optional; the fallback is an initial letter with **حط صورة** as the upload prompt.

### 8.3 Password reset

1. The client calls `resetPasswordForEmail`.
2. The recovery link creates a recovery session.
3. The set-new-password flow calls `updateUser`.

Supabase’s built-in email sender is heavily rate-limited on the free tier. Reset email requests can throttle or return `429`; the app presents an honest error rather than implying success. An expired recovery link is handled as an honest dead end. Custom SMTP, such as a future Resend free-tier integration, is **not implemented**.

---

## 9. Database schema

All 18 tables have RLS enabled. `campuses` and `campus_meetup_points` received RLS and anonymous select policies in migration `20261211081000`.

### 9.1 Campus and identity tables

#### `campuses`

Key columns: `id`, `name`, `slug`, `allowed_email_domains`, `center_point`, `timezone`, `is_active`.

A campus is seeded along with its meetup points.

#### `campus_meetup_points`

Key columns: `id`, `campus_id`, `name`, `landmark_hint`, `location`, `is_active`.

#### `user_profiles`

**Primary key:** `user_id`, not `id`.

- `user_id` is `TEXT` containing the Supabase Auth UUID as text.
- There is no foreign key to `auth.users`, because of the text/UUID distinction.
- Deleting an Auth user does not cascade to the profile; profile deletion must be handled separately.

Other fields include:

- `campus_id`, `full_name`, `university_email`
- `phone_e164`, optional since `20261210141500`
- `phone_verified`
- `faculty`, `gender`
- `role_flags[]`, including `admin`
- `student_status`: `unverified`, `pending_review`, `verified`, `rejected`, or `suspended`
- `driver_status`: `none`, `pending_review`, `verified`, or `rejected`
- `instapay_handle`, `wallet_phone`
- Legacy `push_subscription`
- `rating_avg`, rating count, `no_show_count`
- `restricted_until`
- `avatar_key`

`graduation_year` has been dropped.

#### `verification_submissions`

Key columns: `id`, `user_id`, `submission_type`, `s3_object_key`, `extracted_metadata`, `status`, `reviewed_by`, `rejection_reason`, `expires_at`, `created_at`, `reviewed_at`.

Migration `20261210110000_verification_one_pending` enforces at most one pending submission per user and submission type.

#### `vehicles`

Key columns: `id`, `driver_id`, `make`, `model`, `model_year`, `color`, `plate_number`, `max_passenger_seats`, `has_ac`, `photo_s3_key`, `verification_status`, `is_default`, `created_at`.

Migration `20261210124500` enforces one car per driver.

### 9.2 Trip and payment tables

#### `trips`

Key columns include:

- `id`, `campus_id`, `creator_id`
- `trip_mode`: `driver_carpool` or `rider_split`
- `vehicle_id`, `meetup_point_id`
- `destination_label`, `destination_point`, `route_polyline`
- `estimated_distance_km`
- `departure_window_start`, `departure_window_end`, `max_wait_minutes`
- `total_seats`, `seats_available`
- `gender_policy`, `price_per_seat_egp`
- Estimated/actual total-fare EGP fields
- `status`, `boarding_pin`, `share_token`
- `created_at`, `updated_at`

The `guard_one_active_trip` trigger applies the one-active-trip constraint.

#### `commute_intents`

Key fields cover `id`, `user_id`, `campus_id`, `preferred_mode`, destination label/point, time window, maximum wait, seats needed, gender policy, status, and expiry.

The intent clamp trigger constrains intent mode values/relationships.

#### `trip_participants`

Key columns: `id`, `trip_id`, `user_id`, `intent_id`, `role`, `seats_reserved`, `dropoff_label`, `dropoff_point`, `status`, `arrived_at`, `boarded_at`, `cancelled_at`, `cancellation_reason`, `created_at`.

#### `trip_messages`

Key columns: `id`, `trip_id`, `sender_id`, `message_type`, `body`, `created_at`.

The table stores lobby chat and system messages, including administrative/lifecycle announcements.

#### `settlements`

Key fields: `id`, `trip_id`, `payer_id`, `payee_id`, gross/platform-fee/net EGP amounts, `calculation_breakdown`, `payment_method`, `payer_marked_paid_at`, `payee_confirmed_at`, `status`.

Payment completion is dual-confirmed: the payer marks payment and the payee confirms it. The money itself moves outside the app (cash); only the dual-confirmation record lives in-app, and the platform fee is settled manually outside the app.

### 9.3 Safety, blocking, and rating tables

#### `safety_reports`

Key columns: `id`, `trip_id`, `reporter_id`, `reported_user_id`, `category`, `severity`, `description`, `status`.

The table and `/safety` page exist, but there is no verified admin safety-queue route.

#### `user_blocks`

Primary key: the `(blocker_id, blocked_id)` pair. Also stores `created_at`.

Blocking UI exists in the lobby and profile. Users can list and remove blocks; related RPCs include `list_my_blocks` and `list_blocked_user_ids`.

#### `trip_ratings`

Key columns: `id`, `trip_id`, `rater_id`, `ratee_id`, `stars`.

`recompute_profile_rating` maintains aggregate profile ratings. However, per Taha’s 2026-12-11 product decision, rating display is removed/minimal in the UI. The table and trigger remain; ratings must not be advertised as a current UI feature.

### 9.4 Departure-room tables

- `departure_rooms`: `id`, `campus_id`, `destination_label`, `meetup_point_id`, `admin_user_id`, `status`, `expires_at`, `converted_trip_id`
- `departure_room_members`: `room_id`, `user_id`, `role`, `joined_at`
- `departure_room_messages`: `id`, `room_id`, `sender_id`, `kind`, `body`, `offer_seats`, `offer_price_egp`

Lifecycle guards were added in `20261211084000`. See [Departure rooms: current status](#14-departure-rooms-current-status).

### 9.5 Push and notification tables

#### `push_subscriptions`

Key columns: `id`, `user_id`, `endpoint`, `p256dh`, `auth`, `user_agent`, `created_at`, `updated_at`.

RLS is own-row only, with no anonymous policy. Endpoint and key material together form a push capability and must not be exposed in documentation or logs.

#### `notifications`

Key columns: `id`, `user_id`, `type`, `title`, `body`, `url`, `trip_id`, `is_read`, `created_at`.

Users can select their own rows and update them to mark notifications read. Clients cannot insert or delete inbox rows.

---

## 10. RLS and database guard triggers

### Policy visibility

- Anonymous reads are limited to campuses, meetup points, and the trip selection needed for guest matching.
- `user_profiles` supports own-row reads; other users’ names are exposed through RPCs/embeds rather than unrestricted profile reads.
- Push subscriptions are own-row only.
- Notifications are own-row select/update only.
- Storage policies are separately defined in `supabase/02_storage.sql`.

Across migrations there are 60 `CREATE POLICY` statements, including superseded definitions. The cutover live count was 45 policies across 16 tables. There are now 18 tables, but the exact current live policy count is **UNKNOWN** without a database query.

### Guards and helper checks

| Guard/check | Enforcement role |
|---|---|
| `guard_profile_update` | Prevents users from changing privileged profile fields. Student/driver status cannot be self-promoted except permitted `pending_review`, or `verified` through the Google-university path. `role_flags`, rating, no-show, restriction, and `phone_verified` fields are pinned. |
| `guard_profile_insert_activation` | Applies activation rules during profile insertion, including Google instant activation |
| `guard_profile_university_email` | Requires the Heliopolis University email domain |
| `guard_vehicle_write` | Restricts vehicle writes |
| `guard_gender_policy_matches_creator` | Ensures trip gender policy matches its creator |
| `guard_one_active_trip` | Enforces the active-trip constraint |
| `clamp_intent_mode` | Constrains commute-intent mode |
| `guard_settlement_update` | Restricts settlement transitions |
| `require_verified_student` | Requires verified-student status where used |
| `current_user_is_admin` and verified-user checks | Support administrative/verified authorization decisions |
| `check_trip_participant` | Checks trip participation |
| Column-guard migration | Adds further column-level protections; live definitions must be checked in the migrations rather than inferred from names |

A `driver_carpool` insert requires a verified driver. A verified student can create a `rider_split` trip.

---

## 11. RPC and function catalogue

There are 45 function/RPC definitions across migrations. This is a count of definitions in migration history, not a verified count of distinct currently live functions.

### Client-called at the verified HEAD

| RPC | Purpose |
|---|---|
| `reserve_trip_seat` | Join/reserve capacity on a trip |
| `leave_trip` | Leave a trip; drives creator succession or closure when empty |
| `get_trip_members` | Read lobby membership |
| `list_my_blocks` | List the caller’s blocks |
| `list_blocked_user_ids` | Obtain blocked-user IDs for client filtering |
| `list_my_payer_names` | Resolve payer names needed by the caller |
| `claim_push_subscription` | Reassign a browser push endpoint across accounts on a shared browser |

### Other product/server functions

These are present in migrations but are not all verified as called by the current client:

- `cancel_trip_reservation`
- `get_trip_by_share_token` — anonymous tracking/share-link lookup
- `find_matching_trips`
- `post_driver_offer`
- `kick_member`
- `join_or_create_room`
- `leave_room`
- `list_open_rooms`
- `open_room_for_zone`
- `set_room_meetup`
- `convert_room_to_trip`
- `departure_room_caller`
- `is_departure_room_member`

The existence of `cancel_trip_reservation` does not create a product-level cancel-trip operation.

### Internal/security helpers

- `notify_push`
- `push_on_*` trigger functions
- `trip_push_recipients`
- `auth_user_is_google_university`
- `caller_is_admin` for storage
- `current_auth_user_id`

Functions use `SECURITY DEFINER` where required. Internal push and Google-university helpers are revoked from clients; internal helpers use `REVOKE ALL` from `PUBLIC`, `anon`, and `authenticated` as applicable.

---

## 12. Storage

Supabase Storage uses the private bucket `fareshare-uploads`.

| Property | Value |
|---|---|
| Maximum object size | 15 MB |
| Allowed MIME types | JPEG, PNG, WebP, HEIC, HEIF, PDF |
| Signed URL lifetime | 300 seconds |
| Verification keys | `verifications/<userId>/<file>` |
| Avatar keys | `avatars/<userId>/avatar-<timestamp>-<random>.<extension>` |

### Object authorization

- Users can insert only under their own prefix.
- An insert cannot reference an already-referenced key.
- Verification documents are readable by their owner or an admin.
- Avatars are readable by any authenticated user.
- Update/delete is owner-only.
- Update/delete fails closed if the object is referenced by `verification_submissions.s3_object_key` or `user_profiles.avatar_key`.
- Admin verification-document review uses signed URLs.

`src/lib/upload.ts` preserves the `upload_url_failed:<status>` error format for diagnosis.

---

## 13. Notifications and push pipeline

### 13.1 End-to-end sequence

1. A database event invokes a push trigger.
2. `notify_push()` runs as `SECURITY DEFINER`.
3. It writes the user’s `notifications` inbox row.
4. It asynchronously calls the `send-push` Edge Function using `pg_net` and `net.http_post`.
5. Dispatch is fire-and-forget: failures are swallowed and never roll back the original transaction.
6. `send-push` accepts POST only and authenticates the request using `x-push-secret`.
7. The function sends Web Push notifications with VAPID, using a service-role Supabase client for its privileged work.
8. Dead subscriptions are deleted when delivery returns `404` or `410`.
9. The function returns `{sent, pruned}`.
10. The browser service worker displays the notification and handles focus/navigation when it is clicked.

The inbox is therefore the first diagnostic boundary:

- **Inbox row exists but no device push:** investigate the Edge Function, secrets/VAPID, subscription, browser permission, or delivery.
- **No inbox row:** investigate the trigger and whether its migration is applied live.

### 13.2 Events

Push/inbox events cover:

- Participant joined, group full, and rejoin
- Participant left, notifying the creator
- Admin transfer
- Trip messages
- Student activated or rejected
- New pending verification for admins

Trip-message push is throttled to at most one per two quiet minutes. Inbox chat notifications coalesce to one unread row per user and trip.

### 13.3 Secrets and key ownership

- The Edge secret is named `PUSH_WEBHOOK_SECRET`.
- The corresponding value is mirrored in Supabase Vault as `push_webhook_secret`.
- It was created out of band and is not committed.
- VAPID private key and subject exist only in Edge secrets.
- The VAPID public key is referenced by `src/lib/push.ts`; its value is intentionally not reproduced here.
- A Vault/Edge secret mismatch results in `401`.

### 13.4 Browser subscription lifecycle

`src/lib/push.ts` models these states:

- `loading`
- `unsupported`
- `ios-needs-install`
- `default`
- `subscribed`
- `unsubscribed`
- `denied`

Additional behavior:

- `PushManager`/`PushNotifications.tsx` manages the browser integration.
- `NotificationsBell` shows the inbox, supports marking read, uses type icons, and polls every 60 seconds.
- iOS requires an installed PWA on iOS 16.4 or later.
- `enablePush` must be invoked from a user gesture.
- `claim_push_subscription` moves an endpoint between accounts on a shared browser.
- Sign-out calls `releasePushSubscription`, which deletes the row on a best-effort basis with a 1.5-second timeout.

---

## 14. Departure rooms: current status

The server-side foundation for **غرف المروّحين** exists:

- Three departure-room tables
- Room RPCs
- Lifecycle guards in `20261211084000`
- Conversion from a room to a trip

However, a source grep at HEAD found no `.from(departure_*)` usage in `src`. Room RPCs exist server-side, but that does not establish a completed UI.

**Status:** UI integration is **UNKNOWN/partial**. Alignment notes say the departure-rooms UI was deferred pending redesign. The rooms feature must not be documented as a currently usable student-facing flow without fresh verification.

---

## 15. Hosting, deployment, and DNS

### Cloudflare Pages

| Item | Verified value |
|---|---|
| Project | `fareshare` |
| Connection model | Direct upload, not git-connected |
| Pages URL | `https://fareshare-7i8.pages.dev` |
| Custom domains | `fare-share.me`, `www.fare-share.me` |
| HTTPS | Automatic through Cloudflare |
| Build output | `out/` |
| Auto-deploy on push to `main` | **No** |

Live HTTP checks on 2026-12-11 returned `200` for the apex domain, `www`, and the Pages URL. DNS has therefore landed. The older “PENDING Namecheap DNS” note at the top of `AGENT_STATE.md` is stale.

### DNS

Per `supabase/CLOUDFLARE_DEPLOY.md`, Namecheap is configured with:

- Apex `ALIAS` → `fareshare-7i8.pages.dev`
- `www` `CNAME` → `fareshare-7i8.pages.dev`
- Old Amplify records removed

The exact current Namecheap control-panel state is **UNKNOWN** from the repository alone.

### Production deployment ownership

Remy is the only production deployer. Dash works on `dash/<item>` branches and opens PRs; Dash does not push `main`, merge, or deploy. Remy merges only after audit, typecheck, and build are clean.

The established deployment steps are:

```bash
npx tsc --noEmit
npm run build
wrangler pages deploy out --project-name fareshare --branch main --commit-dirty=true
```

- Typecheck and build must each explicitly exit `0`.
- Never pipe these commands to `tail` or another command that masks their exit status.
- The Wrangler step uses the Cloudflare API token through the Secure Vault `custom.cloudflare` surrogate.
- The exact credential-handling pattern is documented in `supabase/CLOUDFLARE_DEPLOY.md`; raw tokens must not be printed or stored in documentation.

### Post-deploy verification

Verify:

- `fareshare-7i8.pages.dev`
- `fare-share.me`
- `/home`
- Representative trip deep links, allowing the normal trailing-slash redirect
- Built JavaScript chunks for newly introduced Arabic strings

### Rollback

There is **no documented rollback procedure in the repository**.

The following is a **recommended runbook, not a verified repository procedure**:

1. Select a known-good application commit.
2. Re-run typecheck and build.
3. Redeploy that known-good build using the established deployment process.
4. Live-verify the result.

Cloudflare Pages retains previous deployments. Rolling back through the Pages dashboard may be possible, but that procedure is **UNVERIFIED in this repo** and should be confirmed in the dashboard before being relied upon.

Database migrations are forward-only. An application rollback must remain compatible with the live schema. Never hand-roll back production schema; create and apply a new forward migration instead.

Monitoring checks, backup/restore posture, and the owner verification checklist for rollback and paused-project recovery are documented in `docs/RUNBOOK.md` Section 9.4 (#800); dashboard rollback and restore remain **UNVERIFIED** there.

---

## 16. Supabase configuration and migration model

| Item | Value/status |
|---|---|
| Tier | Free |
| Project reference | `oqcmbdizureyoauiyxry` |
| Project URL | `https://oqcmbdizureyoauiyxry.supabase.co` |
| Services | Postgres, Auth, Storage, RLS, Edge Functions |
| Extensions | `postgis` and `pgcrypto` in the `extensions` schema; `pg_net` for push dispatch |
| Site URL | `https://fare-share.me` |
| Redirect allowlist | `https://fare-share.me/**`, `https://*.pages.dev/**` |
| Email provider | Enabled |
| Google provider | Enabled since 2026-12-11 |
| Confirm email | Disabled; `mailer_autoconfirm=true` was verified at cutover |

Confirm email must remain disabled unless the entire signup/onboarding flow is deliberately redesigned.

### Free-tier behavior

- Built-in email sending is heavily rate-limited.
- A free project can pause after approximately one week idle.
- `.github/workflows/keepalive.yml` uses cron `17 5 */2 * *` plus `workflow_dispatch`.
- It requests `/auth/v1/health` with a publishable `apikey` header.
- The workflow must not be deleted.
- The dashboard procedure for restoring a paused free project is **UNKNOWN** from the repository. Backup capability on the current plan is likewise **UNVERIFIED** — do not assume automated backups or PITR; see `docs/RUNBOOK.md` Section 9.4 for the self-managed dump approach to verify and the disposable-project restore drill.

At migration time, the documented free-tier limits were 500 MB database, 1 GB storage, and 50k MAU. These are **at-cutover notes**; vendor limits can change.

### Migration files and live application

`migrations/` contains 49 files spanning `20261209163000` through `20261211113000`.

- Migrations are forward-only.
- There are no down migrations.
- Every schema change requires both:
  1. A new `migrations/YYYYMMDDHHMMSS_name.sql` file.
  2. Application of that SQL to the live Supabase project.
- Merging the file without applying it changes nothing in production.

The Management API helper documented in `supabase/CLOUDFLARE_DEPLOY.md` is:

```bash
~/workspace/custom-connectors/custom.supabase/bin/supabase_mgmt.py run-sql <ref> <file>
```

It uses the Secure Vault `custom.supabase` surrogate. No credential value is required or permitted in this document.

### Rebuilding a project

`supabase/01_schema_bundle.sql` plus `supabase/02_storage.sql` is the fresh-project installation baseline. The bundle is GENERATED from `migrations/` by `supabase/bundle.mjs` (51 of 52 files at last regeneration, 2026-12-11; only the admin bootstrap is skipped) and includes web push, notifications, Google instant activation, the security-audit guards and the departure-rooms security migration, so a fresh install reproduces production schema. Never edit it by hand: add a migration, run `node supabase/bundle.mjs --write`, and verify with `node supabase/bundle.mjs` (byte-identity, order, no prod project ref, required objects).

Important constraints:

- The bundle is not idempotent.
- It is intended for a fresh project; never run it against production.
- `99_admin_template.sql` is excluded and used separately for admin bootstrap.
- Before running, replace `YOUR_PROJECT_REF` in the push dispatch URL; afterwards create the Vault `push_webhook_secret` and deploy the `send-push` Edge Function, or push stays a silent no-op.
- Documented adaptations vs the raw migrations live in the `supabase/bundle.mjs` header (auth.uid()::text, dropped auth FK, caller_is_admin shim, conditional rls_auto_enable revoke).

---

## 17. Environment variables and secrets

### Browser build-time variables

| Variable | Purpose | Location |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project endpoint used by the static browser bundle | Local `.env.local` and Cloudflare Pages production/preview project settings |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable/anon Supabase client credential | Local `.env.local` and Cloudflare Pages production/preview project settings |

These values are baked into the static build. Changing them requires a rebuild and redeploy. `.env*` is gitignored.

Publishable/anon and VAPID-public values are public by design, but their values are still intentionally omitted from this document.

### Other credential boundaries

- Cloudflare deployment credentials are accessed only through the Secure Vault `custom.cloudflare` surrogate.
- Supabase Management API access uses `custom.supabase`.
- `PUSH_WEBHOOK_SECRET`, Vault `push_webhook_secret`, VAPID private material, VAPID subject, and service-role privileges belong to the server/Edge secret boundary.
- No secret values belong in the static export, source control, logs, pull requests, or documentation.

---

## 18. Administrative operations

`/admin/verifications` is gated by the `admin` role flag and a live session.

Verified administrative functions include:

- Approving/rejecting student verification from `pending_review`
- Recording a rejection reason through a prompt
- Viewing a verification document through a signed URL
- Approving/rejecting driver status
- Updating the associated vehicle verification status
- Reconciling stale/zero-row transitions

`supabase/99_admin_template.sql` supports admin bootstrap. Its privileged insert bypasses the activation guard and must be used only through the approved administrative process. Taha is admin and a verified student/driver.

Gaps:

- No admin safety-report queue route is verified.
- No in-app user-management or ban route exists.
- Suspension is database-only; its exact operational procedure is **UNKNOWN**.

---

## 19. Known limitations and stale documentation

### Product/platform limitations

- Static export means there is no Next.js server API layer.
- Data freshness uses polling; there is no realtime channel.
- There is no creator cancel-trip flow.
- Payment is manual and cash-only in practice despite residual wallet/InstaPay UI/schema.
- Rating storage remains, but ratings are not a current promoted UI feature.
- Departure-room UI is incomplete or unverified.
- Password-reset email can be rate-limited.
- Supabase free-tier pause behavior requires the keepalive workflow.
- The in-repo suite (`npm test`, issue #802) covers pure client rules and pins server guard definitions in migrations/bundle; it does not run against a live database, so RLS/trigger behavior still needs rollback-only probes when guards change.
- There is no staging environment. Pages has production/preview environment settings, but direct upload means there are no git-connected preview deployments.

### Stale or misleading sources

| Source | Problem |
|---|---|
| `README.md` | Untouched `create-next-app` boilerplate referring to Vercel/Geist; not authoritative |
| `AGENT_STATE.md` DNS note | “PENDING Namecheap DNS” is stale; live domains returned `200` on 2026-12-11 |
| `AGENT_STATE.md` mechanics | Some Amplify deployment, `master`→`main`, test-account, and `backend-env.json` material is pre-cutover |
| `AGENT_STATE.md` accepted limitations | Older statements about push/blocking being absent are stale; both are now implemented |
| `supabase/01_schema_bundle.sql` | Generated; stale only if a migration lands without `node supabase/bundle.mjs --write` (verify script catches it) |
| Wallet/InstaPay UI | Does not represent actual cash-only settlement behavior |

The cutover section at the top of `AGENT_STATE.md` supersedes stale mechanics sections. Remy records decisions there; Dash must re-read it before every session/PR.

### Historical boundary

FareShare originally used AWS Amplify Gen3 and cut over to Cloudflare Pages plus Supabase on 2026-12-11.

- No production data export was performed.
- Passwords did not migrate.
- Users re-registered.
- AWS free credits were noted to expire on 2026-12-14; do not upgrade or charge Taha’s card.
- Never touch Taha’s own EC2 infrastructure.

---

## 20. Unknowns and documentation gaps

| Area | Honest status |
|---|---|
| Backup and restore | No repository procedure. Supabase free-tier backup/restore details are **UNKNOWN**. |
| Paused-project restoration | Dashboard action is expected to be an operational concern for Taha/Remy, but the exact procedure is **UNKNOWN** from the repo. |
| Monitoring and alerting | None found in the repository; external setup is **UNKNOWN**. |
| Analytics | None found; external analytics are **UNKNOWN**. |
| `send-push` deployment/update | **UNKNOWN**. No `supabase/config.toml` or established dashboard/CLI procedure is documented. |
| Edge secret rotation | **UNKNOWN**; Remy/Taha must confirm and document it. |
| Pages dashboard rollback | **UNVERIFIED**; verify in the dashboard before relying on it. |
| Current live RLS policy count | **UNKNOWN** without querying the live database. |
| Bundle currency | Regenerated 2026-12-11 (51/52 migrations); `node supabase/bundle.mjs` verifies. |
| Departure-room UI | **UNKNOWN/partial**; server objects exist, but current client integration is not established. |
| Current Namecheap panel state | **UNKNOWN** from the repository, despite successful live domain checks. |
| Custom SMTP | Not implemented; Resend free tier is only a possible future option. |
| Ad-hoc test probes | Described as outside the repo; location, ownership, and execution procedure are **UNKNOWN**. |
| Safety-report admin handling | Table exists, but no admin safety queue is verified. |
| User suspension/ban operations | No UI route; exact database-only procedure is **UNKNOWN**. |
| Staging | None verified; production-only operating model, with no git-connected previews. |