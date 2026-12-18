-- Push subscription user_agent cap (pr-watch 2026-12-18 21:55,
-- NEXT QUEUE from remy-work 21:29, no open PRs; Gemini Notebook
-- sign-in blocked on phone-prompt approval in this detached run,
-- reported to Taha, NO copy/design change; Issues untouched).
--
-- push_subscriptions.user_agent is unbounded TEXT. The client
-- (src/lib/push.ts) slices navigator.userAgent to 300 chars and
-- claim_push_subscription stores LEFT(p_user_agent, 300), but the
-- direct PostgREST path is only guarded by
-- guard_push_subscription_write, which caps endpoint (<= 2000 via
-- push_endpoint_allowed) and p256dh/auth (<= 500) yet never caps
-- user_agent (live-verified 2026-12-18: guard def does not mention
-- user_agent, no length constraint, live max length 68, 1 row).
-- An authenticated user can therefore INSERT/UPDATE their own
-- push row (quota 10/user) with unbounded user_agent text.
--
-- Fix: CHECK constraint at the exact client/RPC cap (300), same
-- DROP/ADD pattern as 20261218440000. NULL stays allowed (column
-- is nullable, RPC LEFT(NULL) is NULL). Existing rows validate
-- (max 68). Claim RPC and service-role send-push are unaffected:
-- neither writes user_agent beyond LEFT(..., 300).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_user_agent_len;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_user_agent_len
  CHECK (user_agent IS NULL OR char_length(user_agent) <= 300);
