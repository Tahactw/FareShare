# Cloudflare Pages deploy (free) — Taha's steps at cutover

Prereq: branch `migrate/supabase` pushed to GitHub (Remy reports before
pushing), Supabase schema installed (01 + 02 SQL), Confirm email OFF.

## 1. Cloudflare Pages project (one time, ~3 min)
1. dash.cloudflare.com → Workers & Pages → Create → Pages → Connect to Git
2. Authorize GitHub, pick repo `Tahactw/FareShare`
3. Production branch: `migrate/supabase` (switch to `main` after merge)
4. Build command: `npm run build` · Build output directory: `out`
5. Environment variables (Production + Preview):
   - `NEXT_PUBLIC_SUPABASE_URL` = https://oqcmbdizureyoauiyxry.supabase.co
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = the sb_publishable_… key (public)
6. Save and Deploy → preview at `https://<project>.pages.dev`
   Verify on preview: signup (no email confirm), onboarding ID upload
   (HEIC), sonar, lobby deep-link refresh, avatar, admin review.

## 2. Supabase dashboard settings
- Authentication → Providers → Email: ON, **Confirm email OFF**
- Authentication → URL Configuration: Site URL `https://fare-share.me`,
  Redirect URLs: `https://fare-share.me/**` and `https://*.pages.dev/**`
  (preview password-reset links)

## 3. Custom domain + Namecheap DNS (cutover, after preview verified)
Cloudflare Pages → project → Custom domains → add `fare-share.me` and
`www.fare-share.me`. Cloudflare shows exact records; expected shape:
- apex `fare-share.me`: CNAME/ALIAS to `<project>.pages.dev`
  (Namecheap: use ALIAS record for @, or move nameservers to Cloudflare)
- `www`: CNAME to `<project>.pages.dev`
Remove the old Amplify A/CNAME/TXT records only after the new site
answers on the domain. HTTPS is automatic. Keep Amplify live until the
domain serves the new build, then AWS can lapse on 2026-12-14.

## 4. Keep-alive (free-tier pause after ~1 week idle)
GitHub Actions cron in the repo hitting
`https://oqcmbdizureyoauiyxry.supabase.co/auth/v1/health` with the anon
apikey header every 2 days. (Add after cutover.)
