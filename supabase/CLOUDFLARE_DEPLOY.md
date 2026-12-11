# Cloudflare Pages deploy — REALITY (cutover done 2026-12-11, Taha: «خلاص انسى amplify»)

Production: Cloudflare Pages project `fareshare` → https://fareshare-7i8.pages.dev
(account f7cf88dc7a2750511a0e63a0dac64ec7, direct-upload, NOT Git-connected)
Backend: Supabase ref `oqcmbdizureyoauiyxry` (schema+storage installed from
01+02 SQL in this folder; Confirm email OFF). Amplify/AWS forgotten — never
verify amplify.app, never use AWS; free plan lapses 2026-12-14.

## Deploy (Remy, after every merge to main — push does NOT auto-deploy)
1. `npx tsc --noEmit` exit 0; `npm run build` exit 0 (explicit codes, never
   pipe to tail). Static export lands in `out/` with `_redirects` SPA
   fallback for /trips/[id]/*.
2. Wrangler direct upload with the Cloudflare token from Secure Vault
   (custom.cloudflare surrogate — never print/store the raw token):

```python
import os, subprocess, sys
sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import dynamic_credential_entry
surrogate = dynamic_credential_entry("custom.cloudflare")["surrogate"]
env = dict(os.environ, CLOUDFLARE_API_TOKEN=surrogate,
           CLOUDFLARE_ACCOUNT_ID="f7cf88dc7a2750511a0e63a0dac64ec7")
subprocess.run(["npx", "--yes", "wrangler", "pages", "deploy", "out",
                "--project-name", "fareshare", "--branch", "main",
                "--commit-dirty=true"], env=env, check=True)
```

3. Live-verify https://fareshare-7i8.pages.dev/ and /home return 200
   (deep links 308 → trailing slash → 200 is normal). After DNS lands,
   verify https://fare-share.me instead.

Env vars (already set on the Pages project, production + preview; also in
local .env.local, never committed): NEXT_PUBLIC_SUPABASE_URL =
https://oqcmbdizureyoauiyxry.supabase.co, NEXT_PUBLIC_SUPABASE_ANON_KEY =
the sb_publishable_… key (public by design). They are baked in at build
time, so the build machine needs them in .env.local.

## Supabase settings (done)
- Authentication → Email ON, **Confirm email OFF** (verified
  mailer_autoconfirm=true). Manual student-ID activation gate is the trust.
- URL Configuration: Site URL https://fare-share.me; Redirect URLs
  https://fare-share.me/** and https://*.pages.dev/**.
- DB changes: add migration file in migrations/ AND apply SQL via
  Management API (Secure Vault custom.supabase helper:
  ~/workspace/custom-connectors/custom.supabase/bin/supabase_mgmt.py
  run-sql oqcmbdizureyoauiyxry <file>). Merging a migration file alone
  changes nothing live.

## Custom domain — LIVE (DNS landed 2026-12-11)
fare-share.me + www.fare-share.me are live on the Pages project.
Zone settings (set via API 2026-12-11, do not undo):
- Browser Cache TTL = Respect Existing Headers (value 0). The 4h default
  (14400) silently overrode _headers on the custom domain — /sw.js served
  max-age=14400 instead of no-cache (pages.dev was correct).
- Redirect Rule ruleset "www to apex" (http_request_dynamic_redirect):
  www.fare-share.me -> https://fare-share.me + path, 301, query preserved.
  Pages _redirects CANNOT do domain redirects (path-only, silently ignored).
- _headers carries HSTS (no includeSubDomains/preload) and an absolute-URL
  block X-Robots-Tag: noindex for fareshare-7i8.pages.dev only.

## Keep-alive
.github/workflows/keepalive.yml pings Supabase auth health every 2 days
(free tier pauses after ~1 week idle). Do not delete.
