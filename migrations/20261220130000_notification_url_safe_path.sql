-- Notification url safe-path CHECK (remy-work 2026-12-20 13:29,
-- fresh audit hunt; open queue EMPTY, pr-watch clipboard work in
-- the bg clone untouched; Gemini via API CLI flash-lite after
-- Hydrogen 503 GO-WITH-CHANGES -- its query/hash concern audited:
-- safeInternalPath returns pathname+search+hash, writer forms
-- like '/home?browse=1' pass; NO copy/design change; Issues
-- untouched).
--
-- chk_notifications_url_local_path (20261219250000) only pinned
-- url to '^/[^/]' or '/'. That admits forms WHATWG URL parsing
-- resolves off-origin or protocol-relative, which the inbox
-- click (router.push) and the push payload would follow:
--   * '/\evil.com' -- backslash parses as a slash, origin flips.
--   * '/..//evil.com', '/%2e%2e//evil.com' -- dot-segment
--     normalization yields pathname '//evil.com'.
--   * tab/newline anywhere -- stripped by the URL parser, so
--     '/<TAB>/evil.com' becomes '//evil.com'.
-- The client guard now runs the same safeInternalPath check as
-- the auth redirect; this tightens the table to match so a
-- service/admin write or a future notify_push template cannot
-- store the dangerous form at all. Writer urls are plain local
-- paths ('/home/', '/trips/<id>/lobby/', '/home?browse=1') and
-- validate unchanged. Live probe 2026-12-20: 5 notifications,
-- 0 backslash, 0 control, 0 dot-segment-protocol-relative.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_url_local_path;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_url_local_path CHECK (
    (url = '/' OR url ~ '^/[^/]')
    AND position(chr(92) in url) = 0
    AND url !~ '[[:cntrl:]]'
    AND url !~* '^/((\.|%2e){1,2}/)+/'
  );
