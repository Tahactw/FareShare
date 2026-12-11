import type { MetadataRoute } from "next";

// Static export: generated as /robots.txt at build time.
// Public pages (landing, legal, safety, auth) stay crawlable; the
// signed-in app surfaces are disallowed so search engines don't index
// login-walled shells. Link-preview crawlers (WhatsApp/Facebook) read
// OpenGraph tags from the landing page, which remains allowed.
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/home/",
        "/profile/",
        "/matches/",
        "/commute/",
        "/trips/",
        "/driver/",
        "/admin/",
        "/onboarding/",
        "/auth/callback/",
      ],
    },
    sitemap: "https://fare-share.me/sitemap.xml",
  };
}
